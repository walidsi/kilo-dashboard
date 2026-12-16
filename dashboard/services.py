import time
from typing import Any

import requests

API_URL = "https://ai-gateway.kilo.ai/api/v1/models"
CACHE_TTL = 300

_cache: dict[str, Any] = {"at": 0.0, "models": [], "error": None}


def _per_million(value: Any) -> float | None:
    """Convert a per-token price string to USD per 1M tokens."""
    try:
        v = float(value)
    except (TypeError, ValueError):
        return None
    if v < 0:
        return None
    return round(v * 1_000_000, 6)


def _thinking(raw: dict) -> dict:
    params = raw.get("supported_parameters") or []
    opencode = raw.get("opencode") or {}
    variants = list((opencode.get("variants") or {}).keys())
    options = opencode.get("reasoning_options") or []
    levels: list[str] = []
    toggle = False
    for opt in options:
        if opt.get("type") == "effort":
            levels = list(opt.get("values") or [])
        elif opt.get("type") == "toggle":
            toggle = True
    if not levels and not toggle:
        levels = [v for v in variants if v not in ("instant", "thinking")]
        toggle = "thinking" in variants
    supported = bool(levels or toggle or "reasoning" in params or "reasoning_effort" in params)
    if levels:
        kind = "effort"
    elif toggle:
        kind = "toggle"
    elif supported:
        kind = "fixed"
    else:
        kind = "none"
    return {"supported": supported, "kind": kind, "levels": levels}


def normalize(raw: dict) -> dict:
    pricing = raw.get("pricing") or {}
    arch = raw.get("architecture") or {}
    top = raw.get("top_provider") or {}
    params = raw.get("supported_parameters") or []
    model_id = raw.get("id", "")
    prompt = _per_million(pricing.get("prompt"))
    completion = _per_million(pricing.get("completion"))
    is_auto = str(pricing.get("prompt")) == "-1" or model_id.startswith("kilo-auto/")
    free = bool(raw.get("isFree")) or (prompt == 0 and completion == 0)
    bench = raw.get("terminalBench") or {}
    return {
        "id": model_id,
        "name": raw.get("name") or model_id,
        "provider": model_id.split("/")[0] if "/" in model_id else "",
        "description": raw.get("description") or "",
        "context": raw.get("context_length") or top.get("context_length"),
        "max_output": top.get("max_completion_tokens"),
        "input_modalities": arch.get("input_modalities") or [],
        "output_modalities": arch.get("output_modalities") or [],
        "price_input": prompt,
        "price_output": completion,
        "price_cache_read": _per_million(pricing.get("input_cache_read")),
        "price_cache_write": _per_million(pricing.get("input_cache_write")),
        "is_free": free,
        "is_auto": is_auto,
        "thinking": _thinking(raw),
        "tools": "tools" in params,
        "structured": "structured_outputs" in params or "response_format" in params,
        "train_on_prompts": bool(raw.get("mayTrainOnYourPrompts")),
        "expires": raw.get("expiration_date") or raw.get("retires_on"),
        "created": raw.get("created") or None,
        "bench_score": bench.get("overallScore"),
        "bench_cost": bench.get("avgAttemptCostUsd"),
        "parameters": params,
    }


def get_models(force: bool = False) -> tuple[list[dict], str | None, float]:
    """Return (models, error, fetched_at). Serves stale data if refresh fails."""
    now = time.time()
    if not force and _cache["models"] and now - _cache["at"] < CACHE_TTL:
        return _cache["models"], None, _cache["at"]
    try:
        resp = requests.get(API_URL, timeout=20)
        resp.raise_for_status()
        models = [normalize(m) for m in resp.json().get("data", [])]
        _cache.update(at=now, models=models, error=None)
        return models, None, now
    except (requests.RequestException, ValueError) as exc:
        _cache["error"] = f"{type(exc).__name__}: {exc}"
        return _cache["models"], _cache["error"], _cache["at"]
