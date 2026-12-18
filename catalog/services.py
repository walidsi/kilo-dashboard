"""Gateway client, catalog normalization and the shared on-disk snapshot cache."""

from __future__ import annotations

import http.client
import json
import logging
import os
import statistics
import tempfile
import threading
import time
import urllib.error
import urllib.request
from collections.abc import Iterable
from datetime import datetime, timezone
from decimal import Decimal, InvalidOperation
from pathlib import Path
from typing import Any

from django.conf import settings


logger = logging.getLogger("catalog")

SCHEMA_VERSION = 1
CACHE_FILENAME = "kilo-models.json"
NEW_MODEL_WINDOW_DAYS = 45
PER_MILLION = Decimal("1000000")

EFFORT_ORDER = ("none", "minimal", "low", "medium", "high", "xhigh", "max")
MODE_ORDER = ("instant", "thinking")
LEVEL_ORDER = MODE_ORDER + EFFORT_ORDER
LEVEL_RANK = {level: index for index, level in enumerate(LEVEL_ORDER)}
EFFORT_SET = frozenset(EFFORT_ORDER)

PRICE_FIELDS = {
    "input": "prompt",
    "output": "completion",
    "cache_read": "input_cache_read",
    "cache_write": "input_cache_write",
    "reasoning": "internal_reasoning",
    "image": "image",
    "web_search": "web_search",
    "request": "request",
}
# Gateway token prices are USD per token. Auxiliary prices such as web search,
# image and request are published as absolute USD per use and are not scaled.
TOKEN_PRICED_FIELDS = frozenset({"prompt", "completion", "input_cache_read", "input_cache_write", "internal_reasoning"})

PROVIDER_NAMES = {
    "aion-labs": "AionLabs",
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
    "inclusionai": "inclusionAI",
    "inference-net": "Inference.net",
    "interfaze": "Interfaze",
    "juice": "MagicPath",
    "kilo-auto": "Kilo Auto",
    "kt": "KT",
    "liquid": "Liquid AI",
    "meituan": "Meituan",
    "meta": "Meta",
    "meta-llama": "Meta Llama",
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
    "qwen": "Qwen",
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
    "tngtech": "TNG Tech",
    "typesafe": "TypeSafe",
    "upstage": "Upstage",
    "writer": "Writer",
    "x-ai": "xAI",
    "xiaomi": "Xiaomi",
    "z-ai": "Z.ai",
}

_REFRESH_LOCK = threading.Lock()


class CatalogError(Exception):
    """Raised when the gateway cannot provide a usable catalog."""


def utc_now() -> datetime:
    return datetime.now(timezone.utc)


def iso_utc(moment: datetime | None = None) -> str:
    value = moment or utc_now()
    return value.astimezone(timezone.utc).isoformat().replace("+00:00", "Z")


def parse_iso(value: Any) -> datetime | None:
    if not isinstance(value, str) or not value:
        return None
    try:
        parsed = datetime.fromisoformat(value.replace("Z", "+00:00"))
    except ValueError:
        return None
    if parsed.tzinfo is None:
        parsed = parsed.replace(tzinfo=timezone.utc)
    return parsed.astimezone(timezone.utc)


def _as_dict(value: Any) -> dict[str, Any]:
    return value if isinstance(value, dict) else {}


def _as_list(value: Any) -> list[Any]:
    return value if isinstance(value, list) else []


def _as_string(value: Any) -> str:
    if value is None:
        return ""
    return str(value).strip()


def _as_positive_int(value: Any) -> int | None:
    if isinstance(value, bool):
        return None
    try:
        number = int(value)
    except (TypeError, ValueError):
        return None
    return number if number > 0 else None


def _price_value(raw_pricing: dict[str, Any], field: str) -> float | None:
    raw_value = raw_pricing.get(field)
    if raw_value is None or raw_value == "":
        return None
    try:
        value = Decimal(str(raw_value))
    except (InvalidOperation, ValueError):
        return None
    if not value.is_finite() or value < 0:
        return None
    if field in TOKEN_PRICED_FIELDS:
        return float((value * PER_MILLION).quantize(Decimal("0.000001")))
    return float(value.quantize(Decimal("0.000001")))


def _unique_strings(values: Iterable[Any]) -> list[str]:
    seen: set[str] = set()
    result: list[str] = []
    for value in values:
        text = _as_string(value)
        if text and text not in seen:
            seen.add(text)
            result.append(text)
    return result


def provider_slug_for(model_id: str) -> str:
    prefix = model_id.split("/", 1)[0] if "/" in model_id else model_id
    return prefix.lstrip("~").lower() or "other"


def provider_label(slug: str) -> str:
    if slug in PROVIDER_NAMES:
        return PROVIDER_NAMES[slug]
    return " ".join(part.capitalize() for part in slug.replace("_", "-").split("-"))


def normalize_thinking(raw: dict[str, Any], supported_parameters: set[str]) -> dict[str, Any]:
    opencode = _as_dict(raw.get("opencode"))
    variants = _as_dict(opencode.get("variants"))
    effort_found: set[str] = set()
    mode_found: set[str] = set()

    for option in _as_list(opencode.get("reasoning_options")):
        if not isinstance(option, dict) or _as_string(option.get("type")).lower() != "effort":
            continue
        for value in _as_list(option.get("values")) + _as_list(option.get("value")):
            level = _as_string(value).lower()
            if level in EFFORT_SET:
                effort_found.add(level)

    for variant_key in variants:
        level = _as_string(variant_key).lower()
        if not level:
            continue
        if level in EFFORT_SET:
            effort_found.add(level)
        else:
            mode_found.add(level)

    levels = sorted(effort_found | mode_found, key=lambda item: LEVEL_RANK.get(item, 99))
    if effort_found:
        kind = "levels"
    elif mode_found:
        kind = "modes"
    elif supported_parameters & {"reasoning", "reasoning_effort"}:
        kind = "basic"
    else:
        kind = "none"

    return {
        "kind": kind,
        "levels": levels,
        "effort_levels": sorted(effort_found, key=lambda item: LEVEL_RANK[item]),
        "modes": sorted(mode_found, key=lambda item: LEVEL_RANK.get(item, 99)),
        "variants": sorted(
            {_as_string(key) for key in variants if _as_string(key)},
            key=lambda item: LEVEL_RANK.get(item.lower(), 99),
        ),
    }


def normalize_model(
    raw: dict[str, Any], *, now: datetime | None = None
) -> dict[str, Any] | None:
    model_id = _as_string(raw.get("id"))
    if not model_id:
        return None

    moment = now or utc_now()
    name = _as_string(raw.get("name")) or model_id
    slug = provider_slug_for(model_id)
    architecture = _as_dict(raw.get("architecture"))
    top_provider = _as_dict(raw.get("top_provider"))
    raw_pricing = _as_dict(raw.get("pricing"))
    raw_opencode = _as_dict(raw.get("opencode"))

    input_modalities = [item.lower() for item in _unique_strings(_as_list(architecture.get("input_modalities")))]
    output_modalities = [item.lower() for item in _unique_strings(_as_list(architecture.get("output_modalities")))]
    supported_parameters = _unique_strings(_as_list(raw.get("supported_parameters")))
    parameter_set = {item.lower() for item in supported_parameters}
    inference_providers = sorted(_unique_strings(_as_list(raw.get("inference_provider_ids"))))

    pricing = {field: _price_value(raw_pricing, source) for field, source in PRICE_FIELDS.items()}
    variable_pricing = any(
        _price_value(raw_pricing, field) is None and str(raw_pricing.get(field, "")).strip().startswith("-")
        for field in ("prompt", "completion")
    )
    zero_priced = (
        pricing["input"] == 0.0
        and pricing["output"] == 0.0
        and not variable_pricing
    )
    is_free = bool(raw.get("isFree")) or zero_priced
    pricing["variable"] = variable_pricing

    thinking = normalize_thinking(raw, parameter_set)
    has_reasoning = thinking["kind"] != "none"

    capabilities: list[str] = []
    if is_free:
        capabilities.append("free")
    if has_reasoning:
        capabilities.append("reasoning")
    if "image" in input_modalities:
        capabilities.append("vision")
    if "pdf" in input_modalities:
        capabilities.append("pdf")
    if "audio" in input_modalities:
        capabilities.append("audio_input")
    if "video" in input_modalities:
        capabilities.append("video_input")
    if "image" in output_modalities:
        capabilities.append("image_output")
    if "audio" in output_modalities:
        capabilities.append("audio_output")
    if "video" in output_modalities:
        capabilities.append("video_output")
    if "tools" in parameter_set:
        capabilities.append("tools")
    if parameter_set & {"structured_outputs", "response_format"}:
        capabilities.append("structured")

    created = _as_positive_int(raw.get("created"))
    is_new = False
    if created is not None:
        age = moment.timestamp() - created
        is_new = 0 <= age <= NEW_MODEL_WINDOW_DAYS * 86400

    auto_routing = _as_dict(raw.get("autoRouting"))
    routing_models = _unique_strings(_as_list(auto_routing.get("models")))
    alias_target = _as_string(raw.get("alias_target")) or None

    return {
        "id": model_id,
        "name": name,
        "provider_slug": slug,
        "provider_label": provider_label(slug),
        "description": _as_string(raw.get("description")),
        "created": created,
        "context_length": _as_positive_int(raw.get("context_length")),
        "max_output": _as_positive_int(top_provider.get("max_completion_tokens")),
        "pricing": pricing,
        "thinking": thinking,
        "is_free": is_free,
        "is_new": is_new,
        "is_alias": bool(alias_target) or model_id.startswith("~"),
        "alias_target": alias_target,
        "retires_on": _as_string(raw.get("retires_on")) or None,
        "expiration_date": _as_string(raw.get("expiration_date")) or None,
        "input_modalities": input_modalities,
        "output_modalities": output_modalities,
        "capabilities": capabilities,
        "supported_parameters": supported_parameters,
        "inference_providers": inference_providers,
        "routing_models": routing_models,
        "is_routed": bool(routing_models),
        "is_moderated": bool(top_provider.get("is_moderated")),
        "may_train_on_prompts": bool(raw.get("mayTrainOnYourPrompts")),
        "tokenizer": _as_string(architecture.get("tokenizer")) or None,
        "modality": _as_string(architecture.get("modality")) or None,
        "hugging_face_id": _as_string(raw.get("hugging_face_id")) or None,
        "ai_sdk_provider": _as_string(raw_opencode.get("ai_sdk_provider")) or None,
        "opencode": raw_opencode,
    }


def build_summary(models: list[dict[str, Any]]) -> dict[str, Any]:
    total = len(models)
    providers = {model["provider_slug"] for model in models}
    contexts = [model["context_length"] for model in models if model.get("context_length")]
    inputs = [
        model["pricing"]["input"]
        for model in models
        if model.get("pricing", {}).get("input") is not None
    ]
    paid_inputs = [value for value in inputs if value > 0]
    reasoning_levels = {
        level
        for model in models
        for level in model.get("thinking", {}).get("effort_levels", [])
        if level != "none"
    }
    attention_levels = {
        level
        for model in models
        for level in model.get("thinking", {}).get("levels", [])
        if level in {"instant", "thinking"}
    }
    return {
        "total_models": total,
        "provider_count": len(providers),
        "free_count": sum(1 for model in models if model.get("is_free")),
        "reasoning_count": sum(
            1 for model in models if model.get("thinking", {}).get("kind") != "none"
        ),
        "max_context": max(contexts) if contexts else None,
        "median_context": int(statistics.median(contexts)) if contexts else None,
        "max_input_price": max(inputs) if inputs else None,
        "min_paid_input_price": min(paid_inputs) if paid_inputs else None,
        "effort_level_count": len(reasoning_levels),
        "mode_count": len(attention_levels),
        "routing_count": sum(1 for model in models if model.get("is_routed")),
        "alias_count": sum(1 for model in models if model.get("is_alias")),
    }


def empty_catalog(*, source_url: str, fetched_at: str | None = None) -> dict[str, Any]:
    return {
        "schema_version": SCHEMA_VERSION,
        "fetched_at": fetched_at,
        "source_url": source_url,
        "models": [],
        "summary": build_summary([]),
    }


def normalize_payload(
    payload: Any,
    *,
    source_url: str,
    fetched_at: str | None = None,
    now: datetime | None = None,
) -> dict[str, Any]:
    raw_models: Any
    if isinstance(payload, dict):
        raw_models = payload.get("data")
    elif isinstance(payload, list):
        raw_models = payload
    else:
        raw_models = None
    if not isinstance(raw_models, list):
        raise CatalogError("The gateway response did not contain a model list.")

    models: list[dict[str, Any]] = []
    seen: set[str] = set()
    for raw in raw_models:
        if not isinstance(raw, dict):
            continue
        model = normalize_model(raw, now=now)
        if model is None or model["id"] in seen:
            continue
        seen.add(model["id"])
        models.append(model)

    return {
        "schema_version": SCHEMA_VERSION,
        "fetched_at": fetched_at or iso_utc(now),
        "source_url": source_url,
        "models": models,
        "summary": build_summary(models),
    }


class CatalogService:
    """Fetches the gateway once per TTL and falls back to the last good snapshot."""

    def __init__(
        self,
        *,
        api_url: str,
        cache_dir: Path,
        ttl_seconds: int = 300,
        timeout_seconds: float = 12.0,
        max_response_bytes: int = 15_000_000,
    ) -> None:
        self.api_url = api_url
        self.cache_dir = Path(cache_dir)
        self.cache_file = self.cache_dir / CACHE_FILENAME
        self.ttl_seconds = max(0, int(ttl_seconds))
        self.timeout_seconds = max(1.0, float(timeout_seconds))
        self.max_response_bytes = max(1, int(max_response_bytes))

    @classmethod
    def from_settings(cls) -> CatalogService:
        return cls(
            api_url=settings.KILO_API_URL,
            cache_dir=Path(settings.KILO_CACHE_DIR),
            ttl_seconds=settings.KILO_CACHE_TTL_SECONDS,
            timeout_seconds=settings.KILO_FETCH_TIMEOUT_SECONDS,
            max_response_bytes=settings.KILO_MAX_RESPONSE_BYTES,
        )

    def load_cache(self) -> dict[str, Any] | None:
        try:
            with self.cache_file.open("r", encoding="utf-8") as handle:
                cached = json.load(handle)
        except FileNotFoundError:
            return None
        except (OSError, ValueError) as error:
            logger.warning("Discarding unreadable catalog cache: %s", error)
            return None
        if (
            not isinstance(cached, dict)
            or cached.get("schema_version") != SCHEMA_VERSION
            or not isinstance(cached.get("models"), list)
            or parse_iso(cached.get("fetched_at")) is None
            or not isinstance(cached.get("summary"), dict)
        ):
            logger.warning("Discarding incompatible catalog cache.")
            return None
        return cached

    def _write_cache(self, catalog: dict[str, Any]) -> None:
        self.cache_dir.mkdir(parents=True, exist_ok=True)
        temp_path: str | None = None
        try:
            with tempfile.NamedTemporaryFile(
                mode="w",
                encoding="utf-8",
                newline="\n",
                dir=self.cache_dir,
                prefix=".kilo-models-",
                suffix=".tmp",
                delete=False,
            ) as handle:
                temp_path = handle.name
                json.dump(catalog, handle, ensure_ascii=False, separators=(",", ":"))
                handle.flush()
                os.fsync(handle.fileno())
            os.replace(temp_path, self.cache_file)
            temp_path = None
        except OSError as error:
            logger.error("Could not write the catalog cache: %s", error)
        finally:
            if temp_path:
                try:
                    os.unlink(temp_path)
                except OSError:
                    pass

    def _is_fresh(self, catalog: dict[str, Any]) -> bool:
        if self.ttl_seconds <= 0:
            return False
        fetched_at = parse_iso(catalog.get("fetched_at"))
        if fetched_at is None:
            return False
        age = (utc_now() - fetched_at).total_seconds()
        return age <= self.ttl_seconds

    def _fetch_upstream(self) -> dict[str, Any]:
        request = urllib.request.Request(
            self.api_url,
            headers={
                "Accept": "application/json",
                "User-Agent": "Kilo-Atlas/1.0 (+Django model catalog)",
            },
        )
        try:
            with urllib.request.urlopen(request, timeout=self.timeout_seconds) as response:
                status = getattr(response, "status", 200)
                if status != 200:
                    raise CatalogError(f"Kilo Gateway returned HTTP {status}.")
                body = response.read(self.max_response_bytes + 1)
        except urllib.error.HTTPError as error:
            raise CatalogError(f"Kilo Gateway returned HTTP {error.code}.") from error
        except (urllib.error.URLError, TimeoutError, OSError, http.client.HTTPException) as error:
            reason = getattr(error, "reason", error)
            raise CatalogError(f"Could not reach Kilo Gateway: {reason}") from error

        if len(body) > self.max_response_bytes:
            raise CatalogError("Kilo Gateway response exceeded the configured size limit.")
        try:
            payload = json.loads(body.decode("utf-8-sig"))
        except (UnicodeDecodeError, ValueError) as error:
            raise CatalogError("Kilo Gateway returned invalid JSON.") from error

        catalog = normalize_payload(payload, source_url=self.api_url)
        if not catalog["models"]:
            raise CatalogError("Kilo Gateway returned an empty catalog.")
        return catalog

    def refresh(self) -> dict[str, Any]:
        with _REFRESH_LOCK:
            catalog = self._fetch_upstream()
            self._write_cache(catalog)
            return catalog

    def get_catalog(self) -> dict[str, Any]:
        cached = self.load_cache()
        if cached is not None and self._is_fresh(cached):
            return {**cached, "stale": False, "error": None}

        try:
            with _REFRESH_LOCK:
                # Another request or worker may have refreshed while we waited.
                cached = self.load_cache()
                if cached is not None and self._is_fresh(cached):
                    return {**cached, "stale": False, "error": None}
                catalog = self._fetch_upstream()
                self._write_cache(catalog)
                return {**catalog, "stale": False, "error": None}
        except CatalogError as error:
            message = str(error)
            if cached is not None:
                logger.warning("Using the last good catalog snapshot: %s", message)
                return {**cached, "stale": True, "error": message}
            logger.error("Catalog unavailable and no snapshot exists: %s", message)
            return {
                **empty_catalog(source_url=self.api_url),
                "stale": True,
                "error": message,
            }
