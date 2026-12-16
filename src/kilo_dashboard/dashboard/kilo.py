"""Kilo Gateway model fetching and normalization.

Upstream pricing is per token. This module converts token pricing
to per-1M-token pricing (``value * 1_000_000``) for display, CSV,
and API consumers.
"""

import json
import time
import urllib.request
from pathlib import Path

from django.conf import settings

_cache = {"ts": 0.0, "data": None, "error": None}
FIXTURE = Path(__file__).resolve().parent / "fixtures" / "models.json"


def _fixture():
    try:
        return json.loads(FIXTURE.read_text(encoding="utf-8"))
    except Exception:
        return []


def fetch_models(force=False):
    now = time.time()
    ttl = getattr(settings, "KILO_CACHE_SECONDS", 300)
    if not force and _cache["data"] is not None and now - _cache["ts"] < ttl:
        return _cache["data"], _cache.get("error")
    try:
        req = urllib.request.Request(
            settings.KILO_API_URL, headers={"User-Agent": "kilo-dashboard/1.0"}
        )
        with urllib.request.urlopen(req, timeout=15) as resp:
            payload = json.loads(resp.read().decode("utf-8"))
        data = payload.get("data", payload) if isinstance(payload, dict) else payload
        _cache.update(ts=now, data=data, error=None)
        return data, None
    except Exception as exc:
        data = _cache["data"] or _fixture()
        err = f"{type(exc).__name__}: {exc}"
        _cache.update(ts=now, data=data, error=err)
        return data, err


def normalize(raw):
    out = []
    for m in raw:
        mid = m.get("id", "")
        provider = mid.split("/")[0] if "/" in mid else "other"
        pricing = m.get("pricing") or {}
        top = m.get("top_provider") or {}
        params = m.get("supported_parameters") or []
        variants = ((m.get("opencode") or {}).get("variants") or {})
        thinking = []
        for v in variants.values():
            if isinstance(v, dict):
                r = v.get("reasoning") or {}
                if r.get("effort"):
                    thinking.append(r["effort"])
        if not thinking and ("reasoning" in params or "reasoning_effort" in params):
            thinking = ["supported"]
        models_out = []
        for k in ("prompt", "completion", "input_cache_read", "input_cache_write", "request", "image", "web_search"):
            v = pricing.get(k)
            if v not in (None, "", "-1"):
                try:
                    models_out.append((k, float(v)))
                except (TypeError, ValueError):
                    pass
        price_by_key = dict(models_out)
        # Upstream values are USD per token; dashboard reports USD per 1M tokens.
        prompt_price = round(price_by_key["prompt"] * 1_000_000, 6) if "prompt" in price_by_key else None
        completion_price = (
            round(price_by_key["completion"] * 1_000_000, 6)
            if "completion" in price_by_key
            else None
        )
        out.append(
            {
                "id": mid,
                "name": m.get("name") or mid,
                "provider": provider,
                "description": (m.get("description") or "")[:400],
                # No separate max-input field upstream: context_length is the input ceiling.
                "max_input_tokens": m.get("context_length") or top.get("context_length") or 0,
                "max_completion_tokens": top.get("max_completion_tokens") or 0,
                "prompt_price": prompt_price,
                "completion_price": completion_price,
                "prompt_price_per_1m": prompt_price,
                "completion_price_per_1m": completion_price,
                "pricing": pricing,
                "is_free": bool(m.get("isFree")),
                "modalities": "/".join(((m.get("architecture") or {}).get("input_modalities") or [])),
                "params": params,
                "thinking": thinking,
                "supports_tools": "tools" in params,
                "supports_reasoning": bool(thinking),
                "moderated": top.get("is_moderated"),
                "raw": m,
            }
        )
    return out


def get_models(force=False):
    raw, err = fetch_models(force=force)
    return normalize(raw), err
