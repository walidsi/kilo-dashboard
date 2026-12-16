import json
from collections import Counter

from django.http import JsonResponse
from django.shortcuts import render

from .kilo import get_models


def _filtered(models, q, provider, thinking, free):
    q = (q or "").lower()
    out = []
    for m in models:
        if q and q not in (m["id"] + " " + m["name"] + " " + m["description"]).lower():
            continue
        if provider and m["provider"] != provider:
            continue
        if thinking == "yes" and not m["supports_reasoning"]:
            continue
        if thinking == "no" and m["supports_reasoning"]:
            continue
        if free == "yes" and not m["is_free"]:
            continue
        if free == "no" and m["is_free"]:
            continue
        out.append(m)
    return out


def index(request):
    force = request.GET.get("refresh") == "1"
    models, err = get_models(force=force)
    q = request.GET.get("q", "")
    provider = request.GET.get("provider", "")
    thinking = request.GET.get("thinking", "")
    free = request.GET.get("free", "")
    filtered = _filtered(models, q, provider, thinking, free)
    providers = sorted({m["provider"] for m in models})
    return render(
        request,
        "dashboard/index.html",
        {
            "models": filtered,
            "total": len(models),
            "shown": len(filtered),
            "error": err,
            "q": q,
            "provider": provider,
            "thinking": thinking,
            "free": free,
            "providers": providers,
            "provider_counts": Counter(m["provider"] for m in models),
            "free_count": sum(1 for m in models if m["is_free"]),
            "reasoning_count": sum(1 for m in models if m["supports_reasoning"]),
            "models_json": json.dumps(filtered),
        },
    )


def models_api(request):
    models, err = get_models()
    filtered = _filtered(
        models,
        request.GET.get("q", ""),
        request.GET.get("provider", ""),
        request.GET.get("thinking", ""),
        request.GET.get("free", ""),
    )
    return JsonResponse(
        {"count": len(filtered), "total": len(models), "error": err, "models": filtered},
        safe=False,
    )
