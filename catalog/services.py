"""Fetching, normalising and persisting the Kilo gateway catalog."""
from __future__ import annotations

import json
import urllib.error
import urllib.request
from datetime import date, datetime, timezone as dt_timezone
from decimal import Decimal, InvalidOperation
from pathlib import Path

from django.conf import settings
from django.db import transaction
from django.utils import timezone

from .models import LEVEL_ORDER, ModelEntry

GATEWAY_URL = "https://ai-gateway.kilo.ai/api/v1/models"
SNAPSHOT_PATH = Path(settings.BASE_DIR) / "data" / "models_snapshot.json"


class GatewayError(RuntimeError):
    """Raised when the gateway cannot be reached or returns unusable data."""


def fetch_catalog(timeout: int = 45) -> dict:
    request = urllib.request.Request(
        GATEWAY_URL,
        headers={
            "Accept": "application/json",
            "User-Agent": "kilo-model-atlas/0.1 (+django)",
        },
    )
    try:
        with urllib.request.urlopen(request, timeout=timeout) as response:
            payload = json.loads(response.read().decode("utf-8"))
    except (urllib.error.URLError, TimeoutError, json.JSONDecodeError) as exc:
        raise GatewayError(f"Could not read {GATEWAY_URL}: {exc}") from exc
    if not isinstance(payload, dict) or not isinstance(payload.get("data"), list):
        raise GatewayError("Gateway response did not contain a data list.")
    return payload


def load_snapshot() -> dict:
    try:
        return json.loads(SNAPSHOT_PATH.read_text(encoding="utf-8"))
    except (OSError, json.JSONDecodeError) as exc:
        raise GatewayError(f"Could not read bundled snapshot: {exc}") from exc


def _decimal(value):
    if value is None or value == "":
        return None
    try:
        number = Decimal(str(value))
    except (InvalidOperation, ValueError):
        return None
    if number < 0:
        return None
    return number


def _date(value):
    if not value:
        return None
    text = str(value)[:10]
    try:
        return date.fromisoformat(text)
    except ValueError:
        return None


def _datetime(value):
    try:
        stamp = int(value)
    except (TypeError, ValueError):
        return None
    if stamp <= 0:
        return None
    return datetime.fromtimestamp(stamp, tz=dt_timezone.utc)


def _provider(model_id: str) -> str:
    return model_id.lstrip("~").split("/", 1)[0].lower()


def _thinking(raw: dict) -> tuple[list[str], bool]:
    opencode = raw.get("opencode") or {}
    levels = set((opencode.get("variants") or {}).keys())
    for option in opencode.get("reasoning_options") or []:
        if isinstance(option, dict) and option.get("type") == "effort":
            levels.update(option.get("values") or [])
    ordered = [level for level in LEVEL_ORDER if level in levels]
    supported = raw.get("supported_parameters") or []
    has_reasoning = bool(ordered) or bool(opencode.get("reasoning_options")) or "reasoning" in supported
    return ordered, has_reasoning


def derive_fields(raw: dict) -> dict:
    model_id = str(raw.get("id") or "").strip()
    if not model_id:
        raise ValueError("model without an id")

    pricing = raw.get("pricing") or {}
    raw_prices = {key: pricing.get(key) for key in (
        "prompt", "completion", "input_cache_read", "input_cache_write",
        "web_search", "request", "image", "internal_reasoning",
    )}
    variable = any(
        value is not None and str(value).strip() not in ("", "0") and _decimal(value) is None
        for value in raw_prices.values()
    )

    architecture = raw.get("architecture") or {}
    top_provider = raw.get("top_provider") or {}
    levels, has_reasoning = _thinking(raw)
    input_modalities = architecture.get("input_modalities") or []
    output_modalities = architecture.get("output_modalities") or []
    terminal = raw.get("terminalBench") or {}

    return {
        "model_id": model_id,
        "name": str(raw.get("name") or model_id),
        "provider": _provider(model_id),
        "description": str(raw.get("description") or ""),
        "context_length": int(raw.get("context_length") or top_provider.get("context_length") or 0),
        "max_completion_tokens": int(top_provider.get("max_completion_tokens") or 0),
        "prompt_price": _decimal(pricing.get("prompt")),
        "completion_price": _decimal(pricing.get("completion")),
        "cache_read_price": _decimal(pricing.get("input_cache_read")),
        "cache_write_price": _decimal(pricing.get("input_cache_write")),
        "web_search_price": _decimal(pricing.get("web_search")),
        "request_price": _decimal(pricing.get("request")),
        "image_price": _decimal(pricing.get("image")),
        "internal_reasoning_price": _decimal(pricing.get("internal_reasoning")),
        "is_free": bool(raw.get("isFree")),
        "is_moderated": bool(top_provider.get("is_moderated")),
        "may_train_on_prompts": bool(raw.get("mayTrainOnYourPrompts")),
        "variable_pricing": variable,
        "has_reasoning": has_reasoning,
        "thinking_levels": levels,
        "thinking_levels_text": "," + ",".join(levels) + "," if levels else "",
        "variants": (raw.get("opencode") or {}).get("variants") or {},
        "reasoning_options": (raw.get("opencode") or {}).get("reasoning_options") or [],
        "input_modalities": input_modalities,
        "input_modalities_text": "," + ",".join(input_modalities) + "," if input_modalities else "",
        "output_modalities": output_modalities,
        "supported_parameters": raw.get("supported_parameters") or [],
        "alias_target": str(raw.get("alias_target") or ""),
        "retires_on": _date(raw.get("retires_on")),
        "expires_on": _date(raw.get("expiration_date")),
        "created_at_api": _datetime(raw.get("created")),
        "terminal_bench": float(terminal["overallScore"]) if terminal.get("overallScore") is not None else None,
        "terminal_bench_cost": float(terminal["avgAttemptCostUsd"]) if terminal.get("avgAttemptCostUsd") is not None else None,
        "enkrypt": raw.get("enkrypt"),
        "raw": raw,
    }


@transaction.atomic
def sync_payload(payload: dict) -> dict:
    models = payload.get("data") if isinstance(payload, dict) else None
    if not isinstance(models, list):
        raise GatewayError("Payload is missing a data list.")

    seen: set[str] = set()
    created = updated = skipped = 0
    for raw in models:
        if not isinstance(raw, dict):
            skipped += 1
            continue
        try:
            fields = derive_fields(raw)
        except (ValueError, TypeError):
            skipped += 1
            continue
        _, was_created = ModelEntry.objects.update_or_create(
            model_id=fields["model_id"], defaults=fields
        )
        seen.add(fields["model_id"])
        if was_created:
            created += 1
        else:
            updated += 1

    removed, _ = ModelEntry.objects.exclude(model_id__in=seen).delete()
    return {
        "total": len(seen),
        "created": created,
        "updated": updated,
        "skipped": skipped,
        "removed": removed,
        "synced_at": timezone.now(),
    }


def ensure_seeded() -> dict | None:
    """Seed the database from the bundled snapshot on first run."""
    if ModelEntry.objects.exists():
        return None
    return sync_payload(load_snapshot())
