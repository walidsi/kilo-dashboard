from __future__ import annotations

from collections import Counter

from django.http import JsonResponse
from django.shortcuts import render

from .services import fetch_kilo_models


def dashboard(request):
    force = request.GET.get("refresh") == "1"
    result = fetch_kilo_models(force_refresh=force)
    models = result["models"]

    provider_counts = Counter(m["provider"] for m in models)
    providers = [
        {"name": name, "count": count}
        for name, count in sorted(provider_counts.items(), key=lambda x: (-x[1], x[0]))
    ]

    level_order = ["minimal", "low", "medium", "high", "xhigh", "max"]
    thinking_level_set = sorted(
        {lvl for m in models for lvl in m["thinking_levels"]},
        key=lambda x: (
            level_order.index(x) if x in level_order else 99,
            x,
        ),
    )

    stats = {
        "total": len(models),
        "providers": len(provider_counts),
        "free": sum(1 for m in models if m["is_free"]),
        "reasoning": sum(1 for m in models if m["has_reasoning"]),
        "vision": sum(1 for m in models if m["supports_vision"]),
    }

    context = {
        "models_data": models,
        "providers": providers,
        "thinking_levels": thinking_level_set,
        "stats": stats,
        "error": result["error"],
        "cached": result["cached"],
    }
    return render(request, "models_dashboard/index.html", context)


def api_models(request):
    force = request.GET.get("refresh") == "1"
    result = fetch_kilo_models(force_refresh=force)
    return JsonResponse(
        {
            "count": len(result["models"]),
            "cached": result["cached"],
            "error": result["error"],
            "data": result["models"],
        }
    )
