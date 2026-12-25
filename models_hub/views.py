"""Views and JSON API endpoints for the Kilo Gateway Models Dashboard."""
from __future__ import annotations

import csv
import io
import json
import uuid
from typing import Any

from django.conf import settings
from django.http import HttpRequest, HttpResponse, JsonResponse
from django.shortcuts import render
from django.views.decorators.csrf import ensure_csrf_cookie
from django.views.decorators.http import require_GET, require_http_methods

from .models import Collection, FilterPreset, ModelPreference
from .services import KiloGatewayError, KiloGatewayService


def _parse_json_body(request: HttpRequest) -> tuple[dict[str, Any] | None, JsonResponse | None]:
    try:
        data = json.loads(request.body.decode("utf-8") or "{}")
    except (UnicodeDecodeError, json.JSONDecodeError):
        return None, JsonResponse({"error": "Invalid JSON request body."}, status=400)
    if not isinstance(data, dict):
        return None, JsonResponse({"error": "JSON body must be an object."}, status=400)
    return data, None


def _parse_uuid(value: str) -> uuid.UUID | None:
    try:
        return uuid.UUID(str(value))
    except (ValueError, TypeError):
        return None


def _serialize_workspace_state() -> dict[str, Any]:
    preferences = {
        pref.model_id: pref.to_dict()
        for pref in ModelPreference.objects.all()
    }
    collections = [col.to_dict() for col in Collection.objects.all()]
    presets = [preset.to_dict() for preset in FilterPreset.objects.all()]
    return {
        "preferences": preferences,
        "collections": collections,
        "presets": presets,
    }


@ensure_csrf_cookie
@require_GET
def dashboard_view(request: HttpRequest) -> HttpResponse:
    """Render the main Kilo Gateway Models dashboard shell."""
    context = {
        "kilo_gateway_models_url": settings.KILO_GATEWAY_MODELS_URL,
        "kilo_gateway_base_url": settings.KILO_GATEWAY_BASE_URL,
    }
    return render(request, "models_hub/dashboard.html", context)


@require_GET
def api_models_list(request: HttpRequest) -> JsonResponse:
    """Return normalized Kilo Gateway models catalog plus persisted workspace state."""
    force = request.GET.get("refresh") in ("1", "true", "yes")
    service = KiloGatewayService()
    try:
        catalog = service.get_catalog(force_refresh=force)
    except KiloGatewayError as exc:
        return JsonResponse(
            {
                "error": f"Unable to reach Kilo Gateway API: {exc}",
                "models": [],
                "meta": {
                    "source_url": settings.KILO_GATEWAY_MODELS_URL,
                    "sync_status": "error",
                    "error_message": str(exc),
                    "total_models": 0,
                },
                "workspace": _serialize_workspace_state(),
            },
            status=502,
        )

    return JsonResponse(
        {
            "models": catalog["models"],
            "meta": catalog["meta"],
            "gateway_base_url": settings.KILO_GATEWAY_BASE_URL,
            "workspace": _serialize_workspace_state(),
        }
    )


@require_http_methods(["POST"])
def api_models_refresh(request: HttpRequest) -> JsonResponse:
    """Force-refresh the cached Kilo Gateway models snapshot."""
    service = KiloGatewayService()
    try:
        catalog = service.get_catalog(force_refresh=True)
    except KiloGatewayError as exc:
        return JsonResponse({"error": f"Refresh failed: {exc}"}, status=502)

    return JsonResponse(
        {
            "models": catalog["models"],
            "meta": catalog["meta"],
            "gateway_base_url": settings.KILO_GATEWAY_BASE_URL,
        }
    )


@require_http_methods(["POST"])
def api_models_export_csv(request: HttpRequest) -> HttpResponse:
    """Export requested models (or entire catalog) as a downloadable CSV file."""
    body, err = _parse_json_body(request)
    if err:
        return err

    requested_ids = body.get("model_ids") if body else None
    service = KiloGatewayService()
    try:
        catalog = service.get_catalog(force_refresh=False)
    except KiloGatewayError as exc:
        return JsonResponse({"error": str(exc)}, status=502)

    models = catalog["models"]
    if isinstance(requested_ids, list) and requested_ids:
        id_set = set(str(mid) for mid in requested_ids)
        # Preserve requested order
        by_id = {m["id"]: m for m in models}
        models = [by_id[mid] for mid in requested_ids if mid in by_id] or [
            m for m in models if m["id"] in id_set
        ]

    prefs_by_id = {p.model_id: p for p in ModelPreference.objects.all()}

    output = io.StringIO()
    writer = csv.writer(output)
    writer.writerow(
        [
            "ID",
            "Name",
            "Provider",
            "Prompt $/1M",
            "Completion $/1M",
            "Cache Read $/1M",
            "Cache Write $/1M",
            "Free",
            "Dynamic Pricing",
            "Context Length",
            "Max Completion Tokens",
            "Thinking Supported",
            "Thinking Levels",
            "Input Modalities",
            "Output Modalities",
            "May Train",
            "TerminalBench Score %",
            "TerminalBench Avg Cost $",
            "Enkrypt Risk Score",
            "Retirement Date",
            "Alias Target",
            "Bookmarked",
            "Tags",
            "Notes",
        ]
    )

    for m in models:
        pref = prefs_by_id.get(m["id"])
        pricing = m["pricing"]
        thinking = m["thinking"]
        tb = m["terminal_bench"] or {}
        enk = m["enkrypt"] or {}
        writer.writerow(
            [
                m["id"],
                m["name"],
                m["provider"],
                "" if pricing["prompt_per_m"] is None else pricing["prompt_per_m"],
                "" if pricing["completion_per_m"] is None else pricing["completion_per_m"],
                "" if pricing["cache_read_per_m"] is None else pricing["cache_read_per_m"],
                "" if pricing["cache_write_per_m"] is None else pricing["cache_write_per_m"],
                "yes" if pricing["is_free"] else "no",
                "yes" if pricing["is_dynamic"] else "no",
                m["context_length"],
                "" if m["max_completion_tokens"] is None else m["max_completion_tokens"],
                "yes" if thinking["supported"] else "no",
                "|".join(thinking["levels"] + (["toggle"] if thinking["has_toggle"] else [])),
                "|".join(m["input_modalities"]),
                "|".join(m["output_modalities"]),
                "yes" if m["may_train_on_prompts"] else "no",
                "" if tb.get("overall_score") is None else tb.get("overall_score"),
                "" if tb.get("avg_attempt_cost_usd") is None else tb.get("avg_attempt_cost_usd"),
                "" if enk.get("risk_score") is None else enk.get("risk_score"),
                m["retirement_date"] or "",
                m["alias_target"] or "",
                "yes" if (pref and pref.is_bookmarked) else "no",
                "|".join(pref.tags) if (pref and pref.tags) else "",
                pref.notes if pref else "",
            ]
        )

    response = HttpResponse(output.getvalue(), content_type="text/csv; charset=utf-8")
    response["Content-Disposition"] = 'attachment; filename="kilo-gateway-models.csv"'
    return response


@require_http_methods(["PUT", "PATCH", "DELETE"])
def api_preference_detail(request: HttpRequest) -> JsonResponse:
    """Create, update, or clear a model's bookmark, notes, and tags."""
    if request.method == "DELETE":
        model_id = (request.GET.get("model_id") or "").strip()
        if not model_id:
            return JsonResponse({"error": "model_id query parameter is required."}, status=400)
        ModelPreference.objects.filter(model_id=model_id).delete()
        return JsonResponse({"deleted": True, "model_id": model_id})

    body, err = _parse_json_body(request)
    if err:
        return err

    model_id = str(body.get("model_id") or "").strip()
    if not model_id or len(model_id) > 255:
        return JsonResponse({"error": "A valid model_id (1–255 chars) is required."}, status=400)

    pref, _ = ModelPreference.objects.get_or_create(model_id=model_id)

    if "is_bookmarked" in body:
        pref.is_bookmarked = bool(body["is_bookmarked"])

    if "notes" in body:
        notes = str(body["notes"] or "")
        if len(notes) > 4000:
            return JsonResponse({"error": "Notes must be 4,000 characters or fewer."}, status=400)
        pref.notes = notes

    if "tags" in body:
        raw_tags = body["tags"]
        if not isinstance(raw_tags, list):
            return JsonResponse({"error": "tags must be a list of strings."}, status=400)
        cleaned_tags: list[str] = []
        seen: set[str] = set()
        for t in raw_tags:
            tag = str(t).strip()[:32]
            if tag and tag.lower() not in seen:
                cleaned_tags.append(tag)
                seen.add(tag.lower())
        if len(cleaned_tags) > 20:
            return JsonResponse({"error": "A maximum of 20 tags per model is allowed."}, status=400)
        pref.tags = cleaned_tags

    # Clean up empty records automatically
    if not pref.is_bookmarked and not pref.notes.strip() and not pref.tags:
        pref.delete()
        return JsonResponse(
            {
                "preference": {
                    "model_id": model_id,
                    "is_bookmarked": False,
                    "notes": "",
                    "tags": [],
                }
            }
        )

    pref.save()
    return JsonResponse({"preference": pref.to_dict()})


@require_http_methods(["GET", "POST"])
def api_collections(request: HttpRequest) -> JsonResponse:
    """List or create user model collections."""
    if request.method == "GET":
        return JsonResponse({"collections": [c.to_dict() for c in Collection.objects.all()]})

    body, err = _parse_json_body(request)
    if err:
        return err

    name = str(body.get("name") or "").strip()
    if not name or len(name) > 80:
        return JsonResponse({"error": "Collection name must be between 1 and 80 characters."}, status=400)

    description = str(body.get("description") or "").strip()[:240]
    color = str(body.get("color") or "blue").strip().lower()
    if color not in Collection.ALLOWED_COLORS:
        color = "blue"

    raw_ids = body.get("model_ids") or []
    if not isinstance(raw_ids, list):
        return JsonResponse({"error": "model_ids must be a list."}, status=400)
    model_ids = list(dict.fromkeys(str(mid).strip() for mid in raw_ids if str(mid).strip()))

    col = Collection.objects.create(
        name=name,
        description=description,
        color=color,
        model_ids=model_ids,
    )
    return JsonResponse({"collection": col.to_dict()}, status=201)


@require_http_methods(["PATCH", "PUT", "DELETE"])
def api_collection_detail(request: HttpRequest, collection_id: str) -> JsonResponse:
    """Update, rename, add/remove models, or delete a collection."""
    parsed_id = _parse_uuid(collection_id)
    if not parsed_id:
        return JsonResponse({"error": "Invalid collection ID."}, status=400)

    try:
        col = Collection.objects.get(id=parsed_id)
    except Collection.DoesNotExist:
        return JsonResponse({"error": "Collection not found."}, status=404)

    if request.method == "DELETE":
        snapshot = col.to_dict()
        col.delete()
        return JsonResponse({"deleted": True, "collection": snapshot})

    body, err = _parse_json_body(request)
    if err:
        return err

    if "name" in body:
        name = str(body["name"] or "").strip()
        if not name or len(name) > 80:
            return JsonResponse({"error": "Collection name must be 1–80 characters."}, status=400)
        col.name = name

    if "description" in body:
        col.description = str(body["description"] or "").strip()[:240]

    if "color" in body:
        color = str(body["color"] or "blue").strip().lower()
        if color in Collection.ALLOWED_COLORS:
            col.color = color

    if "model_ids" in body:
        raw_ids = body["model_ids"]
        if not isinstance(raw_ids, list):
            return JsonResponse({"error": "model_ids must be a list."}, status=400)
        col.model_ids = list(dict.fromkeys(str(mid).strip() for mid in raw_ids if str(mid).strip()))

    if "add_model_ids" in body and isinstance(body["add_model_ids"], list):
        existing = list(col.model_ids or [])
        seen = set(existing)
        for mid in body["add_model_ids"]:
            s = str(mid).strip()
            if s and s not in seen:
                existing.append(s)
                seen.add(s)
        col.model_ids = existing

    if "remove_model_id" in body:
        rem = str(body["remove_model_id"] or "").strip()
        col.model_ids = [mid for mid in (col.model_ids or []) if mid != rem]

    col.save()
    return JsonResponse({"collection": col.to_dict()})


@require_http_methods(["GET", "POST"])
def api_presets(request: HttpRequest) -> JsonResponse:
    """List or create saved filter presets."""
    if request.method == "GET":
        return JsonResponse({"presets": [p.to_dict() for p in FilterPreset.objects.all()]})

    body, err = _parse_json_body(request)
    if err:
        return err

    name = str(body.get("name") or "").strip()
    if not name or len(name) > 80:
        return JsonResponse({"error": "Preset name must be between 1 and 80 characters."}, status=400)

    state = body.get("state")
    if not isinstance(state, dict):
        return JsonResponse({"error": "Preset state must be an object."}, status=400)

    preset = FilterPreset.objects.create(name=name, state_json=state)
    return JsonResponse({"preset": preset.to_dict()}, status=201)


@require_http_methods(["PATCH", "DELETE"])
def api_preset_detail(request: HttpRequest, preset_id: str) -> JsonResponse:
    """Rename or delete a saved filter preset."""
    parsed_id = _parse_uuid(preset_id)
    if not parsed_id:
        return JsonResponse({"error": "Invalid preset ID."}, status=400)

    try:
        preset = FilterPreset.objects.get(id=parsed_id)
    except FilterPreset.DoesNotExist:
        return JsonResponse({"error": "Preset not found."}, status=404)

    if request.method == "DELETE":
        snapshot = preset.to_dict()
        preset.delete()
        return JsonResponse({"deleted": True, "preset": snapshot})

    body, err = _parse_json_body(request)
    if err:
        return err

    if "name" in body:
        name = str(body["name"] or "").strip()
        if not name or len(name) > 80:
            return JsonResponse({"error": "Preset name must be 1–80 characters."}, status=400)
        preset.name = name

    if "state" in body and isinstance(body["state"], dict):
        preset.state_json = body["state"]

    preset.save()
    return JsonResponse({"preset": preset.to_dict()})
