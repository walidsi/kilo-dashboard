import logging

from django.shortcuts import render

from .services import ModelCatalogError, get_model_catalog


logger = logging.getLogger(__name__)


def _display_model(model, index):
    architecture = model.get("architecture") or {}
    if not isinstance(architecture, dict):
        architecture = {}

    provider = model.get("top_provider") or {}
    if not isinstance(provider, dict):
        provider = {}

    pricing = model.get("pricing") or {}
    if not isinstance(pricing, dict):
        pricing = {}

    supported_parameters = model.get("supported_parameters") or []
    if not isinstance(supported_parameters, list):
        supported_parameters = []

    model_id = model["id"]
    return {
        "index": index,
        "id": model_id,
        "name": model.get("name") or model_id,
        "description": model.get("description") or "",
        "provider": model_id.split("/", 1)[0],
        "input_modalities": architecture.get("input_modalities") or [],
        "output_modalities": architecture.get("output_modalities") or [],
        "context_length": model.get("context_length") or provider.get("context_length"),
        "input_rate": pricing.get("prompt"),
        "output_rate": pricing.get("completion"),
        "supports_reasoning": any(
            "reasoning" in parameter.lower()
            for parameter in supported_parameters
            if isinstance(parameter, str)
        ),
    }


def dashboard(request):
    error = ""
    models = []
    fetched_at = None
    force_refresh = request.GET.get("refresh") == "1"

    try:
        catalog = get_model_catalog(force_refresh=force_refresh)
        models = catalog["models"]
        fetched_at = catalog["fetched_at"]
    except ModelCatalogError as exception:
        logger.error("Unable to load the Kilo model catalog: %s", exception)
        error = str(exception)

    display_models = [_display_model(model, index) for index, model in enumerate(models)]
    context = {
        "error": error,
        "display_models": display_models,
        "models": models,
        "fetched_at": fetched_at,
        "reasoning_count": sum(model["supports_reasoning"] for model in display_models),
        "free_count": sum(model.get("isFree") is True for model in models),
    }
    return render(request, "catalog/index.html", context)
