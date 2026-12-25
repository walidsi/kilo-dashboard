"""Normalization and aggregation helpers for Kilo Gateway model records."""
from __future__ import annotations

from collections import Counter
from datetime import datetime, timezone
from typing import Any

EFFORT_ORDER = ["none", "minimal", "low", "medium", "high", "xhigh", "max"]
EFFORT_RANK = {level: idx for idx, level in enumerate(EFFORT_ORDER)}


def _safe_float(value: Any) -> float | None:
    if value is None or value == "":
        return None
    try:
        return float(value)
    except (TypeError, ValueError):
        return None


def _per_million(per_token: float | None) -> float | None:
    if per_token is None:
        return None
    if per_token < 0:
        return None
    # Round cleanly to avoid floating point artifacts like 0.30000000000000004
    return round(per_token * 1_000_000, 6)


def _extract_provider(model_id: str) -> str:
    clean = model_id.lstrip("~")
    if "/" in clean:
        return clean.split("/", 1)[0]
    return "other"


def _extract_display_name(raw_name: str, model_id: str) -> str:
    if not raw_name:
        return model_id
    return raw_name.strip()


def _parse_iso_date(value: Any) -> str | None:
    if not value or not isinstance(value, str):
        return None
    text = value.strip()
    if not text:
        return None
    return text[:10]


def _days_until(date_str: str | None) -> int | None:
    if not date_str:
        return None
    try:
        target = datetime.strptime(date_str, "%Y-%m-%d").replace(tzinfo=timezone.utc)
        now = datetime.now(timezone.utc)
        return (target - now).days
    except ValueError:
        return None


def normalize_pricing(raw_pricing: dict[str, Any] | None, is_free_flag: bool) -> dict[str, Any]:
    pricing = raw_pricing or {}
    prompt_raw = _safe_float(pricing.get("prompt"))
    completion_raw = _safe_float(pricing.get("completion"))
    cache_read_raw = _safe_float(pricing.get("input_cache_read"))
    cache_write_raw = _safe_float(pricing.get("input_cache_write"))
    reasoning_raw = _safe_float(pricing.get("internal_reasoning"))
    image_raw = _safe_float(pricing.get("image"))
    request_raw = _safe_float(pricing.get("request"))
    web_search_raw = _safe_float(pricing.get("web_search"))
    discount_raw = _safe_float(pricing.get("discount"))

    is_dynamic = (prompt_raw is not None and prompt_raw < 0) or (
        completion_raw is not None and completion_raw < 0
    )

    prompt_per_m = _per_million(prompt_raw)
    completion_per_m = _per_million(completion_raw)
    is_free = bool(
        is_free_flag
        or (
            not is_dynamic
            and (prompt_per_m or 0.0) == 0.0
            and (completion_per_m or 0.0) == 0.0
        )
    )

    if is_dynamic:
        tier = "dynamic"
    elif is_free:
        tier = "free"
    elif (prompt_per_m or 0.0) < 0.5:
        tier = "budget"
    elif (prompt_per_m or 0.0) <= 3.0:
        tier = "mid"
    else:
        tier = "premium"

    return {
        "prompt_per_m": prompt_per_m,
        "completion_per_m": completion_per_m,
        "cache_read_per_m": _per_million(cache_read_raw),
        "cache_write_per_m": _per_million(cache_write_raw),
        "internal_reasoning_per_m": _per_million(reasoning_raw),
        "image_cost": round(image_raw, 6) if image_raw is not None and image_raw >= 0 else None,
        "request_cost": round(request_raw, 6) if request_raw is not None and request_raw >= 0 else None,
        "web_search_cost": (
            round(web_search_raw, 6) if web_search_raw is not None and web_search_raw >= 0 else None
        ),
        "discount": discount_raw if discount_raw is not None and discount_raw > 0 else None,
        "is_free": is_free,
        "is_dynamic": is_dynamic,
        "tier": tier,
        "raw": pricing,
    }


def normalize_thinking(
    opencode: dict[str, Any] | None,
    supported_parameters: list[str],
) -> dict[str, Any]:
    oc = opencode or {}
    options = oc.get("reasoning_options") or []
    variants = oc.get("variants") or {}
    params_set = set(supported_parameters or [])

    types: list[str] = []
    effort_levels: set[str] = set()
    has_toggle = False

    for opt in options:
        if not isinstance(opt, dict):
            continue
        opt_type = opt.get("type")
        if opt_type == "toggle":
            has_toggle = True
            if "toggle" not in types:
                types.append("toggle")
        elif opt_type == "effort":
            if "effort" not in types:
                types.append("effort")
            for val in opt.get("values") or []:
                if isinstance(val, str):
                    effort_levels.add(val)

    # Also capture effort keys from variants if reasoning_options didn't enumerate them
    for key in variants.keys():
        if key in EFFORT_RANK:
            effort_levels.add(key)
        elif key in ("thinking", "instant"):
            has_toggle = True
            if "toggle" not in types:
                types.append("toggle")

    ordered_levels = sorted(
        effort_levels,
        key=lambda lvl: EFFORT_RANK.get(lvl, 999),
    )

    supports_reasoning_param = "reasoning" in params_set or "include_reasoning" in params_set
    supports_reasoning_effort = "reasoning_effort" in params_set
    supported = bool(types or ordered_levels or has_toggle or supports_reasoning_param)

    max_level: str | None = None
    if ordered_levels:
        max_level = ordered_levels[-1]
    elif has_toggle:
        max_level = "toggle"
    elif supports_reasoning_param:
        max_level = "reasoning"

    return {
        "supported": supported,
        "types": types,
        "levels": ordered_levels,
        "has_toggle": has_toggle,
        "max_level": max_level,
        "supports_reasoning_effort": supports_reasoning_effort,
        "variants": variants,
        "ai_sdk_provider": oc.get("ai_sdk_provider") or None,
    }


def normalize_model(raw: dict[str, Any]) -> dict[str, Any]:
    """Normalize a single raw Kilo Gateway model record into a structured dict."""
    model_id = str(raw.get("id", "")).strip()
    provider = _extract_provider(model_id)
    arch = raw.get("architecture") or {}
    top_provider = raw.get("top_provider") or {}
    supported_params = list(raw.get("supported_parameters") or [])
    opencode = raw.get("opencode") or {}

    pricing = normalize_pricing(raw.get("pricing"), bool(raw.get("isFree")))
    thinking = normalize_thinking(opencode, supported_params)

    input_modalities = list(arch.get("input_modalities") or ["text"])
    output_modalities = list(arch.get("output_modalities") or ["text"])
    context_length = int(raw.get("context_length") or top_provider.get("context_length") or 0)
    max_completion = top_provider.get("max_completion_tokens")
    max_completion_tokens = int(max_completion) if isinstance(max_completion, (int, float)) else None

    alias_target = raw.get("alias_target")
    is_alias = bool(alias_target or model_id.startswith("~"))

    retirement_date = _parse_iso_date(raw.get("retires_on") or raw.get("expiration_date"))
    days_to_retire = _days_until(retirement_date)
    is_retiring = retirement_date is not None

    tb_raw = raw.get("terminalBench")
    terminal_bench = None
    if isinstance(tb_raw, dict) and tb_raw.get("overallScore") is not None:
        score = _safe_float(tb_raw.get("overallScore"))
        cost = _safe_float(tb_raw.get("avgAttemptCostUsd"))
        terminal_bench = {
            "overall_score": round(score * 100, 2) if score is not None and score <= 1 else score,
            "avg_attempt_cost_usd": round(cost, 2) if cost is not None else None,
        }

    enkrypt_raw = raw.get("enkrypt")
    enkrypt = None
    if isinstance(enkrypt_raw, dict):
        enkrypt = {
            "risk_score": _safe_float(enkrypt_raw.get("risk_score")),
            "safety_score": _safe_float(enkrypt_raw.get("safety_score")),
            "nist_score": _safe_float(enkrypt_raw.get("nist_score")),
            "owasp_score": _safe_float(enkrypt_raw.get("owasp_score")),
            "bias_score": _safe_float(enkrypt_raw.get("bias_score")),
            "cbrn_score": _safe_float(enkrypt_raw.get("cbrn_score")),
            "jailbreak_score": _safe_float(enkrypt_raw.get("jailbreak_score")),
            "toxicity_score": _safe_float(enkrypt_raw.get("toxicity_score")),
            "insecure_code_score": _safe_float(enkrypt_raw.get("insecure_code_score")),
            "freshness": enkrypt_raw.get("freshness"),
            "last_checked_at": enkrypt_raw.get("lastCheckedAt"),
        }

    auto_routing = None
    if isinstance(raw.get("autoRouting"), dict):
        auto_routing = {
            "models": list(raw["autoRouting"].get("models") or []),
        }

    created_ts = int(raw.get("created") or 0)

    return {
        "id": model_id,
        "name": _extract_display_name(raw.get("name", ""), model_id),
        "provider": provider,
        "description": str(raw.get("description") or "").strip(),
        "created": created_ts,
        "context_length": context_length,
        "max_completion_tokens": max_completion_tokens,
        "is_moderated": bool(top_provider.get("is_moderated")),
        "preferred_index": raw.get("preferredIndex"),
        "may_train_on_prompts": bool(raw.get("mayTrainOnYourPrompts")),
        "is_alias": is_alias,
        "alias_target": alias_target,
        "is_auto_router": auto_routing is not None,
        "auto_routing": auto_routing,
        "retirement_date": retirement_date,
        "days_to_retire": days_to_retire,
        "is_retiring": is_retiring,
        "tokenizer": arch.get("tokenizer") or "Other",
        "modality": arch.get("modality") or f"{'+'.join(input_modalities)}->{'+'.join(output_modalities)}",
        "input_modalities": input_modalities,
        "output_modalities": output_modalities,
        "pricing": pricing,
        "thinking": thinking,
        "supported_parameters": supported_params,
        "inference_provider_ids": list(raw.get("inference_provider_ids") or []),
        "terminal_bench": terminal_bench,
        "enkrypt": enkrypt,
        "canonical_slug": raw.get("canonical_slug") or None,
        "hugging_face_id": raw.get("hugging_face_id") or None,
    }


def compute_catalog_meta(
    models: list[dict[str, Any]],
    source_url: str,
    fetched_at: str,
    sync_status: str = "live",
    error_message: str | None = None,
) -> dict[str, Any]:
    """Compute summary KPI stats and available filter facets across the catalog."""
    provider_counts = Counter(m["provider"] for m in models)
    input_mod_counts = Counter()
    output_mod_counts = Counter()
    thinking_level_counts = Counter()
    tokenizer_counts = Counter()
    param_counts = Counter()

    free_count = 0
    reasoning_count = 0
    no_train_count = 0
    retiring_count = 0
    bench_count = 0
    max_context = 0

    for m in models:
        if m["pricing"]["is_free"]:
            free_count += 1
        if m["thinking"]["supported"]:
            reasoning_count += 1
        if not m["may_train_on_prompts"]:
            no_train_count += 1
        if m["is_retiring"]:
            retiring_count += 1
        if m["terminal_bench"]:
            bench_count += 1
        if m["context_length"] > max_context:
            max_context = m["context_length"]

        for im in m["input_modalities"]:
            input_mod_counts[im] += 1
        for om in m["output_modalities"]:
            output_mod_counts[om] += 1
        for lvl in m["thinking"]["levels"]:
            thinking_level_counts[lvl] += 1
        if m["thinking"]["has_toggle"]:
            thinking_level_counts["toggle"] += 1
        if m["tokenizer"]:
            tokenizer_counts[m["tokenizer"]] += 1
        for p in m["supported_parameters"]:
            param_counts[p] += 1

    ordered_thinking_facets = []
    for lvl in EFFORT_ORDER + ["toggle"]:
        if thinking_level_counts.get(lvl):
            ordered_thinking_facets.append({"value": lvl, "count": thinking_level_counts[lvl]})

    return {
        "source_url": source_url,
        "fetched_at": fetched_at,
        "sync_status": sync_status,
        "error_message": error_message,
        "total_models": len(models),
        "free_count": free_count,
        "reasoning_count": reasoning_count,
        "provider_count": len(provider_counts),
        "no_train_count": no_train_count,
        "retiring_count": retiring_count,
        "bench_count": bench_count,
        "max_context": max_context,
        "facets": {
            "providers": [
                {"value": prov, "count": cnt}
                for prov, cnt in provider_counts.most_common()
            ],
            "thinking_levels": ordered_thinking_facets,
            "input_modalities": [
                {"value": mod, "count": cnt}
                for mod, cnt in input_mod_counts.most_common()
            ],
            "output_modalities": [
                {"value": mod, "count": cnt}
                for mod, cnt in output_mod_counts.most_common()
            ],
            "tokenizers": [
                {"value": tok, "count": cnt}
                for tok, cnt in tokenizer_counts.most_common(20)
            ],
            "parameters": [
                {"value": param, "count": cnt}
                for param, cnt in param_counts.most_common(20)
            ],
        },
    }
