"""Fetch, normalize, and cache the Kilo gateway model catalog."""

from __future__ import annotations

import json
import math
from urllib.error import URLError
from urllib.request import Request, urlopen

from django.core.cache import cache
from django.utils import timezone
from django.utils.dateparse import parse_datetime

GATEWAY_MODELS_URL = "https://ai-gateway.kilo.ai/api/v1/models"
CACHE_KEY = "kilo:models:snapshot:v1"
STALE_CACHE_KEY = "kilo:models:snapshot:stale:v1"
CACHE_SECONDS = 300
REQUEST_TIMEOUT_SECONDS = 20

THINKING_ORDER = ["none", "minimal", "low", "medium", "high", "xhigh", "max"]
PROVIDER_LABELS = {
    "ai21": "AI21",
    "amazon": "Amazon",
    "anthropic": "Anthropic",
    "arcee-ai": "Arcee",
    "baidu": "Baidu",
    "bytedance": "ByteDance",
    "cohere": "Cohere",
    "deepseek": "DeepSeek",
    "google": "Google",
    "inclusionai": "InclusionAI",
    "kilo-auto": "Kilo Auto",
    "meta-llama": "Meta",
    "microsoft": "Microsoft",
    "minimax": "MiniMax",
    "mistralai": "Mistral",
    "moonshotai": "Moonshot AI",
    "nousresearch": "Nous Research",
    "nvidia": "NVIDIA",
    "openai": "OpenAI",
    "openrouter": "OpenRouter",
    "perplexity": "Perplexity",
    "qwen": "Qwen",
    "tencent": "Tencent",
    "x-ai": "xAI",
    "z-ai": "Z.ai",
}


class GatewayError(Exception):
    """Raised when the gateway cannot provide a usable catalog."""


def _finite_number(value, default=0.0) -> float:
    try:
        number = float(value)
    except (TypeError, ValueError):
        return default
    return number if math.isfinite(number) else default


def _per_million(value) -> float | None:
    """Convert a per-token USD string to USD per million tokens."""
    if value is None:
        return None
    number = _finite_number(value, default=-1.0)
    if number < 0:
        return None
    return round(number * 1_000_000, 6)


def _unix_timestamp(value) -> int:
    if isinstance(value, str):
        parsed = parse_datetime(value)
        if parsed is not None:
            return int(parsed.timestamp())
    return int(_finite_number(value))


def _provider_name(model_id: str, name: str) -> str:
    if ":" in name:
        return name.split(":", 1)[0].strip()
    provider_id = model_id.split("/", 1)[0] if "/" in model_id else "other"
    if provider_id in PROVIDER_LABELS:
        return PROVIDER_LABELS[provider_id]
    return provider_id.replace("-", " ").replace("_", " ").title()


def _thinking_levels(opencode: dict) -> list[str]:
    levels: list[str] = []
    for option in opencode.get("reasoning_options") or []:
        if isinstance(option, dict) and option.get("type") == "effort":
            levels.extend(str(value) for value in option.get("values") or [])
    variants = opencode.get("variants") or {}
    if not levels:
        for config in variants.values():
            if not isinstance(config, dict):
                continue
            effort = (config.get("reasoning") or {}).get("effort")
            if effort:
                levels.append(str(effort))
    if not levels:
        levels.extend(str(name) for name in variants)

    unique = list(dict.fromkeys(level for level in levels if level))
    return sorted(
        unique,
        key=lambda level: (
            THINKING_ORDER.index(level) if level in THINKING_ORDER else len(THINKING_ORDER),
            level,
        ),
    )


def _variants(opencode: dict) -> list[dict]:
    variants = []
    for name, config in (opencode.get("variants") or {}).items():
        if not isinstance(config, dict):
            continue
        reasoning = config.get("reasoning") or {}
        variants.append(
            {
                "name": str(name),
                "enabled": reasoning.get("enabled"),
                "effort": reasoning.get("effort"),
                "verbosity": config.get("verbosity"),
            }
        )
    return variants


def normalize_model(model: dict) -> dict:
    """Turn one gateway record into the stable shape used by the dashboard."""
    model_id = str(model.get("id") or "")
    name = str(model.get("name") or model_id)
    pricing = model.get("pricing") or {}
    architecture = model.get("architecture") or {}
    top_provider = model.get("top_provider") or {}
    opencode = model.get("opencode") or {}
    supported_parameters = [
        str(parameter) for parameter in model.get("supported_parameters") or []
    ]

    prompt_per_million = _per_million(pricing.get("prompt"))
    completion_per_million = _per_million(pricing.get("completion"))
    is_auto_router = prompt_per_million is None and completion_per_million is None
    is_free = bool(model.get("isFree")) or (
        not is_auto_router
        and prompt_per_million == 0
        and completion_per_million == 0
    )

    return {
        "id": model_id,
        "name": name,
        "short_name": name.split(":", 1)[1].strip() if ":" in name else name,
        "provider": _provider_name(model_id, name),
        "provider_id": model_id.split("/", 1)[0].lstrip("~") if "/" in model_id else "other",
        "description": str(model.get("description") or ""),
        "created": _unix_timestamp(model.get("created")),
        "canonical_slug": model.get("canonical_slug") or "",
        "hugging_face_id": model.get("hugging_face_id") or "",
        "context_length": int(
            _finite_number(
                model.get("context_length") or top_provider.get("context_length")
            )
        ),
        "max_completion_tokens": int(
            _finite_number(top_provider.get("max_completion_tokens"))
        ),
        "input_modalities": list(architecture.get("input_modalities") or []),
        "output_modalities": list(architecture.get("output_modalities") or []),
        "tokenizer": architecture.get("tokenizer") or "Unknown",
        "is_moderated": bool(top_provider.get("is_moderated")),
        "pricing": {
            "prompt_per_million": prompt_per_million,
            "completion_per_million": completion_per_million,
            "cache_read_per_million": _per_million(pricing.get("input_cache_read")),
            "cache_write_per_million": _per_million(pricing.get("input_cache_write")),
            "request": _finite_number(pricing.get("request")),
            "image": _finite_number(pricing.get("image")),
            "web_search": _finite_number(pricing.get("web_search")),
            "internal_reasoning_per_million": _per_million(
                pricing.get("internal_reasoning")
            ),
            "discount": _finite_number(pricing.get("discount")),
        },
        "is_free": is_free,
        "is_auto_router": is_auto_router,
        "supports_reasoning": any(
            parameter in supported_parameters
            for parameter in ("reasoning", "include_reasoning")
        ),
        "supports_reasoning_effort": "reasoning_effort" in supported_parameters,
        "supports_tools": "tools" in supported_parameters,
        "supports_structured_outputs": "structured_outputs"
        in supported_parameters,
        "supports_vision": "image" in (architecture.get("input_modalities") or []),
        "thinking_levels": _thinking_levels(opencode),
        "variants": _variants(opencode),
        "supported_parameters": supported_parameters,
        "inference_provider_ids": list(model.get("inference_provider_ids") or []),
        "auto_routing_models": list((model.get("autoRouting") or {}).get("models") or []),
        "may_train_on_prompts": bool(model.get("mayTrainOnYourPrompts")),
        "preferred_index": int(_finite_number(model.get("preferredIndex"))),
        "expiration_date": model.get("expiration_date") or "",
        "retires_on": model.get("retires_on") or "",
    }


def summarize(models: list[dict]) -> dict:
    return {
        "total": len(models),
        "providers": len({model["provider"] for model in models}),
        "free": sum(model["is_free"] for model in models),
        "reasoning": sum(model["supports_reasoning"] for model in models),
        "vision": sum(model["supports_vision"] for model in models),
        "max_context": max((model["context_length"] for model in models), default=0),
    }


def _download_snapshot() -> dict:
    request = Request(
        GATEWAY_MODELS_URL,
        headers={"Accept": "application/json", "User-Agent": "Kilo-Model-Atlas/1.0"},
    )
    try:
        with urlopen(request, timeout=REQUEST_TIMEOUT_SECONDS) as response:
            payload = json.load(response)
    except (URLError, TimeoutError, json.JSONDecodeError) as exc:
        raise GatewayError("The Kilo gateway could not be reached.") from exc

    records = payload.get("data") if isinstance(payload, dict) else None
    if not isinstance(records, list) or not records:
        raise GatewayError("The Kilo gateway returned an unexpected payload.")

    models = [normalize_model(record) for record in records if isinstance(record, dict)]
    return {
        "models": models,
        "stats": summarize(models),
        "source": GATEWAY_MODELS_URL,
        "fetched_at": timezone.now().isoformat(),
        "stale": False,
        "error": "",
    }


def get_snapshot(force_refresh: bool = False) -> dict:
    """Return a fresh-enough cached snapshot, falling back to the last good copy."""
    if not force_refresh:
        cached = cache.get(CACHE_KEY)
        if cached is not None:
            return cached

    try:
        snapshot = _download_snapshot()
    except GatewayError as exc:
        stale = cache.get(STALE_CACHE_KEY)
        if stale is not None:
            return {**stale, "stale": True, "error": str(exc)}
        return {
            "models": [],
            "stats": summarize([]),
            "source": GATEWAY_MODELS_URL,
            "fetched_at": "",
            "stale": True,
            "error": str(exc),
        }

    cache.set(CACHE_KEY, snapshot, CACHE_SECONDS)
    cache.set(STALE_CACHE_KEY, snapshot, None)
    return snapshot
