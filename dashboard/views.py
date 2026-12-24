from django.http import JsonResponse
from django.shortcuts import render
from django.views.decorators.http import require_GET

from . import services


def index(request):
    return render(request, "dashboard/index.html")


@require_GET
def api_models(request):
    force = request.GET.get("refresh") in ("1", "true", "True")
    payload = services.get_models(force_refresh=force)
    response = JsonResponse(payload)
    response["Cache-Control"] = "no-cache"
    return response


@require_GET
def health(request):
    payload = services.get_models()
    return JsonResponse(
        {
            "status": "ok",
            "source": payload["meta"]["source"],
            "count": payload["meta"]["count"],
            "fetchedAt": payload["meta"]["fetchedAt"],
            "error": payload["meta"]["error"],
        }
    )
