import json
import logging
from dataclasses import dataclass
from datetime import datetime, timezone
from decimal import Decimal, InvalidOperation
from http.client import HTTPException
from threading import Lock
from time import monotonic
from typing import Any
from urllib.request import Request, urlopen

GATEWAY_URL = "https://ai-gateway.kilo.ai/api/v1/models"
FRESH_FOR = 300
KEEP_FOR = 86400
RETRY_AFTER = 15
MAX_RESPONSE_BYTES = 8 * 1024 * 1024
logger = logging.getLogger(__name__)

PROVIDERS = {
    "kilo-auto": "Kilo Auto", "openai": "OpenAI", "anthropic": "Anthropic",
    "google": "Google", "x-ai": "xAI", "deepseek": "DeepSeek", "qwen": "Qwen",
    "z-ai": "Z.ai", "mistralai": "Mistral AI", "meta": "Meta", "nvidia": "NVIDIA",
    "amazon": "Amazon", "minimax": "MiniMax", "microsoft": "Microsoft",
}
TOKEN_PRICES = {"prompt", "completion", "input_cache_read", "input_cache_write", "internal_reasoning"}


def mapping(value: Any) -> dict[str, Any]:
    return value if isinstance(value, dict) else {}


def strings(value: Any) -> list[str]:
    return [item for item in value if isinstance(item, str) and item] if isinstance(value, list) else []


def positive_int(value: Any) -> int | None:
    if type(value) is int and 0 < value <= 9_007_199_254_740_991:
        return value
    return None


def price(value: Any, scale: int = 1) -> float | None:
    try:
        amount = Decimal(str(value))
        if not amount.is_finite() or not 0 <= amount <= 1_000_000:
            return None
        return float(amount * scale)
    except InvalidOperation:
        return None


def normalize(raw: dict[str, Any]) -> dict[str, Any]:
    model_id = raw["id"]
    namespace = model_id.partition("/")[0] if "/" in model_id else "other"
    architecture = mapping(raw.get("architecture"))
    top_provider = mapping(raw.get("top_provider"))
    opencode = mapping(raw.get("opencode"))
    parameters = strings(raw.get("supported_parameters"))
    routes = strings(mapping(raw.get("autoRouting")).get("models"))
    raw_pricing = mapping(raw.get("pricing"))
    pricing = {
        key: price(value, 1_000_000 if key in TOKEN_PRICES else 1)
        for key, value in raw_pricing.items()
        if key in TOKEN_PRICES or key in {"request", "image", "web_search", "discount"}
    }
    options = opencode.get("reasoning_options")
    levels = []
    if isinstance(options, list):
        for option in options:
            if mapping(option).get("type") == "effort":
                levels.extend(strings(option.get("values")))
    variants = mapping(opencode.get("variants"))
    reasoning = bool(levels or variants or {"reasoning", "include_reasoning", "reasoning_effort", "thinking"}.intersection(parameters))
    name = raw.get("name")
    description = raw.get("description")
    return {
        "id": model_id,
        "name": name if isinstance(name, str) and name.strip() else model_id,
        "namespace": namespace,
        "provider": PROVIDERS.get(namespace, namespace.replace("-", " ").title()),
        "description": description if isinstance(description, str) else "",
        "context": positive_int(raw.get("context_length")) or positive_int(top_provider.get("context_length")),
        "maxOutput": positive_int(top_provider.get("max_completion_tokens")),
        "inputs": strings(architecture.get("input_modalities")),
        "outputs": strings(architecture.get("output_modalities")),
        "parameters": parameters,
        "inferenceProviders": strings(raw.get("inference_provider_ids")),
        "reasoning": reasoning,
        "levels": list(dict.fromkeys(levels)),
        "reasoningOptions": options if isinstance(options, list) else [],
        "variants": variants,
        "pricing": pricing,
        "free": raw.get("isFree") is True or (
            pricing.get("prompt") == pricing.get("completion") == 0
            and all(value == 0 for key, value in pricing.items() if key != "discount")
        ),
        "variablePricing": any(str(raw_pricing.get(key)) == "-1" for key in ("prompt", "completion")),
        "routes": routes,
    }


def fetch_models() -> list[dict[str, Any]]:
    request = Request(GATEWAY_URL, headers={"Accept": "application/json", "User-Agent": "Kilo-Model-Catalog/1.0"})
    with urlopen(request, timeout=8) as response:
        body = response.read(MAX_RESPONSE_BYTES + 1)
    if len(body) > MAX_RESPONSE_BYTES:
        raise ValueError("Gateway response exceeded the catalog size limit")
    records = mapping(json.loads(body)).get("data")
    if not isinstance(records, list):
        raise ValueError("Gateway response did not contain a model list")

    models = {}
    for record in records:
        model_id = mapping(record).get("id")
        if isinstance(model_id, str) and model_id.strip() and model_id not in models:
            models[model_id] = normalize(record)
    if records and not models:
        raise ValueError("Gateway returned no valid model records")
    return list(models.values())


@dataclass(frozen=True)
class Snapshot:
    models: list[dict[str, Any]]
    updated_at: str
    cached_at: float


class Catalog:
    def __init__(self) -> None:
        self.snapshot: Snapshot | None = None
        self.retry_at = 0.0
        self.lock = Lock()

    def get(self) -> tuple[Snapshot | None, bool]:
        with self.lock:
            now = monotonic()
            snapshot = self.snapshot
            if snapshot and now - snapshot.cached_at < FRESH_FOR:
                return snapshot, False
            if now >= self.retry_at:
                try:
                    models = fetch_models()
                    self.snapshot = Snapshot(models, datetime.now(timezone.utc).isoformat(), monotonic())
                    return self.snapshot, False
                except (OSError, ValueError, HTTPException) as error:
                    logger.warning("Could not refresh Kilo Gateway catalog: %s", error)
                    self.retry_at = monotonic() + RETRY_AFTER
            if snapshot and monotonic() - snapshot.cached_at < KEEP_FOR:
                return snapshot, True
            return None, False


catalog = Catalog()
