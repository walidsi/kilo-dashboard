from __future__ import annotations

import time
from typing import Any

import httpx

KILO_MODELS_URL = "https://ai-gateway.kilo.ai/api/v1/models"
CACHE_TTL_SECONDS = 300

_cache: dict[str, Any] = {
    "fetched_at": 0.0,
    "models": [],
    "error": None,
}


def _to_float(value: Any) -> float | None:
    if value is None or value == "":
        return None
    try:
        return float(value)
    except (TypeError, ValueError):
        return None


def _per_million(value: Any) -> float | None:
    num = _to_float(value)
    if num is None or num < 0:
        return None
    return round(num * 1_000_000, 4)


def _format_price(per_m: float | None, is_dynamic: bool = False) -> str:
    if is_dynamic:
        return "Dynamic"
    if per_m is None:
        return "—"
    if per_m == 0:
        return "$0"
    if per_m < 0.01:
        return f"${per_m:.4f}"
    if per_m < 1:
        return f"${per_m:.3f}"
    return f"${per_m:.2f}"


def _format_context(tokens: int | None) -> str:
    if not tokens:
        return "—"
    if tokens >= 1_000_000:
        val = tokens / 1_000_000
        return f"{val:.1f}M" if val % 1 else f"{int(val)}M"
    if tokens >= 1_000:
        val = tokens / 1_000
        return f"{val:.1f}K" if val % 1 else f"{int(val)}K"
    return str(tokens)


def _extract_thinking(raw: dict[str, Any]) -> tuple[bool, list[str], str]:
    params = raw.get("supported_parameters") or []
    opencode = raw.get("opencode") or {}
    levels: list[str] = []

    for opt in opencode.get("reasoning_options") or []:
        if isinstance(opt, dict):
            vals = opt.get("values") or []
            for v in vals:
                s = str(v)
                if s not in levels:
                    levels.append(s)

    if not levels and isinstance(opencode.get("variants"), dict):
        for k, v in opencode["variants"].items():
            if isinstance(v, dict) and "reasoning" in v:
                s = str(k)
                if s not in levels:
                    levels.append(s)

    has_reasoning = (
        bool(levels)
        or "reasoning" in params
        or "reasoning_effort" in params
        or "include_reasoning" in params
    )

    if levels:
        summary = " / ".join(levels)
    elif has_reasoning:
        summary = "Supported"
    else:
        summary = "None"

    return has_reasoning, levels, summary


def normalize_model(raw: dict[str, Any]) -> dict[str, Any]:
    model_id = str(raw.get("id") or "")
    provider = model_id.split("/", 1)[0] if "/" in model_id else "other"
    name = str(raw.get("name") or model_id)
    description = str(raw.get("description") or "").strip()

    pricing = raw.get("pricing") or {}
    raw_prompt = _to_float(pricing.get("prompt"))
    raw_completion = _to_float(pricing.get("completion"))
    is_dynamic = (raw_prompt is not None and raw_prompt < 0) or (
        raw_completion is not None and raw_completion < 0
    )

    prompt_per_m = _per_million(pricing.get("prompt"))
    completion_per_m = _per_million(pricing.get("completion"))
    cache_read_per_m = _per_million(pricing.get("input_cache_read"))
    cache_write_per_m = _per_million(pricing.get("input_cache_write"))

    is_free = bool(raw.get("isFree")) or (
        not is_dynamic
        and prompt_per_m == 0
        and completion_per_m == 0
    )

    top_provider = raw.get("top_provider") or {}
    context_length = raw.get("context_length") or top_provider.get("context_length") or 0
    max_completion = top_provider.get("max_completion_tokens") or 0

    arch = raw.get("architecture") or {}
    input_modalities = arch.get("input_modalities") or ["text"]
    output_modalities = arch.get("output_modalities") or ["text"]

    has_reasoning, thinking_levels, thinking_summary = _extract_thinking(raw)
    params = raw.get("supported_parameters") or []
    supports_tools = "tools" in params
    supports_vision = "image" in input_modalities
    is_auto_routing = bool(raw.get("autoRouting"))

    return {
        "id": model_id,
        "name": name,
        "provider": provider,
        "description": description,
        "is_free": is_free,
        "is_dynamic": is_dynamic,
        "is_auto_routing": is_auto_routing,
        "prompt_per_m": prompt_per_m,
        "completion_per_m": completion_per_m,
        "cache_read_per_m": cache_read_per_m,
        "cache_write_per_m": cache_write_per_m,
        "prompt_display": _format_price(prompt_per_m, is_dynamic),
        "completion_display": _format_price(completion_per_m, is_dynamic),
        "cache_read_display": _format_price(cache_read_per_m),
        "context_length": int(context_length) if context_length else 0,
        "context_display": _format_context(int(context_length) if context_length else 0),
        "max_completion": int(max_completion) if max_completion else 0,
        "max_completion_display": _format_context(int(max_completion) if max_completion else 0),
        "has_reasoning": has_reasoning,
        "thinking_levels": thinking_levels,
        "thinking_summary": thinking_summary,
        "input_modalities": input_modalities,
        "output_modalities": output_modalities,
        "supports_tools": supports_tools,
        "supports_vision": supports_vision,
        "supported_parameters": params,
        "inference_providers": raw.get("inference_provider_ids") or [],
        "may_train": bool(raw.get("mayTrainOnYourPrompts")),
        "created": raw.get("created") or 0,
    }


def fetch_kilo_models(force_refresh: bool = False) -> dict[str, Any]:
    now = time.time()
    if (
        not force_refresh
        and _cache["models"]
        and (now - _cache["fetched_at"]) < CACHE_TTL_SECONDS
    ):
        return {
            "models": _cache["models"],
            "fetched_at": _cache["fetched_at"],
            "error": None,
            "cached": True,
        }

    try:
        with httpx.Client(timeout=15.0) as client:
            resp = client.get(KILO_MODELS_URL, headers={"Accept": "application/json"})
            resp.raise_for_status()
            payload = resp.json()
        raw_items = payload.get("data", []) if isinstance(payload, dict) else []
        models = [normalize_model(item) for item in raw_items if isinstance(item, dict)]
        _cache["models"] = models
        _cache["fetched_at"] = now
        _cache["error"] = None
        return {
            "models": models,
            "fetched_at": now,
            "error": None,
            "cached": False,
        }
    except Exception as exc:
        if _cache["models"]:
            return {
                "models": _cache["models"],
                "fetched_at": _cache["fetched_at"],
                "error": f"Live refresh failed ({exc}); showing cached data.",
                "cached": True,
            }
        return {
            "models": [],
            "fetched_at": 0.0,
            "error": f"Could not reach Kilo Gateway API: {exc}",
            "cached": False,
        }
