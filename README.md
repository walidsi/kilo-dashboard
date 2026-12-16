# Kilo Model Atlas

A Django dashboard for exploring the live [Kilo AI gateway model catalog](https://ai-gateway.kilo.ai/api/v1/models).

## Features

- Live model sync with a five-minute cache and last-good-snapshot fallback.
- Search across names, IDs, providers, descriptions, modalities, and parameters.
- Filter by provider, thinking level, prompt price, context window, and capabilities.
- Sort by gateway order, name, price, context, or release date.
- Copy individual model IDs, filtered ID lists, CSV, or JSON.
- Inspect full pricing, thinking variants, modalities, parameters, and routing details.
- Shareable filter URLs, keyboard search (`/`), responsive layout, and accessible copy/dialog states.

## Run locally

```bash
uv sync
uv run python manage.py runserver
```

Open <http://127.0.0.1:8000/>. If port 8000 is occupied, pass another port, for example `uv run python manage.py runserver 8765`.

## Useful endpoints

- `GET /` — dashboard
- `GET /api/models/` — normalized model catalog and summary stats
- `POST /api/refresh/` — force a gateway refresh (CSRF protected)

## Test

```bash
uv run python manage.py test
```