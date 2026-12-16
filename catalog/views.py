"""Views for the Kilo model dashboard."""

from __future__ import annotations

from collections import Counter
from typing import Any

from django.http import HttpRequest, HttpResponse, JsonResponse
from django.shortcuts import redirect, render
from django.views.decorators.http import require_GET, require_POST

from . import gateway

FEATURE_FILTERS = (
    ("tools", "Tool calling"),
    ("reasoning", "Reasoning"),
    ("structured_outputs", "Structured output"),
    ("vision", "Vision input"),
    ("audio", "Audio input"),
    ("video", "Video input"),
    ("pdf", "PDF input"),
    ("image_out", "Image output"),
    ("free", "Free tier"),
    ("benchmark", "Benchmarked"),
    ("safety", "Safety scored"),
    ("retiring", "Retiring soon"),
    ("auto", "Auto-router"),
)


def _has_feature(model: dict[str, Any], feature: str) -> bool:
    if feature == "tools":
        return "tools" in model["supported_parameters"]
    if feature == "reasoning":
        return model["reasoning"]["supported"]
    if feature == "structured_outputs":
        return "structured_outputs" in model["supported_parameters"]
    if feature == "vision":
        return "image" in model["input_modalities"]
    if feature == "audio":
        return "audio" in model["input_modalities"]
    if feature == "video":
        return "video" in model["input_modalities"]
    if feature == "pdf":
        return "pdf" in model["input_modalities"]
    if feature == "image_out":
        return "image" in model["output_modalities"]
    if feature == "free":
        return model["is_free"]
    if feature == "benchmark":
        return model["benchmark"] is not None
    if feature == "safety":
        return model["safety"] is not None
    if feature == "retiring":
        return model["retiring"]
    if feature == "auto":
        return bool(model["auto_routing"])
    return False


def _facets(models: list[dict[str, Any]]) -> dict[str, Any]:
    vendors = Counter(model["vendor"] for model in models)
    vendor_options = sorted(
        (
            {
                "value": vendor,
                "label": gateway.VENDOR_LABELS.get(
                    vendor, vendor.replace("-", " ").title()
                ),
                "count": count,
            }
            for vendor, count in vendors.items()
        ),
        key=lambda option: (-option["count"], option["label"].casefold()),
    )

    features = [
        {
            "value": value,
            "label": label,
            "count": sum(1 for model in models if _has_feature(model, value)),
        }
        for value, label in FEATURE_FILTERS
    ]

    reasoning = Counter(model["reasoning"]["kind"] for model in models)
    reasoning_options = [
        {"value": kind, "label": label, "count": reasoning.get(kind, 0)}
        for kind, label in (
            ("effort", "Effort levels"),
            ("toggle", "On / off toggle"),
            ("both", "Toggle + effort"),
            ("none", "No reasoning"),
        )
    ]

    return {
        "vendors": vendor_options,
        "features": [feature for feature in features if feature["count"]],
        "reasoning": reasoning_options,
    }


def _stats(models: list[dict[str, Any]]) -> dict[str, Any]:
    priced = [
        model["pricing"]["prompt"]
        for model in models
        if model["pricing"]["prompt"] is not None and model["pricing"]["prompt"] > 0
    ]
    priced.sort()
    median = priced[len(priced) // 2] if priced else None
    contexts = [model["context_length"] for model in models if model["context_length"]]
    return {
        "total": len(models),
        "vendors": len({model["vendor"] for model in models}),
        "free": sum(1 for model in models if model["is_free"]),
        "reasoning": sum(1 for model in models if model["reasoning"]["supported"]),
        "median_input": gateway.format_price(median),
        "max_context": gateway.format_tokens(max(contexts) if contexts else None),
    }


@require_GET
def dashboard(request: HttpRequest) -> HttpResponse:
    catalog = gateway.fetch_catalog()
    models = catalog["models"]

    context = {
        "catalog": catalog,
        "stats": _stats(models),
        "facets": _facets(models),
        "index_payload": [gateway.index_entry(model) for model in models],
    }
    return render(request, "catalog/dashboard.html", context)


@require_GET
def model_detail(request: HttpRequest, model_id: str) -> JsonResponse:
    catalog = gateway.fetch_catalog()
    for model in catalog["models"]:
        if model["id"] == model_id:
            return JsonResponse(gateway.public_model(model))
    return JsonResponse({"error": "Unknown model"}, status=404)


@require_GET
def models_json(request: HttpRequest) -> JsonResponse:
    catalog = gateway.fetch_catalog()
    return JsonResponse(
        {
            "count": catalog["count"],
            "fetched_at": catalog["fetched_at"],
            "source": catalog["source"],
            "stale": catalog["stale"],
            "error": catalog["error"],
            "data": [gateway.public_model(model) for model in catalog["models"]],
        }
    )


@require_POST
def refresh(request: HttpRequest) -> HttpResponse:
    gateway.fetch_catalog(force=True)
    return redirect("dashboard")
