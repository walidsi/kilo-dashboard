from django.http import HttpRequest, HttpResponse, JsonResponse
from django.shortcuts import render
from django.views.decorators.cache import never_cache
from django.views.decorators.http import require_safe

from .gateway import catalog


@require_safe
def dashboard(request: HttpRequest) -> HttpResponse:
    return render(request, "catalog/dashboard.html")


@never_cache
@require_safe
def models(request: HttpRequest) -> JsonResponse:
    snapshot, stale = catalog.get()
    if snapshot is None:
        return JsonResponse(
            {"error": "The Kilo Gateway catalog is temporarily unavailable. Please try again shortly."},
            status=503,
            headers={"Retry-After": "15"},
        )
    return JsonResponse({"models": snapshot.models, "updatedAt": snapshot.updated_at, "stale": stale})
