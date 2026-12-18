from __future__ import annotations

from django.conf import settings
from django.http import HttpRequest, HttpResponse, JsonResponse
from django.middleware.csrf import get_token
from django.shortcuts import render
from django.views.decorators.cache import never_cache
from django.views.decorators.csrf import ensure_csrf_cookie
from django.views.decorators.http import require_GET, require_POST

from .services import CatalogError, CatalogService


def _catalog_service() -> CatalogService:
    return CatalogService.from_settings()


def _no_store(response: HttpResponse) -> HttpResponse:
    response["Cache-Control"] = "no-store"
    return response


@require_GET
@never_cache
@ensure_csrf_cookie
def dashboard(request: HttpRequest) -> HttpResponse:
    catalog = _catalog_service().get_catalog()
    context = {
        "catalog": catalog,
        "summary": catalog["summary"],
        "source_url": settings.KILO_API_URL,
        "asset_version": settings.ASSET_VERSION,
        "app_version": settings.KILO_APP_VERSION,
        "csrf_token": get_token(request),
    }
    return render(request, "catalog/dashboard.html", context)


@require_GET
@never_cache
def api_models(request: HttpRequest) -> JsonResponse:
    return JsonResponse(
        _catalog_service().get_catalog(),
        json_dumps_params={"ensure_ascii": False},
    )


@require_POST
@never_cache
def api_refresh(request: HttpRequest) -> JsonResponse:
    service = _catalog_service()
    try:
        catalog = service.refresh()
    except CatalogError as error:
        return JsonResponse({"ok": False, "error": str(error)}, status=502)
    return JsonResponse(
        {"ok": True, "catalog": {**catalog, "stale": False, "error": None}},
        json_dumps_params={"ensure_ascii": False},
    )


@require_GET
def healthz(request: HttpRequest) -> JsonResponse:
    return JsonResponse({"status": "ok", "version": settings.KILO_APP_VERSION})
