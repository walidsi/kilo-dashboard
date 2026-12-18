from __future__ import annotations

import csv
import io
import json
import statistics
from datetime import date

from django.contrib import messages
from django.db.models import Count, F, Max, Q
from django.http import HttpResponse, JsonResponse
from django.shortcuts import get_object_or_404, redirect, render
from django.views.decorators.http import require_GET, require_POST

from . import services
from .models import LEVEL_ORDER, PROVIDER_HUES, PROVIDER_LABELS, ModelEntry, hash_hue

SORTS = {
    "name": (F("name").asc(), F("model_id").asc()),
    "provider": (F("provider").asc(), F("name").asc()),
    "context": (F("context_length").desc(), F("name").asc()),
    "prompt_price": (F("prompt_price").asc(nulls_last=True), F("name").asc()),
    "completion_price": (F("completion_price").asc(nulls_last=True), F("name").asc()),
    "newest": (F("created_at_api").desc(nulls_last=True), F("name").asc()),
    "bench": (F("terminal_bench").desc(nulls_last=True), F("name").asc()),
}
DEFAULT_SORT = "name"
CONTEXT_OPTIONS = [
    (0, "Any context"),
    (32_000, "32K+"),
    (128_000, "128K+"),
    (200_000, "200K+"),
    (500_000, "500K+"),
    (1_000_000, "1M+"),
]
THINKING_OPTIONS = [
    ("", "Any reasoning"),
    ("reasoning", "Reasoning capable"),
    ("none", "No reasoning"),
    ("minimal", "Minimal"),
    ("low", "Low"),
    ("medium", "Medium"),
    ("high", "High"),
    ("xhigh", "Extra high"),
    ("max", "Max"),
]
MODALITY_OPTIONS = [
    ("", "Any input"),
    ("text", "Text"),
    ("image", "Image"),
    ("audio", "Audio"),
    ("video", "Video"),
    ("pdf", "PDF"),
    ("file", "Files"),
]


def _selected(request, key, allowed, default=""):
    value = request.GET.get(key, "").strip()
    return value if value in allowed else default


def filtered_models(request):
    models = ModelEntry.objects.all()
    query = request.GET.get("q", "").strip()
    provider = request.GET.get("provider", "").strip()
    thinking = _selected(request, "thinking", {value for value, _ in THINKING_OPTIONS})
    modality = _selected(request, "modality", {value for value, _ in MODALITY_OPTIONS})
    sort = _selected(request, "sort", set(SORTS), DEFAULT_SORT)
    free = request.GET.get("free") == "1"

    min_context = 0
    try:
        min_context = max(0, int(request.GET.get("min_context", "0") or 0))
    except ValueError:
        min_context = 0

    if query:
        models = models.filter(
            Q(name__icontains=query)
            | Q(model_id__icontains=query)
            | Q(description__icontains=query)
            | Q(provider__icontains=query)
        )
    if provider:
        models = models.filter(provider=provider)
    if thinking == "reasoning":
        models = models.filter(has_reasoning=True)
    elif thinking == "none":
        models = models.filter(has_reasoning=False)
    elif thinking:
        models = models.filter(thinking_levels_text__contains=f",{thinking},")
    if modality:
        models = models.filter(input_modalities_text__contains=f",{modality},")
    if free:
        models = models.filter(is_free=True)
    if min_context:
        models = models.filter(context_length__gte=min_context)

    models = models.order_by(*SORTS[sort])
    filters = {
        "q": query,
        "provider": provider,
        "thinking": thinking,
        "modality": modality,
        "free": free,
        "min_context": min_context,
        "sort": sort,
    }
    return models, filters


def _stats():
    all_models = ModelEntry.objects.all()
    contexts = list(all_models.values_list("context_length", flat=True))
    return {
        "total": all_models.count(),
        "providers": all_models.values("provider").distinct().count(),
        "free": all_models.filter(is_free=True).count(),
        "reasoning": all_models.filter(has_reasoning=True).count(),
        "median_context": int(statistics.median(contexts)) if contexts else 0,
        "max_context": all_models.aggregate(value=Max("context_length"))["value"] or 0,
        "last_sync": all_models.order_by("-synced_at").values_list("synced_at", flat=True).first(),
    }


def _provider_options():
    rows = (
        ModelEntry.objects.values("provider")
        .annotate(count=Count("id"))
        .order_by("-count", "provider")
    )
    return [
        {
            "slug": row["provider"],
            "label": PROVIDER_LABELS.get(row["provider"], row["provider"].replace("-", " ").title()),
            "count": row["count"],
            "hue": PROVIDER_HUES.get(row["provider"], hash_hue(row["provider"])),
        }
        for row in rows
    ]


def _active_filters(request, filters):
    chips = []

    def add(key, label):
        params = request.GET.copy()
        params.pop(key, None)
        chips.append({"label": label, "remove_url": f"?{params.urlencode()}"})

    if filters["q"]:
        add("q", f"“{filters['q']}”")
    if filters["provider"]:
        label = PROVIDER_LABELS.get(filters["provider"], filters["provider"])
        add("provider", f"Provider: {label}")
    if filters["thinking"]:
        labels = dict(THINKING_OPTIONS)
        add("thinking", f"Reasoning: {labels.get(filters['thinking'], filters['thinking'])}")
    if filters["modality"]:
        labels = dict(MODALITY_OPTIONS)
        add("modality", f"Input: {labels.get(filters['modality'], filters['modality'])}")
    if filters["free"]:
        add("free", "Free only")
    if filters["min_context"]:
        add("min_context", f"Context ≥ {filters['min_context'] // 1000}K")
    return chips


def _base_context(request):
    try:
        seed_error = None
        services.ensure_seeded()
    except services.GatewayError as exc:
        seed_error = str(exc)
    return {
        "stats": _stats(),
        "provider_options": _provider_options(),
        "thinking_options": THINKING_OPTIONS,
        "modality_options": MODALITY_OPTIONS,
        "context_options": CONTEXT_OPTIONS,
        "seed_error": seed_error,
    }


@require_GET
def index(request):
    context = _base_context(request)
    models, filters = filtered_models(request)
    context.update(
        {
            "models": models,
            "filters": filters,
            "result_count": models.count(),
            "active_filters": _active_filters(request, filters),
            "copy_data": [model.copy_payload() for model in models],
            "sorts": SORTS,
            "levels": LEVEL_ORDER,
        }
    )
    template = (
        "catalog/partials/results.html"
        if request.headers.get("x-atlas-partial") == "1"
        else "catalog/index.html"
    )
    return render(request, template, context)


@require_GET
def model_panel(request, model_id):
    model = get_object_or_404(ModelEntry, model_id=model_id)
    return render(
        request,
        "catalog/partials/model_panel.html",
        {
            "model": model,
            "raw_json": json.dumps(model.raw, indent=2, ensure_ascii=False),
            "levels": LEVEL_ORDER,
        },
    )


@require_POST
def refresh(request):
    try:
        payload = services.fetch_catalog()
        result = services.sync_payload(payload)
    except services.GatewayError as exc:
        messages.error(request, f"Gateway refresh failed: {exc}")
    else:
        messages.success(
            request,
            f"Synced {result['total']} models from the gateway "
            f"({result['created']} new, {result['updated']} updated, {result['removed']} removed).",
        )
    return redirect("index")


def _export_rows(models):
    return [model.copy_payload() for model in models]


@require_GET
def export(request):
    fmt = request.GET.get("format", "csv")
    models, _ = filtered_models(request)
    rows = _export_rows(models)
    stamp = date.today().strftime("%Y%m%d")

    if fmt == "json":
        body = json.dumps(rows, indent=2, ensure_ascii=False)
        response = HttpResponse(body, content_type="application/json; charset=utf-8")
        response["Content-Disposition"] = f'attachment; filename="kilo-models-{stamp}.json"'
        return response

    if fmt == "markdown":
        lines = [
            "| Model | ID | Provider | Context | In $/1M | Out $/1M | Reasoning | Modalities |",
            "| --- | --- | --- | --- | --- | --- | --- | --- |",
        ]
        for row in rows:
            prompt = "—" if row["prompt_per_million_usd"] is None else f"${row['prompt_per_million_usd']:.4g}"
            completion = "—" if row["completion_per_million_usd"] is None else f"${row['completion_per_million_usd']:.4g}"
            lines.append(
                "| {name} | {id} | {provider} | {context:,} | {prompt} | {completion} | {reasoning} | {modalities} |".format(
                    name=row["name"].replace("|", "\\|"),
                    id=row["id"],
                    provider=row["provider"],
                    context=row["context_length"],
                    prompt=prompt,
                    completion=completion,
                    reasoning=", ".join(row["thinking_levels"]) or ("toggle" if row["reasoning"] else "—"),
                    modalities=", ".join(row["input_modalities"]),
                )
            )
        response = HttpResponse("\n".join(lines) + "\n", content_type="text/markdown; charset=utf-8")
        response["Content-Disposition"] = f'attachment; filename="kilo-models-{stamp}.md"'
        return response

    buffer = io.StringIO()
    writer = csv.writer(buffer)
    writer.writerow(
        [
            "id", "name", "provider", "context_length", "max_output_tokens",
            "prompt_per_million_usd", "completion_per_million_usd", "free",
            "reasoning", "thinking_levels", "input_modalities", "output_modalities",
            "alias_target", "description",
        ]
    )
    for row in rows:
        writer.writerow(
            [
                row["id"], row["name"], row["provider"], row["context_length"],
                row["max_output_tokens"], row["prompt_per_million_usd"],
                row["completion_per_million_usd"], row["free"], row["reasoning"],
                "|".join(row["thinking_levels"]), "|".join(row["input_modalities"]),
                "|".join(row["output_modalities"]), row["alias_target"] or "",
                row["description"],
            ]
        )
    response = HttpResponse(buffer.getvalue(), content_type="text/csv; charset=utf-8")
    response["Content-Disposition"] = f'attachment; filename="kilo-models-{stamp}.csv"'
    return response


@require_GET
def stats_api(request):
    return JsonResponse(_stats())
