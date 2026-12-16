"""Service layer for fetching, normalizing, filtering, and exporting Kilo AI Gateway models."""

from __future__ import annotations

import csv
import io
import json
import re
from datetime import datetime, timezone
from decimal import Decimal, InvalidOperation
from typing import Any

import httpx
from django.conf import settings
from django.core.cache import cache

CACHE_KEY_FRESH = 'kilo_models_payload_v1'
CACHE_KEY_STALE = 'kilo_models_payload_stale_v1'

EFFORT_ORDER = {
    'none': 0,
    'instant': 0,
    'minimal': 1,
    'low': 2,
    'medium': 3,
    'high': 4,
    'thinking': 4,
    'toggle': 4,
    'xhigh': 5,
    'max': 6,
}

THINKING_LEVEL_LABELS = {
    'none': 'None',
    'instant': 'Instant',
    'minimal': 'Minimal',
    'low': 'Low',
    'medium': 'Medium',
    'high': 'High',
    'thinking': 'Thinking',
    'toggle': 'Toggle',
    'xhigh': 'XHigh',
    'max': 'Max',
}

MD_LINK_RE = re.compile(r'\[([^\]]+)\]\((https?://[^)]+)\)')


def _parse_decimal(value: Any) -> Decimal | None:
    if value is None or value == '':
        return None
    try:
        return Decimal(str(value))
    except (InvalidOperation, ValueError, TypeError):
        return None


def _per_million(per_token: Decimal | None) -> float | None:
    if per_token is None or per_token < 0:
        return None
    return float((per_token * Decimal('1000000')).quantize(Decimal('0.000001')))


def _format_usd_per_m(per_m: float | None, *, is_dynamic: bool = False) -> str:
    if is_dynamic:
        return 'Dynamic'
    if per_m is None:
        return '—'
    if per_m == 0:
        return '$0.00'
    if per_m < 0.0001:
        return f'${per_m:.6f}'.rstrip('0').rstrip('.')
    if per_m < 0.01:
        return f'${per_m:.4f}'.rstrip('0').rstrip('.')
    if per_m < 1:
        return f'${per_m:.3f}' if not f'{per_m:.3f}'.endswith('0') else f'${per_m:.2f}'
    return f'${per_m:.2f}'


def _format_tokens(count: int | None) -> str:
    if not count or count <= 0:
        return '—'
    if count >= 1_000_000:
        val = count / 1_000_000
        return f'{val:.2f}'.rstrip('0').rstrip('.') + 'M'
    if count >= 1_000:
        val = count / 1_000
        return f'{val:.1f}'.rstrip('0').rstrip('.') + 'K'
    return str(count)


def _strip_markdown(text: str) -> str:
    if not text:
        return ''
    cleaned = MD_LINK_RE.sub(r'\1', text)
    cleaned = cleaned.replace('**', '').replace('__', '')
    return ' '.join(cleaned.split())


def _extract_thinking_info(raw: dict[str, Any]) -> dict[str, Any]:
    supported = raw.get('supported_parameters') or []
    opencode = raw.get('opencode') or {}
    variants = opencode.get('variants') or {}
    reasoning_options = opencode.get('reasoning_options') or []

    levels: list[str] = []
    reasoning_type = 'none'

    for opt in reasoning_options:
        if not isinstance(opt, dict):
            continue
        opt_type = opt.get('type')
        if opt_type == 'effort':
            reasoning_type = 'effort'
            for v in opt.get('values') or []:
                if v not in levels:
                    levels.append(v)
        elif opt_type == 'toggle':
            if reasoning_type == 'none':
                reasoning_type = 'toggle'
            if not levels and variants:
                for k in variants.keys():
                    if k not in levels:
                        levels.append(k)
            elif 'toggle' not in levels:
                levels.append('toggle')

    if not levels and isinstance(variants, dict) and variants:
        reasoning_type = 'variants'
        levels = list(variants.keys())

    supports_reasoning = bool(
        'reasoning' in supported
        or 'include_reasoning' in supported
        or 'reasoning_effort' in supported
        or levels
    )

    if supports_reasoning and not levels:
        reasoning_type = 'supported'
        levels = ['supported']

    # Sort levels canonically while preserving unknown names cleanly
    levels_sorted = sorted(levels, key=lambda lv: (EFFORT_ORDER.get(lv, 99), lv))

    # Determine highest thinking level (excluding none/instant)
    active_levels = [lv for lv in levels_sorted if lv not in ('none', 'instant')]
    if active_levels:
        max_level = max(active_levels, key=lambda lv: EFFORT_ORDER.get(lv, 3))
    elif levels_sorted:
        max_level = levels_sorted[-1]
    else:
        max_level = ''

    return {
        'supports_reasoning': supports_reasoning,
        'type': reasoning_type,
        'levels': levels_sorted,
        'variant_keys': list(variants.keys()) if isinstance(variants, dict) else [],
        'variants': variants if isinstance(variants, dict) else {},
        'reasoning_options': reasoning_options,
        'max_level': max_level,
        'max_level_score': EFFORT_ORDER.get(max_level, 0) if supports_reasoning else -1,
        'display': ' · '.join(THINKING_LEVEL_LABELS.get(lv, lv) for lv in levels_sorted) if levels_sorted else 'Standard',
    }


def normalize_model(raw: dict[str, Any]) -> dict[str, Any]:
    """Normalize a single raw Kilo Gateway model object into a consistent UI/API shape."""
    model_id = str(raw.get('id') or '')
    if '/' in model_id:
        provider_raw, slug = model_id.split('/', 1)
    else:
        provider_raw, slug = 'other', model_id
    provider = provider_raw.lstrip('~') or provider_raw

    name = str(raw.get('name') or model_id)
    description = str(raw.get('description') or '')
    description_plain = _strip_markdown(description)

    arch = raw.get('architecture') or {}
    input_modalities = list(arch.get('input_modalities') or ['text'])
    output_modalities = list(arch.get('output_modalities') or ['text'])
    tokenizer = str(arch.get('tokenizer') or 'Other')

    top_provider = raw.get('top_provider') or {}
    context_length = raw.get('context_length') or top_provider.get('context_length') or 0
    max_completion = top_provider.get('max_completion_tokens') or 0

    pricing_raw = raw.get('pricing') or {}
    prompt_dec = _parse_decimal(pricing_raw.get('prompt'))
    completion_dec = _parse_decimal(pricing_raw.get('completion'))
    cache_read_dec = _parse_decimal(pricing_raw.get('input_cache_read'))
    cache_write_dec = _parse_decimal(pricing_raw.get('input_cache_write'))
    internal_reasoning_dec = _parse_decimal(pricing_raw.get('internal_reasoning'))
    image_dec = _parse_decimal(pricing_raw.get('image'))
    web_search_dec = _parse_decimal(pricing_raw.get('web_search'))
    request_dec = _parse_decimal(pricing_raw.get('request'))

    is_dynamic_pricing = bool(
        (prompt_dec is not None and prompt_dec < 0)
        or (completion_dec is not None and completion_dec < 0)
    )
    prompt_per_m = _per_million(prompt_dec)
    completion_per_m = _per_million(completion_dec)
    cache_read_per_m = _per_million(cache_read_dec)
    cache_write_per_m = _per_million(cache_write_dec)
    reasoning_per_m = _per_million(internal_reasoning_dec)

    is_free = bool(
        raw.get('isFree')
        or (not is_dynamic_pricing and prompt_per_m == 0 and completion_per_m == 0)
    )

    thinking = _extract_thinking_info(raw)
    supported_params = list(raw.get('supported_parameters') or [])

    created_ts = int(raw.get('created') or 0)
    created_iso = (
        datetime.fromtimestamp(created_ts, tz=timezone.utc).strftime('%Y-%m-%d')
        if created_ts > 0
        else ''
    )

    terminal_bench = raw.get('terminalBench') or None
    bench_score = (
        round(float(terminal_bench['overallScore']) * 100, 1)
        if isinstance(terminal_bench, dict) and terminal_bench.get('overallScore') is not None
        else None
    )
    bench_cost = (
        round(float(terminal_bench['avgAttemptCostUsd']), 2)
        if isinstance(terminal_bench, dict) and terminal_bench.get('avgAttemptCostUsd') is not None
        else None
    )

    auto_routing = raw.get('autoRouting') or {}
    routed_models = list(auto_routing.get('models') or []) if isinstance(auto_routing, dict) else []

    inference_providers = list(raw.get('inference_provider_ids') or [])
    alias_target = raw.get('alias_target') or ''
    retires_on = raw.get('retires_on') or raw.get('expiration_date') or ''

    return {
        'id': model_id,
        'slug': slug,
        'provider': provider,
        'provider_raw': provider_raw,
        'name': name,
        'description': description,
        'description_plain': description_plain,
        'created': created_ts,
        'created_iso': created_iso,
        'context_length': int(context_length or 0),
        'context_formatted': _format_tokens(int(context_length or 0)),
        'max_completion_tokens': int(max_completion or 0),
        'max_completion_formatted': _format_tokens(int(max_completion or 0)),
        'pricing': {
            'prompt_per_m': prompt_per_m,
            'completion_per_m': completion_per_m,
            'cache_read_per_m': cache_read_per_m,
            'cache_write_per_m': cache_write_per_m,
            'reasoning_per_m': reasoning_per_m,
            'prompt_display': 'Free' if is_free and not is_dynamic_pricing else _format_usd_per_m(prompt_per_m, is_dynamic=is_dynamic_pricing),
            'completion_display': 'Free' if is_free and not is_dynamic_pricing else _format_usd_per_m(completion_per_m, is_dynamic=is_dynamic_pricing),
            'cache_read_display': _format_usd_per_m(cache_read_per_m) if cache_read_per_m is not None else '',
            'cache_write_display': _format_usd_per_m(cache_write_per_m) if cache_write_per_m is not None else '',
            'reasoning_display': _format_usd_per_m(reasoning_per_m) if reasoning_per_m is not None else '',
            'image_raw': str(image_dec) if image_dec is not None and image_dec > 0 else '',
            'web_search_raw': str(web_search_dec) if web_search_dec is not None and web_search_dec > 0 else '',
            'request_raw': str(request_dec) if request_dec is not None and request_dec > 0 else '',
            'is_dynamic': is_dynamic_pricing,
            'is_free': is_free,
            'raw': pricing_raw,
        },
        'thinking': thinking,
        'architecture': {
            'input_modalities': input_modalities,
            'output_modalities': output_modalities,
            'tokenizer': tokenizer,
            'is_multimodal': any(m != 'text' for m in input_modalities) or any(m != 'text' for m in output_modalities),
        },
        'supported_parameters': supported_params,
        'capabilities': {
            'tools': 'tools' in supported_params,
            'structured_outputs': 'structured_outputs' in supported_params or 'response_format' in supported_params,
            'web_search': 'web_search_options' in supported_params or (web_search_dec is not None and web_search_dec > 0),
            'logprobs': 'logprobs' in supported_params,
        },
        'is_free': is_free,
        'may_train_on_prompts': bool(raw.get('mayTrainOnYourPrompts', False)),
        'is_moderated': bool(top_provider.get('is_moderated', False)),
        'is_custom_llm': bool(raw.get('isCustomLlm', False)),
        'is_alias': bool(alias_target),
        'alias_target': alias_target,
        'is_auto_router': bool(routed_models),
        'routed_models': routed_models,
        'inference_provider_ids': inference_providers,
        'preferred_index': raw.get('preferredIndex'),
        'retires_on': retires_on,
        'terminal_bench': {
            'score': bench_score,
            'avg_cost_usd': bench_cost,
        } if bench_score is not None else None,
        'raw': raw,
    }


def fetch_kilo_models(*, force_refresh: bool = False) -> dict[str, Any]:
    """Fetch and normalize models from the Kilo AI Gateway with caching and stale fallback."""
    if not force_refresh:
        cached = cache.get(CACHE_KEY_FRESH)
        if cached is not None:
            return {**cached, 'cache_hit': True}

    url = getattr(settings, 'KILO_MODELS_API_URL', 'https://ai-gateway.kilo.ai/api/v1/models')
    timeout = getattr(settings, 'KILO_MODELS_REQUEST_TIMEOUT', 15.0)
    ttl = getattr(settings, 'KILO_MODELS_CACHE_TTL', 300)

    try:
        with httpx.Client(timeout=timeout, follow_redirects=True) as client:
            resp = client.get(url, headers={'Accept': 'application/json'})
            resp.raise_for_status()
            payload = resp.json()

        raw_models = payload.get('data')
        if not isinstance(raw_models, list):
            raise ValueError('Unexpected API response: missing data list')

        models = [normalize_model(item) for item in raw_models if isinstance(item, dict)]
        # Preserve upstream featured models (preferredIndex) first, then alphabetical by name
        models.sort(key=lambda m: (
            0 if m['preferred_index'] is not None else 1,
            m['preferred_index'] if m['preferred_index'] is not None else 999999,
            m['name'].lower(),
        ))

        result = {
            'models': models,
            'fetched_at': datetime.now(timezone.utc).isoformat(),
            'source_url': url,
            'status': 'live',
            'error': '',
            'cache_hit': False,
        }
        cache.set(CACHE_KEY_FRESH, result, ttl)
        cache.set(CACHE_KEY_STALE, result, ttl * 24)
        return result
    except Exception as exc:  # noqa: BLE001
        stale = cache.get(CACHE_KEY_STALE)
        if stale is not None:
            return {
                **stale,
                'status': 'stale',
                'error': f'Upstream refresh failed ({exc}); showing cached snapshot.',
                'cache_hit': True,
            }
        return {
            'models': [],
            'fetched_at': datetime.now(timezone.utc).isoformat(),
            'source_url': url,
            'status': 'error',
            'error': f'Failed to reach Kilo AI Gateway: {exc}',
            'cache_hit': False,
        }


def compute_facets(models: list[dict[str, Any]]) -> dict[str, Any]:
    """Compute counts and available filter options across all fetched models."""
    providers: dict[str, int] = {}
    thinking_levels: dict[str, int] = {}
    input_modalities: dict[str, int] = {}
    output_modalities: dict[str, int] = {}
    free_count = 0
    reasoning_count = 0
    multimodal_count = 0
    no_train_count = 0
    tools_count = 0

    for m in models:
        prov = m['provider']
        providers[prov] = providers.get(prov, 0) + 1
        if m['is_free']:
            free_count += 1
        if m['thinking']['supports_reasoning']:
            reasoning_count += 1
        if m['architecture']['is_multimodal']:
            multimodal_count += 1
        if not m['may_train_on_prompts']:
            no_train_count += 1
        if m['capabilities']['tools']:
            tools_count += 1
        for lv in m['thinking']['levels']:
            thinking_levels[lv] = thinking_levels.get(lv, 0) + 1
        for mod in m['architecture']['input_modalities']:
            input_modalities[mod] = input_modalities.get(mod, 0) + 1
        for mod in m['architecture']['output_modalities']:
            output_modalities[mod] = output_modalities.get(mod, 0) + 1

    sorted_providers = sorted(providers.items(), key=lambda kv: (-kv[1], kv[0]))
    sorted_levels = sorted(
        thinking_levels.items(),
        key=lambda kv: (EFFORT_ORDER.get(kv[0], 99), kv[0]),
    )
    return {
        'total_count': len(models),
        'free_count': free_count,
        'reasoning_count': reasoning_count,
        'multimodal_count': multimodal_count,
        'no_train_count': no_train_count,
        'tools_count': tools_count,
        'providers': [{'name': k, 'count': v} for k, v in sorted_providers],
        'thinking_levels': [
            {'name': k, 'label': THINKING_LEVEL_LABELS.get(k, k.title()), 'count': v}
            for k, v in sorted_levels
        ],
        'input_modalities': [
            {'name': k, 'count': v}
            for k, v in sorted(input_modalities.items(), key=lambda kv: (-kv[1], kv[0]))
        ],
        'output_modalities': [
            {'name': k, 'count': v}
            for k, v in sorted(output_modalities.items(), key=lambda kv: (-kv[1], kv[0]))
        ],
    }


def filter_and_sort_models(
    models: list[dict[str, Any]],
    params: dict[str, str],
) -> list[dict[str, Any]]:
    """Apply search query, facet filters, and sorting to normalized models."""
    q = (params.get('q') or '').strip().lower()
    provider = (params.get('provider') or '').strip().lower()
    pricing_tier = (params.get('pricing') or '').strip().lower()
    thinking_mode = (params.get('thinking') or '').strip().lower()
    thinking_level = (params.get('level') or '').strip().lower()
    modality = (params.get('modality') or '').strip().lower()
    capability = (params.get('capability') or '').strip().lower()
    privacy = (params.get('privacy') or '').strip().lower()
    min_ctx_raw = (params.get('min_ctx') or '').strip()
    sort_by = (params.get('sort') or 'featured').strip().lower()
    sort_dir = (params.get('dir') or 'asc').strip().lower()

    try:
        min_ctx = int(min_ctx_raw) if min_ctx_raw else 0
    except ValueError:
        min_ctx = 0

    filtered: list[dict[str, Any]] = []
    for m in models:
        if q:
            haystack = ' '.join([
                m['id'],
                m['name'],
                m['provider'],
                m['description_plain'],
                ' '.join(m['inference_provider_ids']),
                ' '.join(m['supported_parameters']),
            ]).lower()
            if not all(term in haystack for term in q.split()):
                continue

        if provider and m['provider'].lower() != provider:
            continue

        if pricing_tier == 'free' and not m['is_free']:
            continue
        elif pricing_tier == 'paid' and (m['is_free'] or m['pricing']['is_dynamic']):
            continue
        elif pricing_tier == 'dynamic' and not m['pricing']['is_dynamic']:
            continue
        elif pricing_tier == 'under1':
            p = m['pricing']['prompt_per_m']
            if p is None or p > 1.0 or m['pricing']['is_dynamic']:
                continue
        elif pricing_tier == 'under5':
            p = m['pricing']['prompt_per_m']
            if p is None or p > 5.0 or m['pricing']['is_dynamic']:
                continue

        if thinking_mode == 'yes' and not m['thinking']['supports_reasoning']:
            continue
        elif thinking_mode == 'no' and m['thinking']['supports_reasoning']:
            continue

        if thinking_level and thinking_level not in m['thinking']['levels']:
            continue

        if modality:
            if modality not in m['architecture']['input_modalities'] and modality not in m['architecture']['output_modalities']:
                continue

        if capability:
            if capability == 'tools' and not m['capabilities']['tools']:
                continue
            elif capability == 'structured_outputs' and not m['capabilities']['structured_outputs']:
                continue
            elif capability == 'web_search' and not m['capabilities']['web_search']:
                continue
            elif capability == 'logprobs' and not m['capabilities']['logprobs']:
                continue

        if privacy == 'no_train' and m['may_train_on_prompts']:
            continue
        elif privacy == 'moderated' and not m['is_moderated']:
            continue

        if min_ctx > 0 and m['context_length'] < min_ctx:
            continue

        filtered.append(m)

    reverse = sort_dir == 'desc'

    if sort_by == 'name':
        filtered.sort(key=lambda m: m['name'].lower(), reverse=reverse)
    elif sort_by == 'id':
        filtered.sort(key=lambda m: m['id'].lower(), reverse=reverse)
    elif sort_by == 'prompt_price':
        filtered.sort(
            key=lambda m: (
                1 if m['pricing']['prompt_per_m'] is None else 0,
                m['pricing']['prompt_per_m'] if m['pricing']['prompt_per_m'] is not None else float('inf'),
                m['name'].lower(),
            ),
            reverse=reverse,
        )
    elif sort_by == 'completion_price':
        filtered.sort(
            key=lambda m: (
                1 if m['pricing']['completion_per_m'] is None else 0,
                m['pricing']['completion_per_m'] if m['pricing']['completion_per_m'] is not None else float('inf'),
                m['name'].lower(),
            ),
            reverse=reverse,
        )
    elif sort_by == 'context':
        filtered.sort(key=lambda m: (m['context_length'], m['name'].lower()), reverse=reverse)
    elif sort_by == 'thinking':
        filtered.sort(
            key=lambda m: (m['thinking']['max_level_score'], len(m['thinking']['levels']), m['name'].lower()),
            reverse=reverse,
        )
    elif sort_by == 'bench':
        with_bench = [m for m in filtered if m['terminal_bench'] is not None]
        without_bench = [m for m in filtered if m['terminal_bench'] is None]
        with_bench.sort(
            key=lambda m: (m['terminal_bench']['score'], m['name'].lower()),
            reverse=reverse,
        )
        filtered = with_bench + without_bench
    elif sort_by == 'created':
        filtered.sort(key=lambda m: (m['created'], m['name'].lower()), reverse=reverse)
    else:
        # Featured order
        if reverse:
            filtered.reverse()

    return filtered


def export_models_csv(models: list[dict[str, Any]]) -> str:
    """Serialize normalized models to CSV."""
    buf = io.StringIO()
    writer = csv.writer(buf)
    writer.writerow([
        'id',
        'name',
        'provider',
        'prompt_usd_per_1m',
        'completion_usd_per_1m',
        'is_free',
        'is_dynamic_pricing',
        'context_length',
        'max_completion_tokens',
        'supports_reasoning',
        'thinking_levels',
        'input_modalities',
        'output_modalities',
        'tools',
        'structured_outputs',
        'may_train_on_prompts',
    ])
    for m in models:
        writer.writerow([
            m['id'],
            m['name'],
            m['provider'],
            m['pricing']['prompt_per_m'] if m['pricing']['prompt_per_m'] is not None else '',
            m['pricing']['completion_per_m'] if m['pricing']['completion_per_m'] is not None else '',
            m['is_free'],
            m['pricing']['is_dynamic'],
            m['context_length'],
            m['max_completion_tokens'],
            m['thinking']['supports_reasoning'],
            ','.join(m['thinking']['levels']),
            ','.join(m['architecture']['input_modalities']),
            ','.join(m['architecture']['output_modalities']),
            m['capabilities']['tools'],
            m['capabilities']['structured_outputs'],
            m['may_train_on_prompts'],
        ])
    return buf.getvalue()


def export_models_json(models: list[dict[str, Any]], *, raw: bool = False) -> str:
    """Serialize normalized or raw models to formatted JSON."""
    payload = [m['raw'] if raw else {k: v for k, v in m.items() if k != 'raw'} for m in models]
    return json.dumps(payload, indent=2)
