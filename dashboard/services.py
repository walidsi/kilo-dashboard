"""Server-side fetch + defensive normalisation of the Kilo gateway models API.

The upstream shape is provider-controlled and may evolve, so every field is
extracted through tolerant fallbacks (multiple aliases, nested containers,
``"200k"``-style strings, per-token vs per-1M pricing). Unknown extra fields
are never dropped: the untouched payload stays on each model's ``raw`` entry
and is rendered in the UI's inspector.
"""
from __future__ import annotations

import json
import re
import threading
import time
import urllib.error
import urllib.request
from datetime import datetime, timezone
from typing import Any

from django.conf import settings

from .sample_data import SAMPLE_MODELS

_lock = threading.Lock()
_cache: dict[str, Any] = {"expires": 0.0, "payload": None}

_BRAND_BY_PREFIX = [
    ("gpt-", "OpenAI"), ("o1", "OpenAI"), ("o3", "OpenAI"), ("o4", "OpenAI"),
    ("chatgpt", "OpenAI"), ("claude", "Anthropic"), ("gemini", "Google"),
    ("gemma", "Google"), ("llama", "Meta"), ("mistral", "Mistral"),
    ("mixtral", "Mistral"), ("codestral", "Mistral"), ("deepseek", "DeepSeek"),
    ("grok", "xAI"), ("qwen", "Qwen"), ("command", "Cohere"),
    ("phi-", "Microsoft"), ("dall-e", "OpenAI"), ("whisper", "OpenAI"),
]
_PROVIDER_PRETTY = {
    "openai": "OpenAI", "anthropic": "Anthropic", "google": "Google",
    "gemini": "Google", "meta": "Meta", "mistralai": "Mistral",
    "mistral": "Mistral", "x-ai": "xAI", "xai": "xAI", "deepseek": "DeepSeek",
    "qwen": "Qwen", "alibaba": "Qwen", "cohere": "Cohere",
    "openrouter": "OpenRouter", "kilo": "Kilo", "microsoft": "Microsoft",
    # Prefixes seen on the live Kilo gateway (2026-12):
    "z-ai": "Z.AI", "moonshotai": "Moonshot", "meta-llama": "Meta Llama",
    "inclusionai": "InclusionAI", "tencent": "Tencent", "amazon": "Amazon",
    "nvidia": "NVIDIA", "minimax": "MiniMax", "upstage": "Upstage",
    "prime-intellect": "Prime Intellect", "thinkingmachines": "Thinking Machines",
    "kilo-auto": "Kilo", "xiaomi": "Xiaomi", "stepfun": "StepFun",
    "reflection": "Reflection", "scaledown": "ScaleDown", "fireworks": "Fireworks",
}


def _now_iso() -> str:
    return datetime.now(timezone.utc).isoformat()


def _as_float(value: Any) -> float | None:
    if value is None or isinstance(value, bool):
        return None
    if isinstance(value, (int, float)):
        return float(value)
    if isinstance(value, str):
        cleaned = re.sub(r"[^0-9.\-eE]", "", value.strip())
        try:
            return float(cleaned) if cleaned not in ("", "-", ".") else None
        except ValueError:
            return None
    return None


def _as_int(value: Any) -> int | None:
    if isinstance(value, str) and re.search(r"[kKmM]\b", value):
        num = _as_float(value)
        if num is None:
            return None
        mult = 1_000_000 if value.strip().lower().endswith("m") else 1_000
        return int(num * mult)
    f = _as_float(value)
    return int(f) if f is not None else None


def _first(raw: dict, *keys: str) -> Any:
    for key in keys:
        if key in raw and raw[key] not in (None, ""):
            return raw[key]
    return None


def _nested_first(raw: dict, paths: list[tuple[str, ...]], flat_keys: tuple[str, ...]) -> Any:
    for path in paths:
        cur: Any = raw
        for part in path:
            if not isinstance(cur, dict) or part not in cur:
                cur = None
                break
            cur = cur[part]
        if cur not in (None, ""):
            return cur
    return _first(raw, *flat_keys)


def _slugify(text: str) -> str:
    return re.sub(r"[^a-z0-9]+", "-", text.strip().lower()).strip("-")


def _pretty_provider(slug: str) -> str:
    slug = slug.strip().lstrip("~")  # gateway alias ids look like "~google/gemini-…-latest"
    if not slug:
        return "Unknown"
    return _PROVIDER_PRETTY.get(slug.lower(), slug.replace("-", " ").title())


def _infer_provider(model_id: str, raw: dict) -> str:
    provider = _first(raw, "provider", "vendor", "author", "owned_by", "owner")
    if isinstance(provider, dict):
        provider = provider.get("name") or provider.get("id") or provider.get("slug")
    if isinstance(provider, str) and provider.strip():
        return _pretty_provider(provider.strip()) if "/" not in provider else _pretty_provider(provider.split("/")[0])
    tail = model_id.split(":")[-1]
    if "/" in tail:
        return _pretty_provider(tail.split("/")[0])
    head = tail.lower()
    for prefix, brand in _BRAND_BY_PREFIX:
        if head.startswith(prefix):
            return brand
    return "Other"


def _scale_price(value: float, key_text: str) -> float:
    """Normalise a price to USD per 1M tokens using explicit/unit heuristics."""
    lowered = key_text.lower()
    if "per1m" in lowered or "1m" in lowered or "million" in lowered:
        return value
    if "pertoken" in lowered or "per_token" in lowered or lowered.endswith("token"):
        return value * 1_000_000
    if 0 < value < 0.001:  # e.g. 0.000003 USD/token
        return value * 1_000_000
    return value


def _extract_pricing(raw: dict) -> dict[str, Any]:
    containers: list[tuple[str, Any]] = []
    for key in ("pricing", "prices", "cost", "price", "pricing_options", "rates"):
        if key in raw:
            containers.append((key, raw[key]))

    display: list[dict[str, Any]] = []
    typed: dict[str, float | None] = {
        "inputPer1M": None, "outputPer1M": None, "cachedInputPer1M": None,
        "requestPer1k": None,
    }
    # The live gateway uses prompt/completion "-1" as a sentinel for
    # variable / auto-routed pricing (kilo-auto/*, openrouter/auto).
    variable_pricing = any(
        isinstance(c, dict)
        and ((_as_float(c.get("prompt")) or 0) < 0 or (_as_float(c.get("completion")) or 0) < 0)
        for _, c in containers
    )

    def walk(label: str, value: Any, depth: int = 0) -> None:
        if depth > 4:
            return
        if isinstance(value, dict):
            for k, v in value.items():
                walk(f"{label}.{k}" if label else str(k), v, depth + 1)
            return
        num = _as_float(value)
        if num is None or num < 0:  # skip the -1 "variable" sentinel
            return
        text = label.replace("_", " ").replace(".", " › ")
        display.append({"label": text, "value": num})
        flat = re.sub(r"[^a-z0-9]", "", label.lower())
        scaled = _scale_price(num, flat)
        if typed["cachedInputPer1M"] is None and "cache" in flat and ("input" in flat or "prompt" in flat) and "write" not in flat:
            typed["cachedInputPer1M"] = round(scaled, 6)
        elif typed["inputPer1M"] is None and any(t in flat for t in ("input", "prompt")) and "output" not in flat and "completion" not in flat:
            typed["inputPer1M"] = round(scaled, 6)
        elif typed["outputPer1M"] is None and any(t in flat for t in ("output", "completion")):
            typed["outputPer1M"] = round(scaled, 6)
        elif typed["requestPer1k"] is None and "request" in flat:
            typed["requestPer1k"] = round(num, 6)

    for label, container in containers:
        walk(label, container)
    if not containers:  # flat pricing keys on the model itself
        flat = {k: v for k, v in raw.items() if "pric" in k.lower() or "cost" in k.lower()}
        if flat:
            walk("pricing", flat)

    # Respect an explicit gateway flag: some models (e.g. Lyria) charge
    # per-request while token pricing is 0, and upstream marks those not-free.
    explicit_free = None
    for key in ("isFree", "is_free", "free"):
        if key in raw:
            explicit_free = bool(raw[key])
            break
    all_zero = not variable_pricing and bool(display) and all(d["value"] == 0 for d in display)
    typed["isFree"] = explicit_free if explicit_free is not None else (all_zero or (
        typed["inputPer1M"] == 0 and typed["outputPer1M"] == 0
        and typed["inputPer1M"] is not None
    ))
    return {**typed, "variable": variable_pricing, "display": display}


def _extract_thinking(raw: dict) -> dict[str, Any]:
    candidates = [
        _first(raw, "thinking", "reasoning", "reasoning_capability", "thinking_capability"),
        _nested_first(raw, [("capabilities", "thinking"), ("capabilities", "reasoning")], ()),
        _first(raw, "supports_reasoning", "supports_thinking", "reasoning_supported"),
        # Live Kilo shape: opencode.reasoning_options =
        #   [{"type": "effort", "values": ["low", "medium", "high"]}]  or
        #   [{"type": "toggle", "values": []}]  (on/off only)
        _nested_first(raw, [("opencode", "reasoning_options")], ()),
    ]
    params = raw.get("supported_parameters")
    if isinstance(params, list) and any(
        p in params for p in ("reasoning", "reasoning_effort", "include_reasoning")
    ):
        candidates.append(True)
    levels: list[str] = []
    supported = False

    def collect_levels(value: Any) -> None:
        if isinstance(value, list):
            for item in value:
                if isinstance(item, str):
                    levels.append(item)
                elif isinstance(item, dict):
                    if isinstance(item.get("values"), list):  # reasoning_options entry
                        collect_levels(item["values"])
                        continue
                    name = item.get("name") or item.get("level") or item.get("effort") or item.get("id")
                    if name:
                        levels.append(str(name))
                elif isinstance(item, (int, float)):
                    levels.append(str(int(item)))
        elif isinstance(value, dict):
            for key in ("levels", "efforts", "supported_efforts", "supported_levels", "options", "values"):
                if key in value:
                    collect_levels(value[key])
                    return

    for cand in candidates:
        if cand is None:
            continue
        if isinstance(cand, bool):
            supported = supported or cand
        elif isinstance(cand, (list, tuple)):
            supported = True
            collect_levels(list(cand))
        elif isinstance(cand, dict):
            if cand.get("supported") or cand.get("enabled"):
                supported = True
            collect_levels(cand)
            if "budget_tokens" in cand or "max_tokens" in cand:
                supported = True
        elif isinstance(cand, str):
            supported = True
            if cand.lower() not in ("true", "false", "yes", "no"):
                levels.append(cand)
            else:
                supported = supported or cand.lower() in ("true", "yes")

    for key in ("thinking_levels", "reasoning_efforts", "supported_reasoning_efforts", "efforts"):
        if key in raw:
            supported = True
            collect_levels(raw[key])

    # Fall back to opencode variant names (e.g. {"low": {...}, "high": {...}}).
    if not levels:
        variants = _nested_first(raw, [("opencode", "variants")], ())
        if isinstance(variants, dict):
            levels = list(variants.keys())

    # de-dupe, preserve order; drop "none" (thinking-off is not a thinking level)
    seen: set[str] = set()
    unique = [
        lv for lv in levels
        if lv.lower() != "none" and not (lv in seen or seen.add(lv))
    ]
    if unique:
        supported = True
    return {"supported": supported, "levels": unique}


def _extract_modalities(raw: dict) -> dict[str, list[str]]:
    def clean(value: Any) -> list[str]:
        if isinstance(value, list):
            return [str(v).lower() for v in value if v]
        if isinstance(value, str):
            return [value.lower()]
        return []

    inp = clean(_nested_first(raw, [("modalities", "input"), ("architecture", "input_modalities")],
                              ("input_modalities", "input modality")))
    out = clean(_nested_first(raw, [("modalities", "output"), ("architecture", "output_modalities")],
                              ("output_modalities",)))
    if not inp and isinstance(raw.get("modalities"), list):
        inp = clean(raw["modalities"])
    return {"input": inp or ["text"], "output": out or ["text"]}


def _capabilities(raw: dict, modalities: dict, thinking: dict) -> dict[str, bool]:
    caps_raw = raw.get("capabilities") if isinstance(raw.get("capabilities"), dict) else {}

    def flag(*names: str) -> bool:
        for source in (caps_raw, raw):
            for name in names:
                if name in source:
                    v = source[name]
                    if isinstance(v, dict):
                        return bool(v.get("supported", True))
                    return bool(v)
        return False

    blob = json.dumps(raw).lower()
    vision = (
        flag("vision", "image_input", "supports_vision", "image", "multimodal")
        or any(m in modalities["input"] for m in ("image", "vision", "video"))
        or '"vision": true' in blob or "image-input" in blob
    )
    tools = flag("tools", "tool_calling", "supports_tools", "function_calling",
                 "supports_tool_calling", "tool_use")
    # Live Kilo shape: capabilities are advertised via supported_parameters[].
    streaming = False
    structured = False
    params = raw.get("supported_parameters") if isinstance(raw.get("supported_parameters"), list) else []
    if "tools" in params or "tool_choice" in params:
        tools = True
    if "structured_outputs" in params or "response_format" in params:
        structured = True
    if "streaming" in params:
        streaming = True
    audio = flag("audio", "audio_input", "supports_audio") or "audio" in modalities["input"]
    streaming = flag("streaming", "supports_streaming") or streaming
    structured = flag("structured_outputs", "json_mode", "supports_json_mode", "response_format") or structured
    return {
        "reasoning": bool(thinking["supported"]),
        "vision": bool(vision),
        "tools": bool(tools),
        "streaming": bool(streaming),
        "structuredOutputs": bool(structured),
        "audio": bool(audio),
    }


def normalize_model(raw: Any) -> dict[str, Any] | None:
    if not isinstance(raw, dict):
        return None
    model_id = str(_first(raw, "id", "model", "model_id", "modelId", "slug", "name") or "").strip()
    if not model_id:
        return None

    name = _first(raw, "display_name", "displayName", "model_name", "title")
    if not isinstance(name, str) or not name.strip():
        name = raw.get("name") if isinstance(raw.get("name"), str) and raw["name"].strip() else model_id
    # If the gateway only gave an id, or name==id style, prefer the short tail.
    if str(name).strip() == model_id and "/" in model_id:
        name = model_id.split("/")[-1].split(":")[-1]

    provider = _infer_provider(model_id, raw)
    pricing = _extract_pricing(raw)
    thinking = _extract_thinking(raw)
    modalities = _extract_modalities(raw)
    caps = _capabilities(raw, modalities, thinking)

    context = _as_int(_nested_first(
        raw,
        [("top_provider", "context_length"), ("limits", "context_length"),
         ("limits", "context_window"), ("context", "length")],
        ("context_length", "context_window", "max_context_length", "context_length_tokens",
         "max_model_len", "contextWindow", "maxContextLength"),
    ))
    max_output = _as_int(_nested_first(
        raw,
        [("top_provider", "max_completion_tokens"), ("limits", "max_output_tokens"),
         ("limits", "output"), ("limits", "max_completion_tokens")],
        ("max_output_tokens", "max_completion_tokens", "maxOutputTokens", "output_limit"),
    ))

    tags_raw = _first(raw, "tags", "categories", "labels")
    tags = [str(t) for t in tags_raw] if isinstance(tags_raw, list) else []
    aliases_raw = _first(raw, "aliases", "alternative_ids", "also_known_as")
    aliases = [str(a) for a in aliases_raw] if isinstance(aliases_raw, list) else []

    created_raw = _first(raw, "created", "created_at", "released_at", "release_date")
    created: str | None = None
    if isinstance(created_raw, (int, float)) and created_raw > 10_000_000:
        created = datetime.fromtimestamp(created_raw, tz=timezone.utc).date().isoformat()
    elif isinstance(created_raw, str) and created_raw:
        created = created_raw[:10]

    description = _first(raw, "description", "summary", "about")

    may_train = raw.get("mayTrainOnYourPrompts", raw.get("may_train_on_prompts"))
    arch = raw.get("architecture") if isinstance(raw.get("architecture"), dict) else {}
    auto_routing = raw.get("autoRouting") if isinstance(raw.get("autoRouting"), dict) else {}
    inference_providers = raw.get("inference_provider_ids")
    expires_on = _first(raw, "retires_on", "expiration_date", "expires_on", "retirement_date")
    return {
        "id": model_id,
        "name": str(name).strip(),
        "provider": provider,
        "providerSlug": _slugify(provider),
        "description": str(description).strip() if description else "",
        "pricing": pricing,
        "contextLength": context,
        "maxOutputTokens": max_output,
        "thinking": thinking,
        "modalities": modalities,
        "capabilities": caps,
        "isFree": bool(pricing["isFree"]),
        "tags": tags,
        "aliases": aliases,
        "created": created,
        "mayTrainOnYourPrompts": may_train if isinstance(may_train, bool) else None,
        "tokenizer": str(arch.get("tokenizer") or ""),
        "expiresOn": str(expires_on)[:10] if expires_on else None,
        "aliasTarget": str(raw.get("alias_target") or ""),
        "autoRoutingModels": [str(x) for x in auto_routing.get("models") or []],
        "inferenceProviders": [str(x) for x in inference_providers] if isinstance(inference_providers, list) else [],
        "canonicalSlug": str(raw.get("canonical_slug") or ""),
        "object": str(raw.get("object") or "model"),
        "ownedBy": str(_first(raw, "owned_by", "owner") or ""),
        "raw": raw,
    }


def extract_model_list(payload: Any) -> list[Any]:
    if isinstance(payload, list):
        return payload
    if isinstance(payload, dict):
        for key in ("data", "models", "items", "results"):
            if isinstance(payload.get(key), list):
                return payload[key]
    return []


def _fetch_upstream() -> list[Any]:
    url = settings.KILO_MODELS_URL
    headers = {"Accept": "application/json", "User-Agent": "kilo-models-dashboard/1.0"}
    if getattr(settings, "KILO_API_KEY", ""):
        headers["Authorization"] = f"Bearer {settings.KILO_API_KEY}"
    request = urllib.request.Request(url, headers=headers, method="GET")
    with urllib.request.urlopen(request, timeout=settings.KILO_MODELS_TIMEOUT_SECONDS) as resp:  # noqa: S310 - configured URL
        body = resp.read().decode("utf-8", errors="replace")
    parsed = json.loads(body)
    models = extract_model_list(parsed)
    if not models:
        raise ValueError("Upstream returned no models list (unexpected payload shape)")
    return models


def get_models(force_refresh: bool = False) -> dict[str, Any]:
    """Return ``{models, meta}``; live -> fresh cache -> stale cache -> sample."""
    ttl = int(getattr(settings, "KILO_MODELS_TTL_SECONDS", 300))
    with _lock:
        cached = _cache.get("payload")
        fresh = cached is not None and time.monotonic() < float(_cache["expires"])

    if cached is not None and fresh and not force_refresh:
        return cached

    try:
        raw_models = _fetch_upstream()
        models = [m for m in (normalize_model(r) for r in raw_models) if m]
        if not models:
            raise ValueError("Upstream models could not be normalised (empty after parsing)")
        payload = {
            "models": models,
            "meta": {
                "source": "live", "fetchedAt": _now_iso(), "error": None,
                "upstreamUrl": settings.KILO_MODELS_URL, "count": len(models),
                "cacheTtlSeconds": ttl,
            },
        }
    except Exception as exc:  # network, HTTP, JSON, shape — all degrade gracefully
        message = f"{type(exc).__name__}: {exc}"
        if cached is not None:
            payload = json.loads(json.dumps(cached))  # copy
            payload["meta"] = {**payload["meta"], "source": "cache-stale", "error": message}
            return payload
        models = [m for m in (normalize_model(r) for r in SAMPLE_MODELS) if m]
        return {
            "models": models,
            "meta": {
                "source": "sample", "fetchedAt": _now_iso(), "error": message,
                "upstreamUrl": settings.KILO_MODELS_URL, "count": len(models),
                "cacheTtlSeconds": ttl,
            },
        }

    with _lock:
        _cache["payload"] = payload
        _cache["expires"] = time.monotonic() + ttl
    return payload


def clear_cache() -> None:
    with _lock:
        _cache["payload"] = None
        _cache["expires"] = 0.0
