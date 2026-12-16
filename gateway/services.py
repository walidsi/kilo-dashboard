import json
import time
import urllib.error
import urllib.request
from datetime import datetime, timezone
from typing import Any

from django.core.cache import cache

KILO_MODELS_URL = 'https://ai-gateway.kilo.ai/api/v1/models'
CACHE_KEY = 'kilo_gateway_models_v1'
CACHE_TTL_SECONDS = 300


def _to_float(value: Any) -> float | None:
    if value is None or value == '':
        return None
    try:
        return float(value)
    except (TypeError, ValueError):
        return None


def _format_per_million(raw_price: Any, is_free: bool = False) -> tuple[float | None, str]:
    val = _to_float(raw_price)
    if val is None:
        return None, '—'
    if val < 0:
        return -1.0, 'Dynamic'
    if val == 0 or is_free:
        return 0.0, 'Free'
    per_m = val * 1_000_000
    if per_m >= 10:
        return per_m, f'${per_m:.2f}'
    if per_m >= 0.01:
        return per_m, f'${per_m:.3f}'.rstrip('0').rstrip('.')
    return per_m, f'${per_m:.4f}'.rstrip('0').rstrip('.')


def _format_tokens(count: Any) -> str:
    if not isinstance(count, (int, float)) or count <= 0:
        return '—'
    count = int(count)
    if count >= 1_000_000:
        m = count / 1_000_000
        return f'{m:g}M'
    if count >= 1_000:
        k = count / 1_000
        return f'{k:g}K'
    return str(count)


def _extract_thinking(raw: dict[str, Any]) -> dict[str, Any]:
    params = set(raw.get('supported_parameters') or [])
    opencode = raw.get('opencode') or {}
    reasoning_options = opencode.get('reasoning_options') or []
    variants = opencode.get('variants') or {}

    levels: list[str] = []
    level_type = ''

    for opt in reasoning_options:
        if isinstance(opt, dict):
            if not level_type and opt.get('type'):
                level_type = str(opt['type'])
            for v in opt.get('values') or []:
                s = str(v)
                if s not in levels:
                    levels.append(s)

    if not levels and isinstance(variants, dict):
        for k in variants.keys():
            s = str(k)
            if s not in levels:
                levels.append(s)

    supports_reasoning = bool(
        levels
        or 'reasoning' in params
        or 'reasoning_effort' in params
        or 'include_reasoning' in params
    )

    if supports_reasoning and not levels:
        levels = ['supported']

    return {
        'supported': supports_reasoning,
        'levels': levels,
        'type': level_type or ('effort' if levels and levels != ['supported'] else ''),
    }


def normalize_model(raw: dict[str, Any]) -> dict[str, Any]:
    model_id = str(raw.get('id') or '')
    provider = model_id.split('/', 1)[0] if '/' in model_id else 'other'
    pricing_raw = raw.get('pricing') or {}
    is_free_flag = bool(raw.get('isFree'))

    prompt_per_m, prompt_display = _format_per_million(pricing_raw.get('prompt'), is_free_flag)
    completion_per_m, completion_display = _format_per_million(pricing_raw.get('completion'), is_free_flag)
    cache_read_per_m, cache_read_display = _format_per_million(pricing_raw.get('input_cache_read'), False)
    reasoning_per_m, reasoning_display = _format_per_million(pricing_raw.get('internal_reasoning'), False)

    is_free = is_free_flag or (prompt_per_m == 0.0 and completion_per_m == 0.0)
    is_dynamic = prompt_per_m == -1.0 or completion_per_m == -1.0

    top_provider = raw.get('top_provider') or {}
    context_length = raw.get('context_length') or top_provider.get('context_length') or 0
    max_completion = top_provider.get('max_completion_tokens')

    arch = raw.get('architecture') or {}
    input_mods = list(arch.get('input_modalities') or ['text'])
    output_mods = list(arch.get('output_modalities') or ['text'])
    params = list(raw.get('supported_parameters') or [])
    param_set = set(params)

    thinking = _extract_thinking(raw)

    return {
        'id': model_id,
        'provider': provider,
        'name': str(raw.get('name') or model_id),
        'description': str(raw.get('description') or ''),
        'created': raw.get('created') or 0,
        'context_length': int(context_length) if context_length else 0,
        'context_display': _format_tokens(context_length),
        'max_completion_tokens': int(max_completion) if max_completion else None,
        'max_completion_display': _format_tokens(max_completion),
        'pricing': {
            'prompt_per_m': prompt_per_m,
            'completion_per_m': completion_per_m,
            'cache_read_per_m': cache_read_per_m,
            'reasoning_per_m': reasoning_per_m,
            'prompt_display': prompt_display,
            'completion_display': completion_display,
            'cache_read_display': cache_read_display,
            'reasoning_display': reasoning_display,
            'is_free': is_free,
            'is_dynamic': is_dynamic,
        },
        'thinking': thinking,
        'modalities': {
            'input': input_mods,
            'output': output_mods,
            'tokenizer': str(arch.get('tokenizer') or ''),
        },
        'capabilities': {
            'tools': 'tools' in param_set,
            'structured_outputs': 'structured_outputs' in param_set,
            'web_search': 'web_search_options' in param_set or (_to_float(pricing_raw.get('web_search')) or 0) > 0,
            'auto_routing': bool(raw.get('autoRouting')),
            'is_moderated': bool(top_provider.get('is_moderated')),
            'may_train': bool(raw.get('mayTrainOnYourPrompts')),
        },
        'supported_parameters': params,
        'auto_routing_models': list((raw.get('autoRouting') or {}).get('models') or []),
        'raw': raw,
    }


def fetch_kilo_models(force_refresh: bool = False) -> dict[str, Any]:
    if not force_refresh:
        cached = cache.get(CACHE_KEY)
        if cached is not None:
            return {**cached, 'from_cache': True}

    req = urllib.request.Request(
        KILO_MODELS_URL,
        headers={
            'Accept': 'application/json',
            'User-Agent': 'KiloGatewayDashboard/1.0',
        },
    )
    try:
        with urllib.request.urlopen(req, timeout=15) as resp:
            payload = json.loads(resp.read().decode('utf-8'))
        raw_models = payload.get('data') if isinstance(payload, dict) else payload
        if not isinstance(raw_models, list):
            raw_models = []
        models = [normalize_model(m) for m in raw_models if isinstance(m, dict)]
        result = {
            'models': models,
            'fetched_at': datetime.now(timezone.utc).isoformat(),
            'fetched_ts': int(time.time()),
            'error': None,
        }
        cache.set(CACHE_KEY, result, CACHE_TTL_SECONDS)
        return {**result, 'from_cache': False}
    except (urllib.error.URLError, TimeoutError, json.JSONDecodeError, OSError) as exc:
        stale = cache.get(CACHE_KEY)
        if stale is not None:
            return {**stale, 'from_cache': True, 'error': f'Refresh failed ({exc}); showing cached data.'}
        return {
            'models': [],
            'fetched_at': None,
            'fetched_ts': None,
            'error': f'Could not reach Kilo AI Gateway: {exc}',
            'from_cache': False,
        }
