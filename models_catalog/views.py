"""Views for the Kilo AI Gateway model catalog dashboard and JSON/export APIs."""

from __future__ import annotations

from django.http import HttpRequest, HttpResponse, JsonResponse
from django.shortcuts import render
from django.views.decorators.http import require_GET, require_POST

from .services import (
    compute_facets,
    export_models_csv,
    export_models_json,
    fetch_kilo_models,
    filter_and_sort_models,
)

FILTER_KEYS = (
    'q',
    'provider',
    'pricing',
    'thinking',
    'level',
    'modality',
    'capability',
    'privacy',
    'min_ctx',
    'sort',
    'dir',
)


def _extract_filter_params(request: HttpRequest) -> dict[str, str]:
    return {key: request.GET.get(key, '') for key in FILTER_KEYS}


@require_GET
def dashboard(request: HttpRequest) -> HttpResponse:
    """Render the interactive Kilo AI Gateway models dashboard."""
    force_refresh = request.GET.get('refresh') == '1'
    catalog = fetch_kilo_models(force_refresh=force_refresh)
    all_models = catalog['models']
    filter_params = _extract_filter_params(request)
    filtered_models = filter_and_sort_models(all_models, filter_params)
    facets = compute_facets(all_models)

    context = {
        'catalog': catalog,
        'facets': facets,
        'models': filtered_models,
        'all_models_payload': all_models,
        'initial_filters': filter_params,
        'initial_view': request.GET.get('view', 'table'),
    }
    return render(request, 'models_catalog/dashboard.html', context)


@require_GET
def api_models(request: HttpRequest) -> JsonResponse:
    """Return normalized, filtered, and sorted models plus catalog facets as JSON."""
    force_refresh = request.GET.get('refresh') == '1'
    include_raw = request.GET.get('include_raw') == '1'
    catalog = fetch_kilo_models(force_refresh=force_refresh)
    all_models = catalog['models']
    filter_params = _extract_filter_params(request)
    filtered = filter_and_sort_models(all_models, filter_params)

    serialized = [
        m if include_raw else {k: v for k, v in m.items() if k != 'raw'}
        for m in filtered
    ]
    return JsonResponse({
        'status': catalog['status'],
        'error': catalog['error'],
        'fetched_at': catalog['fetched_at'],
        'cache_hit': catalog['cache_hit'],
        'source_url': catalog['source_url'],
        'total_count': len(all_models),
        'filtered_count': len(filtered),
        'facets': compute_facets(all_models),
        'models': serialized,
    })


@require_POST
def api_refresh(request: HttpRequest) -> JsonResponse:
    """Force-refresh the cached Kilo AI Gateway model catalog."""
    catalog = fetch_kilo_models(force_refresh=True)
    all_models = catalog['models']
    return JsonResponse({
        'status': catalog['status'],
        'error': catalog['error'],
        'fetched_at': catalog['fetched_at'],
        'cache_hit': catalog['cache_hit'],
        'total_count': len(all_models),
        'facets': compute_facets(all_models),
        'models': all_models,
    })


@require_GET
def api_export(request: HttpRequest) -> HttpResponse:
    """Export filtered models as CSV or JSON download."""
    fmt = request.GET.get('format', 'json').lower()
    raw = request.GET.get('raw') == '1'
    catalog = fetch_kilo_models()
    filtered = filter_and_sort_models(catalog['models'], _extract_filter_params(request))

    if fmt == 'csv':
        content = export_models_csv(filtered)
        resp = HttpResponse(content, content_type='text/csv; charset=utf-8')
        resp['Content-Disposition'] = 'attachment; filename="kilo-models.csv"'
        return resp

    content = export_models_json(filtered, raw=raw)
    resp = HttpResponse(content, content_type='application/json; charset=utf-8')
    resp['Content-Disposition'] = 'attachment; filename="kilo-models.json"'
    return resp
