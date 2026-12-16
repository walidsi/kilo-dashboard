"""Views for the model catalog dashboard."""

from __future__ import annotations

from django.conf import settings
from django.http import HttpRequest, HttpResponse, JsonResponse
from django.shortcuts import render

from .services import get_catalog


def dashboard(request: HttpRequest) -> HttpResponse:
    """Render the catalog page; data is embedded as JSON for the client app."""
    catalog = get_catalog()
    return render(
        request,
        "gateway/dashboard.html",
        {
            "catalog": catalog,
            "cache_ttl_seconds": getattr(settings, "GATEWAY_CACHE_TTL", 300),
        },
    )


def models_api(request: HttpRequest) -> JsonResponse:
    """JSON proxy of the upstream catalog (used by the in-page refresh button).

    Pass ``?refresh=1`` to bypass the cache and re-fetch from the gateway.
    """
    force = request.GET.get("refresh") == "1"
    return JsonResponse(get_catalog(force=force))
