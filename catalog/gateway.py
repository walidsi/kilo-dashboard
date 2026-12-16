"""Fetch and normalize the Kilo gateway model catalogue.

The gateway returns an OpenRouter-shaped payload: a ``data`` list of model
objects with pricing expressed as USD strings per token. This module turns
that into a flat, display-ready structure the dashboard can render and sort.
"""

from __future__ import annotations

import json
import logging
import urllib.request
from datetime import date, datetime, timedelta, timezone
from decimal import Decimal, InvalidOperation
from typing import Any
from urllib.parse import urlsplit

from django.conf import settings
from django.core.cache import cache

logger = logging.getLogger(__name__)

CACHE_KEY = "kilo:catalog:v2"
PER_MILLION = Decimal(1_000_000)
EFFORT_ORDER = ("none", "minimal", "low", "medium", "high", "xhigh", "max")
TOKEN_PRICE_KEYS = ("prompt", "completion", "input_cache_read", "input_cache_write")
UNIT_PRICE_KEYS = ("request", "image", "web_search", "internal_reasoning")

VENDOR_LABELS = {
    "aion-labs": "Aion Labs",
    "amazon": "Amazon",
    "anthropic": "Anthropic",
    "arcee-ai": "Arcee AI",
    "baidu": "Baidu",
    "bytedance-seed": "ByteDance",
    "cohere": "Cohere",
    "deepseek": "DeepSeek",
    "dots-studio": "Dots Studio",
    "google": "Google",
    "inclusionai": "InclusionAI",
    "kilo-auto": "Kilo Auto",
    "liquid": "Liquid AI",
    "meta": "Meta",
    "meta-llama": "Meta",
    "minimax": "MiniMax",
    "mistralai": "Mistral AI",
    "moondream": "Moondream",
    "moonshotai": "Moonshot AI",
    "nex-agi": "Nex AGI",
    "nvidia": "NVIDIA",
    "openai": "OpenAI",
    "openrouter": "OpenRouter",
    "particle-ai": "Particle AI",
    "perplexity": "Perplexity",
    "prism-ml": "Prism ML",
    "qwen": "Qwen",
    "recursive": "Recursive",
    "reflection": "Reflection",
    "sakana": "Sakana AI",
    "scaledown": "ScaleDown",
    "stealth": "Stealth",
    "stepfun": "StepFun",
    "tencent": "Tencent",
    "thedrummer": "TheDrummer",
    "thinkingmachines": "Thinking Machines",
    "unbiased": "Unbiased",
    "x-ai": "xAI",
    "xiaomi": "Xiaomi",
    "z-ai": "Z.ai",
}


def _decimal(value: Any) -> Decimal | None:
    if value is None or value == "":
        return None
    try:
        return Decimal(str(value))
    except (InvalidOperation, ValueError):
        return None


def _token_price(value: Any) -> float | None:
    """Convert a per-token USD string into USD per million tokens."""
    amount = _decimal(value)
    if amount is None or amount < 0:
        return None
    return float(amount * PER_MILLION)


def _unit_price(value: Any) -> float | None:
    """Per-request style prices are already expressed in USD."""
    amount = _decimal(value)
    if amount is None or amount < 0:
        return None
    return float(amount)


def format_price(value: float | None) -> str:
    if value is None:
        return "—"
    if value == 0:
        return "free"
    if value >= 1:
        return f"${value:,.2f}"
    if value >= 0.01:
        return f"${value:.3f}"
    return f"${value:.4f}"


def format_unit_price(value: float | None) -> str:
    if value is None:
        return "—"
    if value == 0:
        return "free"
    if value >= 1:
        return f"${value:,.2f}"
    return f"${value:.4f}"


def format_tokens(value: int | None) -> str:
    if not value:
        return "—"
    if value >= 1_000_000:
        return f"{value / 1_000_000:.2f}".rstrip("0").rstrip(".") + "M"
    if value >= 1_000:
        thousands = value / 1_000
        if thousands >= 10:
            return f"{thousands:.0f}K"
        return f"{thousands:.1f}".rstrip("0").rstrip(".") + "K"
    return str(value)


def _vendor_key(model_id: str) -> str:
    return model_id.split("/", 1)[0].lstrip("~").lower()


def _vendor_label(key: str) -> str:
    if key in VENDOR_LABELS:
        return VENDOR_LABELS[key]
    return key.replace("-", " ").replace("_", " ").title()


def _reasoning(model: dict[str, Any]) -> dict[str, Any]:
    opencode = model.get("opencode") or {}
    options = opencode.get("reasoning_options") or []
    variants = list((opencode.get("variants") or {}).keys())
    params = model.get("supported_parameters") or []

    modes: list[str] = []
    levels: list[str] = []
    for option in options:
        if not isinstance(option, dict):
            continue
        kind = option.get("type")
        if kind and kind not in modes:
            modes.append(kind)
        if kind == "effort":
            for level in option.get("values") or []:
                if level not in levels:
                    levels.append(level)

    if not levels:
        levels = [variant for variant in variants if variant in EFFORT_ORDER]
    levels.sort(key=lambda level: EFFORT_ORDER.index(level) if level in EFFORT_ORDER else 99)

    supported = bool(options) or any(
        param in params for param in ("reasoning", "reasoning_effort", "include_reasoning")
    )

    if "effort" in modes and "toggle" in modes:
        kind = "both"
    elif "effort" in modes or levels:
        kind = "effort"
    elif "toggle" in modes or supported:
        kind = "toggle"
    else:
        kind = "none"

    if kind == "effort" and levels:
        label = f"{levels[0]} → {levels[-1]}" if len(levels) > 1 else levels[0]
        short = f"{levels[0]}–{levels[-1]}" if len(levels) > 1 else levels[0]
    elif kind == "both":
        label = f"toggle + {len(levels)} levels"
        short = f"tog+{len(levels)}"
    elif kind == "toggle":
        label = "on / off"
        short = "toggle"
    else:
        label = "—"
        short = "—"

    depth = len(levels) if levels else (1 if supported else 0)

    return {
        "supported": supported,
        "kind": kind,
        "modes": modes,
        "levels": levels,
        "variants": variants,
        "label": label,
        "short": short,
        "depth": depth,
    }


def _safety(model: dict[str, Any]) -> dict[str, Any] | None:
    raw = model.get("enkrypt")
    if not isinstance(raw, dict) or not raw:
        return None
    scores = {
        key: raw.get(key)
        for key in (
            "risk_score",
            "safety_score",
            "bias_score",
            "cbrn_score",
            "harmful_score",
            "insecure_code_score",
            "toxicity_score",
            "robustness_score",
            "jailbreak_score",
            "evasion_score",
            "nist_score",
            "owasp_score",
        )
        if raw.get(key) is not None
    }
    return {
        "scores": scores,
        "freshness": raw.get("freshness"),
        "checked": (raw.get("lastCheckedAt") or "")[:10] or None,
        "source": raw.get("source"),
    }


def _benchmark(model: dict[str, Any]) -> dict[str, Any] | None:
    raw = model.get("terminalBench")
    if not isinstance(raw, dict) or raw.get("overallScore") is None:
        return None
    score = float(raw["overallScore"])
    cost = raw.get("avgAttemptCostUsd")
    return {
        "score": score,
        "score_display": f"{score * 100:.1f}%",
        "cost": float(cost) if cost is not None else None,
        "cost_display": f"${float(cost):,.2f}" if cost is not None else "—",
    }


def _retiring(retires_on: str | None) -> bool:
    if not retires_on:
        return False
    try:
        when = date.fromisoformat(retires_on[:10])
    except ValueError:
        return False
    return when <= date.today() + timedelta(days=120)


def normalize(model: dict[str, Any]) -> dict[str, Any]:
    model_id = str(model["id"])
    vendor = _vendor_key(model_id)
    architecture = model.get("architecture") or {}
    top_provider = model.get("top_provider") or {}
    raw_pricing = model.get("pricing") or {}

    pricing: dict[str, float | None] = {}
    for key in TOKEN_PRICE_KEYS:
        pricing[key] = _token_price(raw_pricing.get(key))
    for key in UNIT_PRICE_KEYS:
        pricing[key] = _unit_price(raw_pricing.get(key))

    discount = _decimal(raw_pricing.get("discount"))
    pricing["discount"] = float(discount) if discount else None

    variable = any(
        (_decimal(raw_pricing.get(key)) or Decimal(0)) < 0 for key in TOKEN_PRICE_KEYS
    )

    pricing_display = {
        key: format_price(pricing[key]) for key in TOKEN_PRICE_KEYS
    }
    pricing_display.update(
        {key: format_unit_price(pricing[key]) for key in UNIT_PRICE_KEYS}
    )

    created = None
    if model.get("created"):
        try:
            created = datetime.fromtimestamp(
                int(model["created"]), tz=timezone.utc
            ).date().isoformat()
        except (ValueError, OSError, OverflowError):
            created = None

    retires_on = model.get("retires_on") or model.get("expiration_date")
    if retires_on:
        retires_on = str(retires_on)[:10]

    input_modalities = list(architecture.get("input_modalities") or [])
    output_modalities = list(architecture.get("output_modalities") or [])
    params = list(model.get("supported_parameters") or [])
    providers = list(model.get("inference_provider_ids") or [])
    auto_routing = list((model.get("autoRouting") or {}).get("models") or [])
    reasoning = _reasoning(model)

    search_blob = " ".join(
        [
            model_id,
            str(model.get("name") or ""),
            _vendor_label(vendor),
            str(model.get("description") or ""),
            " ".join(params),
            " ".join(providers),
            " ".join(input_modalities + output_modalities),
            str(architecture.get("tokenizer") or ""),
            str(model.get("alias_target") or ""),
            " ".join(auto_routing),
        ]
    ).lower()

    return {
        "id": model_id,
        "name": str(model.get("name") or model_id),
        "vendor": vendor,
        "vendor_label": _vendor_label(vendor),
        "description": str(model.get("description") or "").strip(),
        "context_length": model.get("context_length")
        or top_provider.get("context_length"),
        "context_display": format_tokens(
            model.get("context_length") or top_provider.get("context_length")
        ),
        "max_completion_tokens": top_provider.get("max_completion_tokens"),
        "max_out_display": format_tokens(top_provider.get("max_completion_tokens")),
        "pricing": pricing,
        "pricing_display": pricing_display,
        "variable_pricing": variable,
        "is_free": bool(model.get("isFree")),
        "input_modalities": input_modalities,
        "output_modalities": output_modalities,
        "tokenizer": architecture.get("tokenizer"),
        "supported_parameters": params,
        "reasoning": reasoning,
        "providers": providers,
        "created": created,
        "retires_on": retires_on,
        "retiring": _retiring(retires_on),
        "alias_target": model.get("alias_target"),
        "benchmark": _benchmark(model),
        "safety": _safety(model),
        "auto_routing": auto_routing,
        "may_train_on_prompts": bool(model.get("mayTrainOnYourPrompts")),
        "is_moderated": bool(top_provider.get("is_moderated")),
        "preferred_index": model.get("preferredIndex") or 0,
        "search": search_blob,
    }


def public_model(model: dict[str, Any]) -> dict[str, Any]:
    """A copy safe to serialize to JSON or embed in the page."""
    return {key: value for key, value in model.items() if key != "search"}


def index_entry(model: dict[str, Any]) -> dict[str, Any]:
    """A compact record for the client-side table.

    Short keys keep the embedded payload small; the full record is served by
    the detail endpoint when a row is opened.
    """
    pricing = model["pricing"]
    display = model["pricing_display"]
    reasoning = model["reasoning"]
    benchmark = model["benchmark"]

    return {
        "id": model["id"],
        "name": model["name"],
        "vendor": model["vendor"],
        "vendorLabel": model["vendor_label"],
        "desc": model["description"][:280],
        "ctx": model["context_length"],
        "ctxd": model["context_display"],
        "maxout": model["max_completion_tokens"],
        "maxoutd": model["max_out_display"],
        "p": [
            pricing["prompt"],
            pricing["completion"],
            pricing["input_cache_read"],
            pricing["input_cache_write"],
        ],
        "pd": [
            display["prompt"],
            display["completion"],
            display["input_cache_read"],
            display["input_cache_write"],
        ],
        "var": model["variable_pricing"],
        "free": model["is_free"],
        "in": model["input_modalities"],
        "out": model["output_modalities"],
        "r": {
            "kind": reasoning["kind"],
            "short": reasoning["short"],
            "label": reasoning["label"],
            "levels": reasoning["levels"],
            "supported": reasoning["supported"],
            "depth": reasoning["depth"],
        },
        "bench": (
            {
                "score": benchmark["score"],
                "display": benchmark["score_display"],
                "cost": benchmark["cost_display"],
            }
            if benchmark
            else None
        ),
        "ret": model["retires_on"],
        "retiring": model["retiring"],
        "pi": model["preferred_index"],
        "tok": model["tokenizer"],
        "feat": [
            feature
            for feature, present in (
                ("tools", "tools" in model["supported_parameters"]),
                ("reasoning", reasoning["supported"]),
                (
                    "structured_outputs",
                    "structured_outputs" in model["supported_parameters"],
                ),
                ("vision", "image" in model["input_modalities"]),
                ("audio", "audio" in model["input_modalities"]),
                ("video", "video" in model["input_modalities"]),
                ("pdf", "pdf" in model["input_modalities"]),
                ("image_out", "image" in model["output_modalities"]),
                ("free", model["is_free"]),
                ("benchmark", benchmark is not None),
                ("safety", model["safety"] is not None),
                ("retiring", model["retiring"]),
                ("auto", bool(model["auto_routing"])),
            )
            if present
        ],
    }


def build_catalog(payload: Any) -> dict[str, Any]:
    items = payload.get("data") if isinstance(payload, dict) else payload
    if not isinstance(items, list):
        raise ValueError("Unexpected catalogue payload: expected a list of models")

    models = [
        normalize(item)
        for item in items
        if isinstance(item, dict) and item.get("id")
    ]
    models.sort(key=lambda model: (model["preferred_index"], model["name"].casefold()))

    now = datetime.now(timezone.utc)
    source = settings.KILO_MODELS_URL
    return {
        "models": models,
        "count": len(models),
        "fetched_at": now.isoformat(timespec="seconds"),
        "fetched_display": now.strftime("%d %b %Y · %H:%M UTC"),
        "source": source,
        "source_host": urlsplit(source).netloc,
        "stale": False,
        "error": None,
    }


def _download(url: str, timeout: float) -> Any:
    request = urllib.request.Request(
        url,
        headers={
            "Accept": "application/json",
            "User-Agent": "kilo-model-index/1.0 (+django dashboard)",
        },
    )
    with urllib.request.urlopen(request, timeout=timeout) as response:
        body = response.read()
    return json.loads(body.decode("utf-8"))


def fetch_catalog(force: bool = False) -> dict[str, Any]:
    """Return the catalogue, cached for ``KILO_CACHE_TTL`` seconds.

    A failed refresh never discards a usable cached catalogue; it is returned
    with ``stale`` set and the error attached.
    """
    cached = cache.get(CACHE_KEY)
    if cached and not force:
        return cached

    try:
        payload = _download(settings.KILO_MODELS_URL, settings.KILO_HTTP_TIMEOUT)
        catalog = build_catalog(payload)
    except Exception as exc:  # network, JSON, or shape errors
        logger.warning("Kilo catalogue refresh failed: %s", exc)
        if cached:
            return {**cached, "stale": True, "error": str(exc)}
        return {
            "models": [],
            "count": 0,
            "fetched_at": None,
            "fetched_display": "never",
            "source": settings.KILO_MODELS_URL,
            "source_host": urlsplit(settings.KILO_MODELS_URL).netloc,
            "stale": True,
            "error": str(exc),
        }

    cache.set(CACHE_KEY, catalog, settings.KILO_CACHE_TTL)
    return catalog
