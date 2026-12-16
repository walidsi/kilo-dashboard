from django.http import JsonResponse
from django.shortcuts import render
from django.views.decorators.http import require_GET, require_POST

from . import services


@require_GET
def dashboard(request):
    snapshot = services.get_snapshot()
    return render(
        request,
        "catalog/dashboard.html",
        {
            "snapshot": snapshot,
            "stats": snapshot["stats"],
            "models": snapshot["models"],
        },
    )


@require_GET
def models_api(request):
    snapshot = services.get_snapshot()
    return JsonResponse(snapshot)


@require_POST
def refresh_api(request):
    snapshot = services.get_snapshot(force_refresh=True)
    status = 503 if snapshot["error"] and not snapshot["models"] else 200
    return JsonResponse(snapshot, status=status)
