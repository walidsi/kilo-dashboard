# Kilo Gateway Model Catalog

A Django dashboard for browsing the public [Kilo Gateway models API](https://ai-gateway.kilo.ai/api/v1/models). It needs no API key, database, or frontend build step.

## Run locally

With `uv` installed:

```sh
uv sync --locked
uv run --locked python manage.py runserver
```

Open <http://127.0.0.1:8000/>. Use `runserver 127.0.0.1:18787` if port 8000 is already in use.

```sh
uv run --locked python manage.py check
uv run --locked python manage.py test
```

## Using the catalog

- Search by model name or ID, then narrow results by provider, capability, or the Free and Saved views. Sort by context, price, or name. Press `/` to focus search.
- Open a model for modality, context, maximum output, thinking options, supported parameters, and detailed pricing. Token prices are converted to USD per million tokens; routing models may show variable prices.
- Copy a model ID, the model’s normalized JSON, or every matching result as spreadsheet-friendly tab-separated data. Model JSON uses per-million token prices and per-event prices for requests, images, and web searches.
- Search, filters, sorting, and the current page are encoded in the URL. Favorites and editable notes are private to the current browser profile. Deleted notes can be undone in the tab until another note is deleted or the page closes.

## Deploy

The bundled settings are for local development. Deploy behind HTTPS with a production WSGI server serving `catalog.wsgi:application`. Supply your deployment’s `DJANGO_SETTINGS_MODULE` before loading that entry point. Use a deployment settings module derived from `catalog.settings` with `DEBUG = False`, a unique `SECRET_KEY` supplied by your normal secret-management system, and `ALLOWED_HOSTS` set to your public domain. Configure Django’s HTTPS/proxy settings for the actual TLS termination in use.

Run `uv run --locked python manage.py check --deploy --settings=<deployment_settings>` and `uv run --locked python manage.py collectstatic --noinput --settings=<deployment_settings>`. Serve the resulting `staticfiles/` directory at `/static/` via your reverse proxy or static host.

The server fetches the gateway with a timeout, shares a fresh snapshot for five minutes within each worker, and serves the last successful snapshot for up to 24 hours if a refresh fails. An unavailable gateway with no usable snapshot returns HTTP 503. Snapshots are in memory and are lost when the worker restarts.
