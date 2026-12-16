"""Views for the Kilo Model Atlas dashboard."""

from __future__ import annotations

from django.conf import settings
from django.http import JsonResponse
from django.shortcuts import redirect, render
from django.views.decorators.http import require_POST

from .services import GatewayUnavailable, build_catalog


def index(request):
    try:
        catalog = build_catalog()
    except GatewayUnavailable as exc:
        return render(
            request,
            "dashboard/error.html",
            {
                "message": str(exc),
                "source_url": settings.KILO_MODELS_URL,
            },
            status=503,
        )

    return render(request, "dashboard/index.html", {"catalog": catalog})


@require_POST
def refresh(request):
    """Force a fresh snapshot from the gateway, then return to the dashboard."""
    try:
        build_catalog(force=True)
    except Exception:
        pass  # build_catalog already falls back to the last good snapshot.
    return redirect("dashboard:index")


def api_models(request):
    """Machine-readable view of the normalized catalog."""
    catalog = build_catalog()
    return JsonResponse(
        {
            "source": catalog["source_url"],
            "fetched_at": catalog["fetched_at"],
            "stale": catalog["stale"],
            "count": catalog["stats"]["total"],
            "models": catalog["models"],
        },
        json_dumps_params={"ensure_ascii": False},
    )
