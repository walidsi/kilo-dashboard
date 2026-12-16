"""Fetching and normalising the Kilo AI gateway model catalogue."""

from __future__ import annotations

import datetime as dt
from decimal import Decimal, InvalidOperation

import requests
from django.conf import settings
from django.utils import timezone

from .models import ModelEntry

EFFORT_ORDER = [
    "minimal",
    "low",
    "medium",
    "high",
    "xhigh",
    "max",
    "thinking",
    "instant",
    "none",
]

PROVIDER_NAMES = {
    "anthropic": "Anthropic",
    "openai": "OpenAI",
    "google": "Google",
    "x-ai": "xAI",
    "meta-llama": "Meta",
    "meta": "Meta",
    "mistralai": "Mistral",
    "mistral": "Mistral",
    "deepseek": "DeepSeek",
    "qwen": "Qwen",
    "z-ai": "Z.AI",
    "moonshotai": "Moonshot",
    "minimax": "MiniMax",
    "nvidia": "NVIDIA",
    "amazon": "Amazon",
    "cohere": "Cohere",
    "perplexity": "Perplexity",
    "bytedance-seed": "ByteDance",
    "stepfun": "StepFun",
    "nousresearch": "Nous Research",
    "rekaai": "Reka",
    "inclusionai": "Inclusion AI",
    "meituan": "Meituan",
    "xiaomi": "Xiaomi",
    "baidu": "Baidu",
    "microsoft": "Microsoft",
    "ai21": "AI21",
    "aion-labs": "Aion Labs",
    "subquadratic": "Subquadratic",
    "reflection": "Reflection",
    "recursive": "Recursive",
    "quiverai": "QuiverAI",
    "particle": "Particle",
    "paperinstruments": "Paper Instruments",
    "interfaze": "Interfaze",
    "humansand": "HumanSand",
    "callstack": "Callstack",
    "stealth": "Stealth",
    "perceptron": "Perceptron",
    "inception": "Inception",
    "kilo-auto": "Kilo Auto",
    "openrouter": "OpenRouter",
    "arcee-ai": "Arcee AI",
    "ibm-granite": "IBM",
    "liquid": "Liquid AI",
    "groq": "Groq",
    "together": "Together",
    "fireworks": "Fireworks",
}


class GatewayError(RuntimeError):
    """Raised when the upstream catalogue cannot be fetched or parsed."""


def provider_slug(model_id: str) -> str:
    prefix = model_id.split("/", 1)[0] if "/" in model_id else "other"
    return prefix.lstrip("~").lower()


def provider_label(slug: str) -> str:
    return PROVIDER_NAMES.get(slug, slug.replace("-", " ").title())


def _usd(value) -> Decimal | None:
    """Parse a USD amount published as a string, treating -1 as unknown."""
    if value in (None, "", "-1", -1):
        return None
    try:
        amount = Decimal(str(value))
    except (InvalidOperation, ValueError):
        return None
    if amount < 0:
        return None
    return amount.quantize(Decimal("0.000001"))


def _per_million(value) -> Decimal | None:
    """Token prices are published per token; normalise them to per 1M tokens."""
    if value in (None, "", "-1", -1):
        return None
    try:
        amount = Decimal(str(value))
    except (InvalidOperation, ValueError):
        return None
    if amount < 0:
        return None
    return (amount * Decimal(1_000_000)).quantize(Decimal("0.000001"))


def _thinking(variants: dict) -> tuple[list[str], bool]:
    """Return the ordered reasoning efforts a model exposes."""
    levels: set[str] = set()
    reasoned = False
    for variant in variants.values():
        reasoning = (variant or {}).get("reasoning") or {}
        if reasoning.get("enabled"):
            reasoned = True
        effort = reasoning.get("effort")
        if effort and effort != "none":
            levels.add(str(effort).lower())
    ordered = sorted(levels, key=lambda e: (EFFORT_ORDER.index(e) if e in EFFORT_ORDER else 99, e))
    return ordered, reasoned


def normalise(payload: dict) -> dict:
    model_id = str(payload.get("id", "")).strip()
    slug = provider_slug(model_id)
    architecture = payload.get("architecture") or {}
    top_provider = payload.get("top_provider") or {}
    pricing = payload.get("pricing") or {}
    opencode = payload.get("opencode") or {}
    variants = opencode.get("variants") or {}
    reasoning_options = opencode.get("reasoning_options") or []

    levels, reasoned = _thinking(variants)
    supported = payload.get("supported_parameters") or []
    if not levels and (reasoned or "reasoning" in supported or reasoning_options):
        levels = ["reasoning"]

    created = payload.get("created") or None
    created_dt = None
    if isinstance(created, (int, float)) and created > 0:
        created_dt = dt.datetime.fromtimestamp(created, tz=dt.UTC)

    benchmarks = {}
    if payload.get("terminalBench"):
        benchmarks["terminalBench"] = payload["terminalBench"]
    if payload.get("enkrypt"):
        benchmarks["enkrypt"] = payload["enkrypt"]

    return {
        "model_id": model_id,
        "name": payload.get("name") or model_id,
        "provider": slug,
        "description": payload.get("description") or "",
        "created": created_dt,
        "context_length": payload.get("context_length") or top_provider.get("context_length"),
        "max_completion_tokens": top_provider.get("max_completion_tokens"),
        "prompt_price": _per_million(pricing.get("prompt")),
        "completion_price": _per_million(pricing.get("completion")),
        "cache_read_price": _per_million(pricing.get("input_cache_read")),
        "cache_write_price": _per_million(pricing.get("input_cache_write")),
        "request_price": _usd(pricing.get("request")),
        "web_search_price": _usd(pricing.get("web_search")),
        "is_free": bool(payload.get("isFree"))
        or (pricing.get("prompt") in ("0", 0) and pricing.get("completion") in ("0", 0)),
        "is_moderated": bool(top_provider.get("is_moderated")),
        "may_train_on_prompts": bool(payload.get("mayTrainOnYourPrompts")),
        "input_modalities": architecture.get("input_modalities") or [],
        "output_modalities": architecture.get("output_modalities") or [],
        "tokenizer": architecture.get("tokenizer") or "",
        "supported_parameters": supported,
        "thinking_levels": levels,
        "thinking_options": reasoning_options,
        "variants": variants,
        "supports_reasoning": bool(reasoned or levels),
        "benchmarks": benchmarks,
        "raw": payload,
    }


def fetch_catalogue(url: str | None = None, timeout: int | None = None) -> list[dict]:
    url = url or settings.KILO_MODELS_URL
    timeout = timeout or settings.KILO_FETCH_TIMEOUT
    try:
        response = requests.get(url, timeout=timeout, headers={"Accept": "application/json"})
        response.raise_for_status()
        payload = response.json()
    except (requests.RequestException, ValueError) as exc:
        raise GatewayError(f"Could not reach {url}: {exc}") from exc

    data = payload.get("data") if isinstance(payload, dict) else payload
    if not isinstance(data, list):
        raise GatewayError("Unexpected response: expected a list under 'data'.")
    return data


def sync_catalogue(url: str | None = None) -> dict:
    """Fetch the gateway catalogue and upsert it into the local database."""
    entries = fetch_catalogue(url)
    seen: set[str] = set()
    now = timezone.now()

    for payload in entries:
        if not isinstance(payload, dict) or not payload.get("id"):
            continue
        fields = normalise(payload)
        fields["synced_at"] = now
        seen.add(fields["model_id"])
        ModelEntry.objects.update_or_create(model_id=fields["model_id"], defaults=fields)

    removed, _ = ModelEntry.objects.exclude(model_id__in=seen).delete()
    return {
        "fetched": len(entries),
        "stored": len(seen),
        "removed": removed,
        "synced_at": now,
    }
