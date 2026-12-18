"""Catalog fetching, normalization, and stale-safe caching.

The Kilo gateway returns OpenRouter-shaped model records. This module turns
those records into a stable, UI-friendly schema and caches the result on disk
so the dashboard stays useful during upstream outages and restarts.
"""

from __future__ import annotations

import copy
import json
import logging
import os
import re
import socket
import tempfile
import threading
import time
from datetime import datetime, timezone
from pathlib import Path
from typing import Any, Callable
from urllib.error import HTTPError, URLError
from urllib.request import Request, urlopen

logger = logging.getLogger("catalog")

EFFORT_ORDER = ("none", "minimal", "low", "medium", "high", "xhigh", "max")
_EFFORT_INDEX = {name: position for position, name in enumerate(EFFORT_ORDER)}
_TOGGLE_ALIASES = {"instant", "thinking"}
_PRICE_TOKEN_FIELDS = ("prompt", "completion", "input_cache_read", "input_cache_write", "internal_reasoning", "image")
_PRICE_UNIT_FIELDS = ("request", "web_search")
_DATE_PATTERN = re.compile(r"^\d{4}-\d{2}-\d{2}")

PROVIDER_NAMES = {
    "aion-labs": "Aion Labs",
    "amazon": "Amazon",
    "anthropic": "Anthropic",
    "baidu": "Baidu",
    "bytedance": "ByteDance",
    "bytedance-seed": "ByteDance Seed",
    "callstack": "Callstack",
    "cognitivecomputations": "Cognitive Computations",
    "cohere": "Cohere",
    "deepseek": "DeepSeek",
    "elorian": "Elorian",
    "fireworks": "Fireworks",
    "google": "Google",
    "gryphe": "Gryphe",
    "humansand": "HumanSand",
    "ibm-granite": "IBM Granite",
    "inclusionai": "InclusionAI",
    "inference-net": "Inference.net",
    "interfaze": "Interfaze",
    "juice": "Juice",
    "kilo-auto": "Kilo Auto",
    "kt": "KT",
    "liquid": "Liquid AI",
    "meituan": "Meituan",
    "meta": "Meta",
    "meta-llama": "Meta",
    "microsoft": "Microsoft",
    "minimax": "MiniMax",
    "mistralai": "Mistral AI",
    "mixedbread": "Mixedbread",
    "moonshotai": "Moonshot AI",
    "morph": "Morph",
    "motif-technologies": "Motif Technologies",
    "nousresearch": "Nous Research",
    "nvidia": "NVIDIA",
    "openai": "OpenAI",
    "openrouter": "OpenRouter",
    "paperinstruments": "Paper Instruments",
    "particle": "Particle",
    "particle-ai": "Particle AI",
    "perceptron": "Perceptron",
    "perplexity": "Perplexity",
    "prism-ml": "Prism ML",
    "quiverai": "QuiverAI",
    "radixark": "RadixArk",
    "recursive": "Recursive",
    "reflection": "Reflection",
    "rekaai": "Reka AI",
    "relace": "Relace",
    "ricursiveai": "Ricursive AI",
    "sakana": "Sakana AI",
    "sao10k": "Sao10K",
    "scaledown": "ScaleDown",
    "stealth": "Stealth",
    "stepfun": "StepFun",
    "subquadratic": "Subquadratic",
    "tencent": "Tencent",
    "thedrummer": "TheDrummer",
    "thinkingmachines": "Thinking Machines",
    "tngtech": "TNG Technology",
    "typesafe": "TypeSafe",
    "upstage": "Upstage",
    "writer": "Writer",
    "x-ai": "xAI",
    "xai": "xAI",
    "xiaomi": "Xiaomi",
    "z-ai": "Z.ai",
}


class CatalogError(Exception):
    """Base error for catalog operations."""


class CatalogFetchError(CatalogError):
    """The upstream gateway could not be read or returned invalid data."""


class CatalogUnavailable(CatalogError):
    """No live or cached catalog is available to serve."""


# ---------------------------------------------------------------------------
# Small parsing helpers
# ---------------------------------------------------------------------------


def _as_dict(value: Any) -> dict[str, Any]:
    return value if isinstance(value, dict) else {}


def _as_list(value: Any) -> list[Any]:
    return value if isinstance(value, list) else []


def _clean_text(value: Any) -> str:
    if value is None:
        return ""
    return " ".join(str(value).split())


def _to_float(value: Any) -> float | None:
    if value is None or value == "":
        return None
    try:
        number = float(value)
    except (TypeError, ValueError):
        return None
    if number != number or number in (float("inf"), float("-inf")):
        return None
    return number


def _to_nonneg_int(value: Any, default: int = 0) -> int:
    number = _to_float(value)
    if number is None or number < 0:
        return default
    return int(number)


def _to_int(value: Any) -> int | None:
    number = _to_float(value)
    return None if number is None else int(number)


def _iso_from_timestamp(timestamp: float | None) -> str | None:
    if timestamp is None or timestamp <= 0:
        return None
    try:
        return datetime.fromtimestamp(timestamp, tz=timezone.utc).isoformat().replace("+00:00", "Z")
    except (OverflowError, OSError, ValueError):
        return None


def _iso_now() -> str:
    return datetime.now(timezone.utc).isoformat(timespec="milliseconds").replace("+00:00", "Z")


def _parse_iso(value: Any) -> float | None:
    if not isinstance(value, str) or not value:
        return None
    try:
        return datetime.fromisoformat(value.replace("Z", "+00:00")).timestamp()
    except ValueError:
        return None


def _date_only(value: Any) -> str | None:
    """Normalize a date-ish upstream value to YYYY-MM-DD, or None."""
    if value is None:
        return None
    match = _DATE_PATTERN.match(str(value).strip())
    return match.group(0) if match else None


def _unique_strings(values: Any) -> list[str]:
    result: list[str] = []
    seen: set[str] = set()
    for value in _as_list(values):
        text = _clean_text(value)
        if text and text not in seen:
            seen.add(text)
            result.append(text)
    return result


# ---------------------------------------------------------------------------
# Normalization
# ---------------------------------------------------------------------------


def _normalize_pricing(raw_pricing: Any, source_is_free: bool) -> tuple[dict[str, Any], str, str]:
    """Return (pricing, pricing_mode, pricing_basis).

    Token prices are converted from USD per token to USD per 1M tokens.
    Request and web-search prices stay as USD per unit. Negative sentinel
    prices (``-1``) mean the gateway routes pricing dynamically.
    """
    pricing_raw = _as_dict(raw_pricing)
    values = {key: _to_float(pricing_raw.get(key)) for key in pricing_raw}
    variable = any(value is not None and value < 0 for value in values.values())

    def per_million(key: str) -> float | None:
        value = values.get(key)
        if value is None or value < 0:
            return None
        return round(value * 1_000_000, 9)

    def per_unit(key: str) -> float | None:
        value = values.get(key)
        if value is None or value < 0:
            return None
        return round(value, 9)

    pricing: dict[str, Any] = {
        "prompt": per_million("prompt"),
        "completion": per_million("completion"),
        "cache_read": per_million("input_cache_read"),
        "cache_write": per_million("input_cache_write"),
        "internal_reasoning": per_million("internal_reasoning"),
        "image": per_million("image"),
        "request": per_unit("request"),
        "web_search": per_unit("web_search"),
        "discount": _to_float(pricing_raw.get("discount")),
    }

    if variable:
        # Never present "-1" as a price. The UI explains routing instead.
        for key in ("prompt", "completion", "cache_read", "cache_write", "internal_reasoning", "image"):
            pricing[key] = None
        return pricing, "variable", "variable"

    costs = [
        pricing["prompt"],
        pricing["completion"],
        pricing["cache_read"],
        pricing["cache_write"],
        pricing["internal_reasoning"],
        pricing["image"],
        pricing["request"],
        pricing["web_search"],
    ]
    all_zero = all(value is None or value == 0 for value in costs)

    if source_is_free or all_zero:
        return pricing, "free", "free"

    token_priced = any((pricing[key] or 0) > 0 for key in ("prompt", "completion"))
    if not token_priced and (pricing["request"] or 0) > 0:
        return pricing, "paid", "request"
    return pricing, "paid", "tokens"


def _normalize_thinking(raw: dict[str, Any], supports_reasoning_param: bool) -> dict[str, Any]:
    """Extract reasoning effort levels and toggle-style variants."""
    opencode = _as_dict(raw.get("opencode"))
    options = _as_list(opencode.get("reasoning_options"))
    variants = _as_dict(opencode.get("variants"))

    levels: set[str] = set()
    toggles: set[str] = set()

    for option in options:
        if not isinstance(option, dict):
            continue
        option_type = _clean_text(option.get("type")).lower()
        if option_type == "effort":
            for value in _as_list(option.get("values")):
                level = _clean_text(value).lower()
                if level in _EFFORT_INDEX:
                    levels.add(level)
                elif level in _TOGGLE_ALIASES:
                    toggles.add(level)
        elif option_type == "toggle":
            for variant_name in variants.keys():
                name = str(variant_name).strip().lower()
                if name and name not in _EFFORT_INDEX:
                    toggles.add(name)

    # Variants are also authoritative when reasoning_options is absent.
    for variant_name in variants.keys():
        name = str(variant_name).strip().lower()
        if name in _EFFORT_INDEX:
            levels.add(name)
        elif name in _TOGGLE_ALIASES:
            toggles.add(name)

    thinking_levels = sorted(levels, key=lambda item: _EFFORT_INDEX[item])
    toggle_order = ("instant", "thinking")
    thinking_toggles = sorted(
        toggles,
        key=lambda item: (toggle_order.index(item) if item in toggle_order else len(toggle_order), item),
    )
    reasoning = bool(supports_reasoning_param or thinking_levels or thinking_toggles or options or variants)
    return {
        "reasoning": reasoning,
        "thinking_levels": thinking_levels,
        "thinking_toggles": thinking_toggles,
    }


def _normalize_modalities(architecture: dict[str, Any]) -> tuple[list[str], list[str]]:
    def clean(values: Any) -> list[str]:
        result: list[str] = []
        for value in _as_list(values):
            text = _clean_text(value).lower()
            if text and text not in result:
                result.append(text)
        return result

    inputs = clean(architecture.get("input_modalities"))
    outputs = clean(architecture.get("output_modalities"))
    modality = _clean_text(architecture.get("modality"))

    # Some records only carry the compact "text+image->text" field.
    if (not inputs or not outputs) and "->" in modality:
        left, right = modality.split("->", 1)
        if not inputs:
            inputs = clean(left.replace("+", " ").split())
        if not outputs:
            outputs = clean(right.replace("+", " ").split())
    return inputs, outputs


def _provider_slug(identifier: str) -> str:
    base = identifier.lstrip("~")
    if "/" not in base:
        return "other"
    return base.split("/", 1)[0].strip().lower() or "other"


def _provider_name(slug: str) -> str:
    if slug in PROVIDER_NAMES:
        return PROVIDER_NAMES[slug]
    return " ".join(part.capitalize() for part in re.split(r"[-_]+", slug) if part) or "Other"


def _short_name(name: str) -> str:
    """Turn "DeepSeek: DeepSeek V4.1" into "DeepSeek V4.1"."""
    if ": " in name:
        _prefix, rest = name.split(": ", 1)
        rest = rest.strip()
        if rest:
            return rest
    return name


def _normalize_signals(raw: dict[str, Any]) -> dict[str, Any]:
    signals: dict[str, Any] = {}
    terminal = _as_dict(raw.get("terminalBench"))
    score = _to_float(terminal.get("overallScore"))
    if score is not None:
        signals["terminal_bench_score"] = round(score, 6)
    attempt_cost = _to_float(terminal.get("avgAttemptCostUsd"))
    if attempt_cost is not None:
        signals["terminal_bench_avg_cost_usd"] = round(attempt_cost, 6)
    enkrypt = _as_dict(raw.get("enkrypt"))
    risk = _to_float(enkrypt.get("risk_score"))
    if risk is not None:
        signals["enkrypt_risk_score"] = round(risk, 4)
    return signals


def normalize_model(raw: Any, index: int) -> dict[str, Any] | None:
    """Normalize one upstream model record into the catalog schema."""
    if not isinstance(raw, dict):
        return None

    identifier = _clean_text(raw.get("id"))
    if not identifier:
        return None

    name = _clean_text(raw.get("name")) or identifier
    slug = _provider_slug(identifier)
    provider_name = _provider_name(slug)

    architecture = _as_dict(raw.get("architecture"))
    top_provider = _as_dict(raw.get("top_provider"))
    input_modalities, output_modalities = _normalize_modalities(architecture)

    supported_parameters = _unique_strings(raw.get("supported_parameters"))
    parameter_set = set(supported_parameters)
    source_is_free = raw.get("isFree") is True

    pricing, pricing_mode, pricing_basis = _normalize_pricing(raw.get("pricing"), source_is_free)
    thinking = _normalize_thinking(raw, "reasoning" in parameter_set or "include_reasoning" in parameter_set)

    context_length = _to_nonneg_int(raw.get("context_length")) or _to_nonneg_int(top_provider.get("context_length"))
    max_output_tokens = _to_nonneg_int(top_provider.get("max_completion_tokens"))
    tokenizer = _clean_text(architecture.get("tokenizer"))
    modality = _clean_text(architecture.get("modality"))

    # Provider IDs are normally lowercase slugs; normalize before deduplicating.
    providers = _unique_strings([provider.lower() for provider in _unique_strings(raw.get("inference_provider_ids"))])

    created_ts = _to_nonneg_int(raw.get("created"))
    if created_ts > 10**12:  # tolerate millisecond timestamps if upstream changes format
        created_ts = created_ts // 1000
    created = _iso_from_timestamp(created_ts)

    retirement_date = _date_only(raw.get("retires_on")) or _date_only(raw.get("expiration_date"))
    alias_target = _clean_text(raw.get("alias_target")) or None
    auto_routing = _as_dict(raw.get("autoRouting"))
    auto_routing_models = _unique_strings(auto_routing.get("models"))

    features = {
        "reasoning": thinking["reasoning"],
        "tools": "tools" in parameter_set,
        "structured_outputs": bool(parameter_set & {"structured_outputs", "response_format", "strict_tool_schemas"}),
        "web_search": "web_search_options" in parameter_set or bool((pricing.get("web_search") or 0) > 0),
        "prompt_caching": pricing.get("cache_read") is not None or pricing.get("cache_write") is not None,
        "parallel_tools": "parallel_tool_calls" in parameter_set,
        "vision": "image" in input_modalities,
    }

    return {
        "id": identifier,
        "name": name,
        "short_name": _short_name(name),
        "description": _clean_text(raw.get("description")),
        "provider_slug": slug,
        "provider_name": provider_name,
        "created": created,
        "created_ts": created_ts,
        "context_length": context_length,
        "max_output_tokens": max_output_tokens,
        "modality": modality,
        "input_modalities": input_modalities,
        "output_modalities": output_modalities,
        "tokenizer": tokenizer,
        "pricing": pricing,
        "pricing_mode": pricing_mode,
        "pricing_basis": pricing_basis,
        "is_free": pricing_mode == "free",
        "is_free_flagged": source_is_free,
        "capabilities": features,
        "reasoning": thinking["reasoning"],
        "thinking_levels": thinking["thinking_levels"],
        "thinking_toggles": thinking["thinking_toggles"],
        "supported_parameters": supported_parameters,
        "inference_providers": providers,
        "provider_count": len(providers),
        "is_moderated": top_provider.get("is_moderated") is True,
        "may_train_on_prompts": raw.get("mayTrainOnYourPrompts") is True,
        "retirement_date": retirement_date,
        "expiration_date": _date_only(raw.get("expiration_date")),
        "retires_on": _date_only(raw.get("retires_on")),
        "alias_target": alias_target,
        "is_alias": alias_target is not None,
        "auto_routing_models": auto_routing_models,
        "is_router": bool(auto_routing_models),
        "canonical_slug": _clean_text(raw.get("canonical_slug")) or None,
        "per_request_limits": copy.deepcopy(raw.get("per_request_limits")) if isinstance(raw.get("per_request_limits"), (dict, list)) else None,
        "signals": _normalize_signals(raw),
        "default_parameters": copy.deepcopy(raw.get("default_parameters")) if isinstance(raw.get("default_parameters"), dict) else None,
        "index": index,
    }


def normalize_catalog(payload: Any) -> list[dict[str, Any]]:
    """Normalize an upstream ``{data: [...]}`` payload into model records."""
    if isinstance(payload, dict):
        raw_models = payload.get("data")
    elif isinstance(payload, list):
        raw_models = payload
    else:
        raw_models = None
    if not isinstance(raw_models, list):
        raise CatalogFetchError("Gateway returned an unexpected catalog shape.")

    models: list[dict[str, Any]] = []
    for raw in raw_models:
        normalized = normalize_model(raw, len(models))
        if normalized is not None:
            models.append(normalized)
    if not models:
        raise CatalogFetchError("Gateway returned an empty catalog.")
    return models


# ---------------------------------------------------------------------------
# Service with snapshot cache and stale fallback
# ---------------------------------------------------------------------------


Fetcher = Callable[[], Any]


class CatalogService:
    """Fetches the catalog, normalizes it, and keeps a stale-safe snapshot.

    Freshness is based on ``fetched_at`` so it survives process restarts. If a
    refresh fails but a snapshot exists, the stale snapshot is served together
    with a warning rather than replacing good data with an error screen.
    """

    def __init__(
        self,
        gateway_url: str,
        snapshot_path: str | os.PathLike[str],
        ttl_seconds: int = 300,
        retry_cooldown_seconds: int = 20,
        timeout_seconds: int = 20,
        max_response_bytes: int = 16 * 1024 * 1024,
        fetcher: Fetcher | None = None,
    ) -> None:
        self.gateway_url = gateway_url
        self.snapshot_path = Path(snapshot_path)
        self.ttl_seconds = max(0, int(ttl_seconds))
        self.retry_cooldown_seconds = max(0, int(retry_cooldown_seconds))
        self.timeout_seconds = max(1, int(timeout_seconds))
        self.max_response_bytes = max(1024, int(max_response_bytes))
        self._fetcher = fetcher
        self._lock = threading.RLock()
        self._cached: dict[str, Any] | None = None
        self._last_failure: dict[str, Any] | None = None

    # -- public API ---------------------------------------------------------

    def get_catalog(self, force_refresh: bool = False) -> dict[str, Any]:
        with self._lock:
            now = time.time()
            cached = self._cached
            loaded_from_disk = False
            if cached is None:
                cached = self._load_snapshot()
                if cached is not None:
                    self._cached = cached
                    loaded_from_disk = True

            if cached is not None and not force_refresh:
                if self._can_serve_fresh(cached, now):
                    return self._fresh_copy(cached, source="snapshot" if loaded_from_disk else cached.get("source", "snapshot"))
                if self._failure_is_cooling_down(cached, now):
                    return self._stale_copy(cached, self._last_failure["message"])

            try:
                raw_payload = self._retrieve_raw()
                models = normalize_catalog(raw_payload)
            except CatalogFetchError as exc:
                if cached is not None:
                    self._last_failure = {"at": now, "message": str(exc), "fetched_at": cached.get("fetched_at")}
                    logger.warning("Serving stale catalog snapshot: %s", exc)
                    return self._stale_copy(cached, str(exc))
                raise CatalogUnavailable(str(exc)) from exc

            payload = {
                "ok": True,
                "count": len(models),
                "models": models,
                "fetched_at": _iso_now(),
                "generated_at": _iso_now(),
                "source": "gateway",
                "stale": False,
                "warning": None,
                "gateway": self.gateway_url,
            }
            self._cached = payload
            self._last_failure = None
            self._save_snapshot(payload)
            logger.info("Refreshed catalog from gateway: %s models", len(models))
            return copy.deepcopy(payload)

    def peek_cached(self) -> dict[str, Any] | None:
        """Return the cached payload without contacting the gateway."""
        with self._lock:
            if self._cached is None:
                self._cached = self._load_snapshot()
            return copy.deepcopy(self._cached) if self._cached is not None else None

    # -- cache state helpers -------------------------------------------------

    @staticmethod
    def _payload_timestamp(payload: dict[str, Any]) -> float | None:
        return _parse_iso(payload.get("fetched_at"))

    def _can_serve_fresh(self, cached: dict[str, Any], now: float) -> bool:
        timestamp = self._payload_timestamp(cached)
        if timestamp is None:
            return False
        age = now - timestamp
        # A snapshot dated slightly in the future (clock skew) is treated as fresh;
        # one dated far in the future is not trusted.
        return -300 <= age < self.ttl_seconds

    def _failure_is_cooling_down(self, cached: dict[str, Any], now: float) -> bool:
        failure = self._last_failure
        if not failure:
            return False
        if failure.get("fetched_at") != cached.get("fetched_at"):
            return False
        return (now - float(failure.get("at", 0))) < self.retry_cooldown_seconds

    @staticmethod
    def _fresh_copy(cached: dict[str, Any], source: str) -> dict[str, Any]:
        payload = copy.deepcopy(cached)
        payload.update({"source": source, "stale": False, "warning": None, "gateway": payload.get("gateway")})
        return payload

    def _stale_copy(self, cached: dict[str, Any], reason: str) -> dict[str, Any]:
        payload = copy.deepcopy(cached)
        payload.update(
            {
                "source": "snapshot",
                "stale": True,
                "warning": f"Live refresh failed: {reason} Showing the last saved catalog.",
                "generated_at": _iso_now(),
            }
        )
        return payload

    # -- snapshot storage ----------------------------------------------------

    def _load_snapshot(self) -> dict[str, Any] | None:
        try:
            raw = self.snapshot_path.read_text(encoding="utf-8")
            payload = json.loads(raw)
        except (OSError, ValueError):
            return None
        if not isinstance(payload, dict) or not isinstance(payload.get("models"), list) or not payload.get("models"):
            return None
        if not isinstance(payload.get("fetched_at"), str):
            return None
        payload.setdefault("gateway", self.gateway_url)
        payload.setdefault("generated_at", payload["fetched_at"])
        payload["stale"] = False
        payload["warning"] = None
        return payload

    def _save_snapshot(self, payload: dict[str, Any]) -> None:
        temp_path: str | None = None
        try:
            self.snapshot_path.parent.mkdir(parents=True, exist_ok=True)
            descriptor, temp_path = tempfile.mkstemp(
                prefix=".kilo-models-", suffix=".tmp", dir=str(self.snapshot_path.parent)
            )
            with os.fdopen(descriptor, "w", encoding="utf-8") as handle:
                json.dump(payload, handle, ensure_ascii=False, separators=(",", ":"))
                handle.flush()
                os.fsync(handle.fileno())
            os.replace(temp_path, self.snapshot_path)
            temp_path = None
        except OSError as exc:
            logger.warning("Could not write catalog snapshot: %s", exc)
        finally:
            if temp_path is not None:
                try:
                    os.unlink(temp_path)
                except OSError:
                    pass

    # -- upstream retrieval --------------------------------------------------

    def _retrieve_raw(self) -> Any:
        if self._fetcher is not None:
            try:
                return self._fetcher()
            except CatalogFetchError:
                raise
            except Exception as exc:  # noqa: BLE001 - convert third-party failures
                raise CatalogFetchError("Gateway is unreachable.") from exc
        return self._fetch_remote()

    def _fetch_remote(self) -> Any:
        request = Request(
            self.gateway_url,
            headers={
                "Accept": "application/json",
                "User-Agent": "Kilo-Atlas/1.0 (+https://ai-gateway.kilo.ai)",
            },
            method="GET",
        )
        try:
            with urlopen(request, timeout=self.timeout_seconds) as response:  # noqa: S310 - configured HTTPS endpoint
                body = response.read(self.max_response_bytes + 1)
        except HTTPError as exc:
            raise CatalogFetchError(f"Gateway returned HTTP {exc.code}.") from exc
        except (TimeoutError, socket.timeout) as exc:
            raise CatalogFetchError("Gateway request timed out.") from exc
        except URLError as exc:
            if isinstance(getattr(exc, "reason", None), (TimeoutError, socket.timeout)):
                raise CatalogFetchError("Gateway request timed out.") from exc
            raise CatalogFetchError("Gateway is unreachable.") from exc
        except OSError as exc:
            raise CatalogFetchError("Gateway is unreachable.") from exc

        if len(body) > self.max_response_bytes:
            raise CatalogFetchError("Gateway response was larger than expected.")
        try:
            return json.loads(body.decode("utf-8"))
        except (UnicodeDecodeError, ValueError) as exc:
            raise CatalogFetchError("Gateway returned an invalid response.") from exc


# ---------------------------------------------------------------------------
# Django-aware singleton accessor
# ---------------------------------------------------------------------------

_service_lock = threading.Lock()
_service: CatalogService | None = None
_service_key: tuple[Any, ...] | None = None


def get_catalog_service() -> CatalogService:
    """Return the process-wide service configured from Django settings."""
    global _service, _service_key
    from django.conf import settings

    key = (
        settings.KILO_GATEWAY_URL,
        str(settings.KILO_SNAPSHOT_PATH),
        int(settings.KILO_CACHE_TTL_SECONDS),
        int(settings.KILO_RETRY_COOLDOWN_SECONDS),
        int(settings.KILO_FETCH_TIMEOUT_SECONDS),
        int(settings.KILO_MAX_RESPONSE_BYTES),
    )
    with _service_lock:
        if _service is None or _service_key != key:
            _service = CatalogService(
                gateway_url=key[0],
                snapshot_path=key[1],
                ttl_seconds=key[2],
                retry_cooldown_seconds=key[3],
                timeout_seconds=key[4],
                max_response_bytes=key[5],
            )
            _service_key = key
        return _service


def reset_catalog_service() -> None:
    """Reset the process-wide service (useful in tests and after config changes)."""
    global _service, _service_key
    with _service_lock:
        _service = None
        _service_key = None
