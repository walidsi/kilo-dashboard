from django.contrib import messages
from django.db.models import Count, F, Max, Min, Q
from django.http import JsonResponse
from django.shortcuts import redirect, render
from django.urls import reverse
from django.utils import timezone
from django.views.decorators.http import require_POST

from .models import ModelEntry
from .services import GatewayError, provider_label, sync_catalogue

SORTS = {
    "name",
    "-name",
    "provider",
    "context",
    "-context",
    "price_in",
    "-price_in",
    "price_out",
    "-price_out",
    "newest",
}
DEFAULT_SORT = "provider"


def apply_sort(queryset, key: str):
    """Order a queryset, keeping unknown/null values at the bottom."""
    nulls_last = {
        "context": F("context_length").asc(nulls_last=True),
        "-context": F("context_length").desc(nulls_last=True),
        "price_in": F("prompt_price").asc(nulls_last=True),
        "-price_in": F("prompt_price").desc(nulls_last=True),
        "price_out": F("completion_price").asc(nulls_last=True),
        "-price_out": F("completion_price").desc(nulls_last=True),
        "newest": F("created").desc(nulls_last=True),
    }
    if key in nulls_last:
        return queryset.order_by(nulls_last[key], "name")
    if key == "name":
        return queryset.order_by("name", "provider")
    if key == "-name":
        return queryset.order_by("-name")
    return queryset.order_by("provider", "name")


SORT_CHOICES = [
    ("provider", "Provider A–Z"),
    ("name", "Name A–Z"),
    ("-name", "Name Z–A"),
    ("price_in", "Cheapest input"),
    ("-price_in", "Priciest input"),
    ("price_out", "Cheapest output"),
    ("-price_out", "Priciest output"),
    ("-context", "Largest context"),
    ("context", "Smallest context"),
    ("newest", "Newest"),
]


def _decimal(value):
    return float(value) if value is not None else None


def serialize(entry: ModelEntry) -> dict:
    """A clean, copy-friendly representation of a model."""
    return {
        "id": entry.model_id,
        "name": entry.name,
        "provider": entry.provider,
        "provider_label": provider_label(entry.provider),
        "description": entry.description,
        "created": entry.created.isoformat() if entry.created else None,
        "context_length": entry.context_length,
        "max_completion_tokens": entry.max_completion_tokens,
        "pricing_per_1m_tokens": {
            "input": _decimal(entry.prompt_price),
            "output": _decimal(entry.completion_price),
            "cache_read": _decimal(entry.cache_read_price),
            "cache_write": _decimal(entry.cache_write_price),
        },
        "other_pricing": {
            "per_request": _decimal(entry.request_price),
            "web_search": _decimal(entry.web_search_price),
        },
        "is_free": entry.is_free,
        "is_moderated": entry.is_moderated,
        "may_train_on_prompts": entry.may_train_on_prompts,
        "input_modalities": entry.input_modalities,
        "output_modalities": entry.output_modalities,
        "tokenizer": entry.tokenizer,
        "supported_parameters": entry.supported_parameters,
        "thinking_levels": entry.thinking_levels,
        "thinking_options": entry.thinking_options,
        "variants": entry.variants,
        "benchmarks": entry.benchmarks,
    }


def filtered_queryset(request):
    qs = ModelEntry.objects.all()

    q = (request.GET.get("q") or "").strip()
    if q:
        terms = [t for t in q.split() if t]
        for term in terms:
            qs = qs.filter(
                Q(name__icontains=term)
                | Q(model_id__icontains=term)
                | Q(provider__icontains=term)
                | Q(description__icontains=term)
            )

    provider = request.GET.get("provider") or ""
    if provider:
        qs = qs.filter(provider=provider)

    modality = request.GET.get("modality") or ""
    if modality not in {"image", "audio", "video", "text", "file", "pdf"}:
        modality = ""

    if request.GET.get("free") in {"1", "on", "true"}:
        qs = qs.filter(is_free=True)
    if request.GET.get("reasoning") in {"1", "on", "true"}:
        qs = qs.filter(supports_reasoning=True)
    try:
        max_price = float(request.GET.get("max_price") or "")
    except ValueError:
        max_price = None
    if max_price is not None:
        qs = qs.filter(prompt_price__isnull=False, prompt_price__lte=max_price)

    try:
        min_context = int(request.GET.get("min_context") or "")
    except ValueError:
        min_context = None
    if min_context:
        qs = qs.filter(context_length__gte=min_context)

    return qs, {
        "q": q,
        "provider": provider,
        "free": request.GET.get("free") in {"1", "on", "true"},
        "reasoning": request.GET.get("reasoning") in {"1", "on", "true"},
        "tools": request.GET.get("tools") in {"1", "on", "true"},
        "vision": request.GET.get("vision") in {"1", "on", "true"},
        "thinking": request.GET.get("thinking") or "",
        "modality": modality,
        "max_price": request.GET.get("max_price") or "",
        "min_context": request.GET.get("min_context") or "",
        "sort": request.GET.get("sort") if request.GET.get("sort") in SORTS else DEFAULT_SORT,
    }


def filtered_entries(request):
    """Return the ordered, fully filtered list for the dashboard and API.

    Capability filters read JSON arrays, and the JSON ``contains`` lookup is not
    supported on SQLite, so they are applied in Python (the catalogue is small).
    """
    qs, filters = filtered_queryset(request)
    entries = list(apply_sort(qs, filters["sort"]))

    if filters["thinking"]:
        entries = [e for e in entries if filters["thinking"] in (e.thinking_levels or [])]
    if filters["tools"]:
        entries = [e for e in entries if "tools" in (e.supported_parameters or [])]
    if filters["vision"]:
        entries = [e for e in entries if e.is_vision]
    if filters["modality"]:
        entries = [e for e in entries if filters["modality"] in (e.input_modalities or [])]

    return entries, filters


def dashboard(request):
    entries, filters = filtered_entries(request)

    total = ModelEntry.objects.count()
    providers = list(
        ModelEntry.objects.values("provider")
        .annotate(count=Count("id"))
        .order_by("-count", "provider")
    )
    for item in providers:
        item["label"] = provider_label(item["provider"])

    aggregate = ModelEntry.objects.aggregate(
        free=Count("id", filter=Q(is_free=True)),
        reasoning=Count("id", filter=Q(supports_reasoning=True)),
        max_context=Max("context_length"),
        cheapest=Min("prompt_price", filter=Q(prompt_price__gt=0)),
    )
    stats = {
        "total": total,
        "shown": len(entries),
        "providers": len(providers),
        "free": aggregate["free"] or 0,
        "reasoning": aggregate["reasoning"] or 0,
        "max_context": aggregate["max_context"] or 0,
        "cheapest": aggregate["cheapest"],
    }

    last_synced = ModelEntry.objects.aggregate(latest=Max("synced_at"))["latest"]

    effort_levels = set()
    for levels in ModelEntry.objects.values_list("thinking_levels", flat=True):
        effort_levels.update(levels or [])
    order = ["minimal", "low", "medium", "high", "xhigh", "max", "thinking", "reasoning"]
    effort_levels = sorted(effort_levels, key=lambda e: (order.index(e) if e in order else 99, e))

    payload = [serialize(entry) for entry in entries]

    context = {
        "entries": entries,
        "models_payload": payload,
        "stats": stats,
        "providers": providers,
        "filters": filters,
        "sort_choices": SORT_CHOICES,
        "effort_levels": effort_levels,
        "last_synced": last_synced,
        "active_filter_count": sum(
            1
            for key in (
                "provider",
                "free",
                "reasoning",
                "tools",
                "vision",
                "thinking",
                "modality",
                "max_price",
                "min_context",
            )
            if filters.get(key)
        ),
        "export_url": reverse("catalog:api_models"),
    }
    return render(request, "catalog/dashboard.html", context)


def api_models(request):
    """JSON view of the filtered catalogue, used by exports and integrations."""
    entries, filters = filtered_entries(request)
    return JsonResponse(
        {
            "count": len(entries),
            "filters": filters,
            "data": [serialize(entry) for entry in entries],
            "generated_at": timezone.now().isoformat(),
        }
    )


@require_POST
def sync_models(request):
    try:
        result = sync_catalogue()
    except GatewayError as exc:
        messages.error(request, str(exc))
    else:
        messages.success(
            request,
            f"Synced {result['stored']} models from the gateway"
            + (f" · removed {result['removed']} retired" if result["removed"] else ""),
        )
    return redirect(reverse("catalog:dashboard"))
