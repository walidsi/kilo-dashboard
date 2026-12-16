from collections import Counter

from django.http import JsonResponse
from django.shortcuts import render

from .services import fetch_kilo_models


def _build_facets(models: list[dict]) -> dict:
    provider_counts = Counter(m['provider'] for m in models)
    thinking_level_counts = Counter()
    modality_counts = Counter()

    free_count = 0
    reasoning_count = 0
    tools_count = 0
    multimodal_count = 0

    for m in models:
        if m['pricing']['is_free']:
            free_count += 1
        if m['thinking']['supported']:
            reasoning_count += 1
            for lvl in m['thinking']['levels']:
                thinking_level_counts[lvl] += 1
        if m['capabilities']['tools']:
            tools_count += 1
        in_mods = m['modalities']['input']
        if any(mod != 'text' for mod in in_mods):
            multimodal_count += 1
        for mod in in_mods:
            modality_counts[mod] += 1

    providers = [
        {'name': name, 'count': count}
        for name, count in sorted(provider_counts.items(), key=lambda x: (-x[1], x[0]))
    ]
    thinking_levels = [
        {'name': name, 'count': count}
        for name, count in sorted(thinking_level_counts.items(), key=lambda x: (-x[1], x[0]))
    ]
    modalities = [
        {'name': name, 'count': count}
        for name, count in sorted(modality_counts.items(), key=lambda x: (-x[1], x[0]))
    ]

    return {
        'stats': {
            'total_models': len(models),
            'total_providers': len(provider_counts),
            'free_models': free_count,
            'reasoning_models': reasoning_count,
            'tools_models': tools_count,
            'multimodal_models': multimodal_count,
        },
        'providers': providers,
        'thinking_levels': thinking_levels,
        'modalities': modalities,
    }


def dashboard(request):
    force_refresh = request.GET.get('refresh') == '1'
    payload = fetch_kilo_models(force_refresh=force_refresh)
    models = payload['models']
    facets = _build_facets(models)

    context = {
        'models': models,
        'stats': facets['stats'],
        'providers': facets['providers'],
        'thinking_levels': facets['thinking_levels'],
        'modalities': facets['modalities'],
        'fetched_at': payload['fetched_at'],
        'from_cache': payload['from_cache'],
        'error': payload['error'],
    }
    return render(request, 'gateway/dashboard.html', context)


def api_models(request):
    force_refresh = request.GET.get('refresh') == '1'
    payload = fetch_kilo_models(force_refresh=force_refresh)
    models = payload['models']
    facets = _build_facets(models)
    return JsonResponse(
        {
            'models': models,
            'stats': facets['stats'],
            'providers': facets['providers'],
            'thinking_levels': facets['thinking_levels'],
            'modalities': facets['modalities'],
            'fetched_at': payload['fetched_at'],
            'from_cache': payload['from_cache'],
            'error': payload['error'],
        }
    )
