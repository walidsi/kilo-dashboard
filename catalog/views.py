"""HTTP views for the dashboard shell and the JSON catalog API."""

from __future__ import annotations

from typing import Any

from django.conf import settings
from django.http import HttpRequest, HttpResponse, JsonResponse
from django.shortcuts import render
from django.views.decorators.http import require_GET, require_POST

from .services import CatalogUnavailable, get_catalog_service


def _payload_for_index() -> dict[str, Any]:
    """Load the catalog for server-side embedding; never fail the page render."""
    try:
        return get_catalog_service().get_catalog()
    except CatalogUnavailable as exc:
        return {
            "ok": False,
            "count": 0,
            "models": [],
            "fetched_at": None,
            "generated_at": None,
            "source": "none",
            "stale": False,
            "warning": None,
            "gateway": settings.KILO_GATEWAY_URL,
            "error": str(exc),
        }


def _json(payload: dict[str, Any], status: int = 200) -> JsonResponse:
    response = JsonResponse(payload, status=status, json_dumps_params={"ensure_ascii": False})
    response["Cache-Control"] = "no-store, max-age=0"
    response["X-Content-Type-Options"] = "nosniff"
    return response


@require_GET
def index(request: HttpRequest) -> HttpResponse:
    payload = _payload_for_index()
    context = {
        "initial_payload": payload,
        "asset_version": settings.ASSET_VERSION,
        "gateway_url": settings.KILO_GATEWAY_URL,
        "api_url": "/api/models/",
    }
    response = render(request, "catalog/index.html", context)
    response["Cache-Control"] = "no-store, max-age=0"
    return response


@require_GET
def models_api(request: HttpRequest) -> JsonResponse:
    try:
        payload = get_catalog_service().get_catalog()
    except CatalogUnavailable as exc:
        return _json(
            {
                "ok": False,
                "error": str(exc),
                "count": 0,
                "models": [],
                "gateway": settings.KILO_GATEWAY_URL,
            },
            status=503,
        )
    return _json(payload)


@require_POST
def models_refresh(request: HttpRequest) -> JsonResponse:
    try:
        payload = get_catalog_service().get_catalog(force_refresh=True)
    except CatalogUnavailable as exc:
        return _json(
            {
                "ok": False,
                "error": str(exc),
                "count": 0,
                "models": [],
                "gateway": settings.KILO_GATEWAY_URL,
            },
            status=502,
        )
    return _json(payload)


def csrf_failure(request: HttpRequest, reason: str = "") -> JsonResponse:
    # Django invokes the configured CSRF_FAILURE_VIEW directly; CSRF protection
    # has already rejected the request by the time this response is built.
    return _json(
        {
            "ok": False,
            "error": "The request could not be verified. Reload the page and try again.",
        },
        status=403,
    )


@require_GET
def healthz(request: HttpRequest) -> JsonResponse:
    service = get_catalog_service()
    cached = service.peek_cached()
    return _json(
        {
            "status": "ok",
            "service": "kilo-atlas",
            "cached_models": len(cached.get("models", [])) if cached else 0,
            "snapshot_fetched_at": cached.get("fetched_at") if cached else None,
        }
    )
