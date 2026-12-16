# Kilo Index

A Django dashboard for browsing the models exposed by the Kilo Gateway models API.

## Run locally

```powershell
uv sync
uv run --locked python manage.py runserver
```

Open `http://127.0.0.1:8000/`. The dashboard fetches the catalog server-side and caches successful responses for five minutes. Use **Refresh data** to bypass the cache and fetch a fresh response.

## Catalog features

- Search model names, IDs, descriptions, providers, modalities, and supported parameters.
- Filter by provider, pricing, input modality, and reasoning support.
- Sort the catalog and inspect the complete API record for any model.
- Copy an individual model ID or the currently filtered models as JSON.

Rates and capability metadata are displayed as returned by the API. The observed response does not provide a dedicated thinking-level field; reasoning support is inferred from supported reasoning parameters.

## Configuration

- `KILO_GATEWAY_MODELS_URL`: override the upstream models endpoint.
- `DJANGO_SECRET_KEY`: set a private secret key outside local development.
- `DJANGO_DEBUG`: set to `false` outside local development.
- `DJANGO_ALLOWED_HOSTS`: comma-separated allowed host names.
