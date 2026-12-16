import json
import logging
from urllib.error import HTTPError, URLError
from urllib.request import Request, urlopen

from django.conf import settings
from django.core.cache import cache
from django.utils import timezone


logger = logging.getLogger(__name__)

MODELS_CACHE_KEY = "kilo_gateway_models_v1"
CACHE_TTL_SECONDS = 300
DEFAULT_MODELS_URL = "https://ai-gateway.kilo.ai/api/v1/models"


class ModelCatalogError(Exception):
    pass


def _read_gateway_models():
    url = getattr(settings, "KILO_GATEWAY_MODELS_URL", DEFAULT_MODELS_URL)
    request = Request(url, headers={"Accept": "application/json"})

    try:
        with urlopen(request, timeout=15) as response:
            if response.status != 200:
                raise ModelCatalogError(f"The model service returned HTTP {response.status}.")
            payload = json.loads(response.read().decode("utf-8"))
    except HTTPError as error:
        raise ModelCatalogError(f"The model service returned HTTP {error.code}.") from error
    except URLError as error:
        raise ModelCatalogError(f"The model service could not be reached: {error.reason}.") from error
    except TimeoutError as error:
        raise ModelCatalogError("The model service did not respond before the request timed out.") from error
    except UnicodeDecodeError as error:
        raise ModelCatalogError("The model service returned a response that was not valid UTF-8.") from error
    except json.JSONDecodeError as error:
        raise ModelCatalogError("The model service returned invalid JSON.") from error

    if not isinstance(payload, dict) or not isinstance(payload.get("data"), list):
        raise ModelCatalogError("The model service response did not contain a data list.")

    models = []
    for index, model in enumerate(payload["data"]):
        if not isinstance(model, dict) or not isinstance(model.get("id"), str) or not model["id"].strip():
            logger.warning("Skipping malformed model record at response index %d.", index)
            continue
        models.append(model)

    if payload["data"] and not models:
        raise ModelCatalogError("The model service returned no usable model records.")

    return models


def get_model_catalog(force_refresh=False):
    if not force_refresh:
        cached_catalog = cache.get(MODELS_CACHE_KEY)
        if cached_catalog is not None:
            return cached_catalog

    catalog = {
        "models": _read_gateway_models(),
        "fetched_at": timezone.now(),
    }
    cache.set(MODELS_CACHE_KEY, catalog, CACHE_TTL_SECONDS)
    return catalog
