from django.http import JsonResponse
from django.shortcuts import render

from .services import API_URL, get_models


def index(request):
    models, error, fetched_at = get_models(force=request.GET.get("refresh") == "1")
    return render(
        request,
        "dashboard/index.html",
        {"models": models, "error": error, "fetched_at": fetched_at, "api_url": API_URL},
    )


def models_json(request):
    models, error, fetched_at = get_models(force=request.GET.get("refresh") == "1")
    return JsonResponse(
        {"count": len(models), "fetched_at": fetched_at, "error": error, "data": models},
        json_dumps_params={"indent": 2},
        status=200 if models else 502,
    )
