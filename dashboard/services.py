"""Load, cache and normalize the Kilo AI Gateway model catalog.

The gateway response is fetched with the standard library and cached to disk so
the dashboard stays fast (and still works) when the upstream endpoint is slow
or temporarily unavailable.
"""

from __future__ import annotations

import json
import re
import threading
import urllib.request
from datetime import datetime, timezone
from pathlib import Path

from django.conf import settings

SOURCE_URL = getattr(
    settings, "KILO_MODELS_URL", "https://ai-gateway.kilo.ai/api/v1/models"
)
CACHE_DIR: Path = getattr(settings, "KILO_CACHE_DIR", Path(".cache"))
CACHE_TTL: int = getattr(settings, "KILO_CACHE_TTL", 3600)

PROVIDER_LABELS = {
    "kilo-auto": "Kilo Auto",
    "openai": "OpenAI",
    "google": "Google",
    "anthropic": "Anthropic",
    "qwen": "Qwen",
    "deepseek": "DeepSeek",
    "x-ai": "xAI",
    "meta": "Meta",
    "meta-llama": "Meta Llama",
    "mistralai": "Mistral AI",
    "z-ai": "Z.ai",
    "nvidia": "NVIDIA",
    "moonshotai": "Moonshot AI",
    "tencent": "Tencent",
    "inclusionai": "Inclusion AI",
    "amazon": "Amazon",
    "baidu": "Baidu",
    "stepfun": "StepFun",
    "xiaomi": "Xiaomi",
    "perplexity": "Perplexity",
    "thinkingmachines": "Thinking Machines",
    "reflection": "Reflection",
    "cohere": "Cohere",
    "ai21": "AI21",
    "allenai": "Allen AI",
    "microsoft": "Microsoft",
}

EFFORT_ORDER = ["none", "minimal", "low", "medium", "high", "xhigh", "max"]

MODALITY_LABELS = {
    "text": "TXT",
    "image": "IMG",
    "file": "FILE",
    "pdf": "PDF",
    "video": "VID",
    "audio": "AUD",
}

_LINK_RE = re.compile(r"\[([^\]]+)\]\([^)]+\)")
_MD_RE = re.compile(r"[*_`#]+")

_lock = threading.Lock()
_memory_cache: dict | None = None


class GatewayUnavailable(RuntimeError):
    """Raised when the gateway cannot be reached and no cache is available."""


def _cache_file() -> Path:
    return CACHE_DIR / "gateway-models.json"


def _read_disk_cache() -> dict | None:
    path = _cache_file()
    if not path.exists():
        return None
    try:
        payload = json.loads(path.read_text(encoding="utf-8"))
        if isinstance(payload, dict) and isinstance(payload.get("models"), list):
            return payload
    except (OSError, ValueError):
        return None
    return None


def _write_disk_cache(payload: dict) -> None:
    try:
        CACHE_DIR.mkdir(parents=True, exist_ok=True)
        _cache_file().write_text(
            json.dumps(payload, ensure_ascii=False), encoding="utf-8"
        )
    except OSError:
        pass  # A read-only filesystem just means no persistent cache.


def _download() -> list[dict]:
    request = urllib.request.Request(
        SOURCE_URL,
        headers={
            "Accept": "application/json",
            "User-Agent": "kilo-model-atlas/1.0 (+local-dashboard)",
        },
    )
    with urllib.request.urlopen(request, timeout=30) as response:
        raw = response.read().decode("utf-8")

    data = json.loads(raw)
    models = data.get("data") if isinstance(data, dict) else data
    if not isinstance(models, list):
        raise ValueError("Unexpected gateway response: missing model list")
    return models


def get_snapshot(force: bool = False) -> tuple[list[dict], str, bool]:
    """Return ``(raw_models, fetched_at_iso, is_stale)``.

    Uses an in-memory cache first, then the on-disk snapshot, then the network.
    A failed refresh falls back to stale data instead of breaking the page.
    """
    global _memory_cache

    with _lock:
        now = datetime.now(timezone.utc)
        snapshot = _memory_cache
        if snapshot is None:
            snapshot = _read_disk_cache()

        if snapshot and not force:
            try:
                age = (now - datetime.fromisoformat(snapshot["fetched_at"])).total_seconds()
            except (KeyError, ValueError, TypeError):
                age = CACHE_TTL + 1
            if age < CACHE_TTL:
                return snapshot["models"], snapshot["fetched_at"], False

        try:
            models = _download()
        except Exception:
            if snapshot:
                return snapshot["models"], snapshot["fetched_at"], True
            raise

        fetched_at = now.isoformat()
        snapshot = {"fetched_at": fetched_at, "models": models}
        _memory_cache = snapshot
        _write_disk_cache(snapshot)
        return models, fetched_at, False


def _to_float(value) -> float | None:
    try:
        number = float(value)
    except (TypeError, ValueError):
        return None
    return number if number >= 0 and number == number else None  # skip -1 / NaN


def format_price_per_million(ppm: float | None, dynamic: bool = False) -> str:
    if dynamic:
        return "Dynamic"
    if ppm is None:
        return "—"
    if ppm == 0:
        return "$0"
    if ppm < 1:
        return f"${ppm:.3f}".rstrip("0").rstrip(".")
    if ppm < 10:
        return f"${ppm:.2f}".rstrip("0").rstrip(".")
    return f"${ppm:,.0f}"


def human_count(value) -> str:
    if not isinstance(value, (int, float)):
        return "—"
    if value >= 1_000_000:
        number = value / 1_000_000
        return f"{number:g}M"
    if value >= 1_000:
        number = value / 1_000
        return f"{number:g}K"
    return f"{value:,}"


def _plain_description(text: str) -> str:
    if not text:
        return ""
    cleaned = _LINK_RE.sub(r"\1", text)
    cleaned = _MD_RE.sub("", cleaned)
    return " ".join(cleaned.split())


def _efforts(raw: dict) -> list[str]:
    opencode = raw.get("opencode") or {}
    found: set[str] = set()
    for option in opencode.get("reasoning_options") or []:
        if isinstance(option, dict) and option.get("type") == "effort":
            found.update(v for v in option.get("values") or [] if isinstance(v, str))
    for variant in (opencode.get("variants") or {}).values():
        if isinstance(variant, dict):
            effort = (variant.get("reasoning") or {}).get("effort")
            if isinstance(effort, str):
                found.add(effort)
    return sorted(found, key=lambda item: (EFFORT_ORDER.index(item) if item in EFFORT_ORDER else 99, item))


def _pricing(raw: dict) -> dict:
    source = raw.get("pricing") or {}
    result: dict = {"raw": source, "dynamic": False, "fields": {}}
    for key, value in source.items():
        ppm_value = _to_float(value)
        dynamic = str(value).strip() == "-1"
        if dynamic:
            result["dynamic"] = True
        result["fields"][key] = {
            "raw": value,
            "ppm": ppm_value * 1_000_000 if ppm_value is not None else None,
            "display": format_price_per_million(
                ppm_value * 1_000_000 if ppm_value is not None else None, dynamic
            ),
        }
    return result


def normalize_model(raw: dict) -> dict:
    """Convert one gateway record into a flat, template-friendly dictionary."""
    model_id = raw.get("id", "")
    provider_id = model_id.split("/", 1)[0] if "/" in model_id else "other"
    architecture = raw.get("architecture") or {}
    top_provider = raw.get("top_provider") or {}
    pricing = _pricing(raw)
    efforts = _efforts(raw)
    params = raw.get("supported_parameters") or []
    inputs = architecture.get("input_modalities") or []
    outputs = architecture.get("output_modalities") or []
    description = _plain_description(raw.get("description", ""))
    prompt_price = pricing["fields"].get("prompt", {})
    completion_price = pricing["fields"].get("completion", {})

    terminal = raw.get("terminalBench") or {}
    safety = raw.get("enkrypt") or {}
    moderation = raw.get("autoRouting") or {}

    return {
        "id": model_id,
        "name": raw.get("name") or model_id,
        "provider": provider_id,
        "provider_label": PROVIDER_LABELS.get(provider_id, provider_id.replace("-", " ").title()),
        "description": description,
        "description_short": description[:200] + ("…" if len(description) > 200 else ""),
        "context_length": raw.get("context_length") or top_provider.get("context_length") or 0,
        "context_display": human_count(raw.get("context_length") or top_provider.get("context_length") or 0),
        "max_completion": raw.get("max_completion_tokens") or top_provider.get("max_completion_tokens") or 0,
        "max_completion_display": human_count(
            raw.get("max_completion_tokens") or top_provider.get("max_completion_tokens") or 0
        ),
        "pricing": pricing,
        "prompt_display": prompt_price.get("display", "—"),
        "completion_display": completion_price.get("display", "—"),
        "prompt_ppm": prompt_price.get("ppm"),
        "completion_ppm": completion_price.get("ppm"),
        "efforts": efforts,
        "efforts_display": " · ".join(efforts) if efforts else "—",
        "reasoning": bool(efforts) or "reasoning" in params,
        "reasoning_options": [
            option.get("type")
            for option in (raw.get("opencode") or {}).get("reasoning_options") or []
            if isinstance(option, dict) and option.get("type")
        ],
        "inputs": inputs,
        "input_labels": [MODALITY_LABELS.get(mode, mode[:3].upper()) for mode in inputs],
        "input_badges": [
            {"key": mode, "label": MODALITY_LABELS.get(mode, mode[:3].upper())}
            for mode in inputs
        ],
        "outputs": outputs,
        "tokenizer": architecture.get("tokenizer") or "—",
        "parameters": params,
        "parameter_count": len(params),
        "is_free": bool(raw.get("isFree")),
        "trains_on_prompts": bool(raw.get("mayTrainOnYourPrompts")),
        "moderated": bool(top_provider.get("is_moderated")),
        "has_tools": "tools" in params,
        "alias_target": raw.get("alias_target"),
        "retires_on": raw.get("retires_on"),
        "preferred_index": raw.get("preferredIndex", 999),
        "terminal_score": terminal.get("overallScore"),
        "terminal_cost": terminal.get("avgAttemptCostUsd"),
        "safety": {
            key: safety.get(key)
            for key in (
                "source",
                "risk_score",
                "safety_score",
                "freshness",
                "bias_score",
                "toxicity_score",
            )
        }
        if safety
        else None,
        "auto_routing": moderation.get("models") or [],
    }


def _build_stats(models: list[dict]) -> dict:
    prices = [m["prompt_ppm"] for m in models if m["prompt_ppm"] is not None]
    context_values = [m["context_length"] for m in models if m["context_length"]]
    return {
        "total": len(models),
        "free": sum(1 for m in models if m["is_free"]),
        "providers": len({m["provider"] for m in models}),
        "reasoning": sum(1 for m in models if m["reasoning"]),
        "multimodal": sum(1 for m in models if "image" in m["inputs"]),
        "tools": sum(1 for m in models if m["has_tools"]),
        "max_context": human_count(max(context_values)) if context_values else "—",
        "avg_price": format_price_per_million(sum(prices) / len(prices)) if prices else "—",
    }


def build_catalog(force: bool = False) -> dict:
    raw_models, fetched_at, stale = get_snapshot(force=force)
    models = [normalize_model(raw) for raw in raw_models]
    models.sort(key=lambda m: (m["preferred_index"], m["name"].lower()))

    provider_counts: dict[str, int] = {}
    for model in models:
        provider_counts[model["provider"]] = provider_counts.get(model["provider"], 0) + 1
    providers = [
        {
            "id": provider_id,
            "label": next(
                (m["provider_label"] for m in models if m["provider"] == provider_id),
                provider_id,
            ),
            "count": count,
        }
        for provider_id, count in sorted(
            provider_counts.items(), key=lambda item: (-item[1], item[0])
        )
    ]

    modalities = sorted({mode for m in models for mode in m["inputs"]})
    efforts = sorted(
        {effort for m in models for effort in m["efforts"]},
        key=lambda item: (EFFORT_ORDER.index(item) if item in EFFORT_ORDER else 99, item),
    )

    return {
        "models": models,
        "providers": providers,
        "modalities": modalities,
        "efforts": efforts,
        "stats": _build_stats(models),
        "fetched_at": fetched_at,
        "updated_display": fetched_at.replace("T", " ")[:19] + " UTC",
        "stale": stale,
        "source_url": SOURCE_URL,
    }
