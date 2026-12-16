# Kilo Gateway Explorer

A Django dashboard for the [Kilo AI gateway](https://ai-gateway.kilo.ai/api/v1/models) model catalogue. It
syncs all models into a local database and gives you a fast, filterable view of
pricing, context windows, reasoning/thinking levels, modalities and benchmarks —
with one-click copy and CSV/JSON export.

## Features

- **Full catalogue** — pulls every model from `GET https://ai-gateway.kilo.ai/api/v1/models` (465 at the time of writing).
- **Search** — name, model ID, provider or description, with debounced auto-submit.
- **Filters** — provider, free tier, reasoning, vision, tool support, thinking level, minimum context and maximum input price.
- **Sorting** — name, provider, price (in/out), context size and recency.
- **Model detail drawer** — description, all six pricing dimensions, specs, thinking variants, modalities, supported parameters and safety/benchmark scores.
- **Copy & export** — copy a single model ID or JSON, or export the current filtered result set as JSON, CSV, a Markdown table or a newline list of IDs.
- **Live sync** — refresh from the gateway with the *Sync gateway* button or the `sync_models` command.
- **Resilient data model** — prices normalised to USD per 1M tokens, `-1` (variable pricing) handled, retired models removed on sync, and the raw payload retained.
- **Offline friendly** — everything is served from SQLite; the dashboard keeps working if the gateway is unreachable.

## Quick start

```bash
cd kilo-dashboard
uv venv .venv
uv pip install --python .venv/bin/python -r requirements.txt

.venv/bin/python manage.py migrate
.venv/bin/python manage.py sync_models       # populate from the gateway
.venv/bin/python manage.py runserver
```

Open <http://127.0.0.1:8000/>.

To refresh later, click **Sync gateway** in the header or run:

```bash
.venv/bin/python manage.py sync_models
```

The sync is idempotent: models are upserted by ID and models that disappeared
from the upstream catalogue are deleted. Schedule it with cron for a fresh view.

## Routes

| Route | Purpose |
| --- | --- |
| `/` | Dashboard (server-side Django filtering, client-side copy/detail UX) |
| `/api/models/` | JSON API of the filtered catalogue — accepts the same query parameters as `/` |
| `/sync/` | `POST` endpoint used by the sync button |
| `/admin/` | Django admin for the cached catalogue |

Example API calls:

```bash
curl 'http://127.0.0.1:8000/api/models/?free=1&sort=price_in'
curl 'http://127.0.0.1:8000/api/models/?q=claude&reasoning=1'
```

Supported query parameters: `q`, `provider`, `free`, `reasoning`, `vision`,
`tools`, `thinking`, `modality`, `max_price`, `min_context`, `sort`.

Sort values: `provider`, `name`, `-name`, `price_in`, `-price_in`, `price_out`,
`-price_out`, `context`, `-context`, `newest`.

## How the data is normalised

The gateway payload is verbose and uses per-token string prices, so the sync
layer (`catalog/services.py`) derives queryable fields:

- `prompt_price`, `completion_price`, `cache_read_price`, `cache_write_price` —
  **USD per 1M tokens**, converted from the upstream per-token strings. A price
  of `-1` (variable/auto) becomes `NULL`; `0` becomes free.
- `request_price`, `web_search_price` — USD per request, kept in their native
  unit (they are not token prices).
- `thinking_levels` — ordered reasoning efforts extracted from
  `opencode.variants[].reasoning.effort` (e.g. `low`, `medium`, `high`, `xhigh`,
  `max`). Models with unconfigurable reasoning get `["reasoning"]`.
- `provider` / provider label — derived from the model ID prefix.
- `input_modalities`, `output_modalities`, `supported_parameters`, `tokenizer`.
- `benchmarks` — TerminalBench and Enkrypt safety scores when present.
- `raw` — the original JSON object, kept for forward compatibility.

## Project layout

```
kilo_dashboard/            Django project (settings, URLs, WSGI/ASGI)
catalog/
  models.py                ModelEntry schema + display helpers
  services.py              Fetching, normalisation, sync/upsert logic
  views.py                 Dashboard, JSON API and sync views
  templates/catalog/       Server-rendered dashboard
  static/catalog/          Design system + interaction JS (no CDN dependencies)
  management/commands/     `sync_models`
  tests.py                 15 tests for normalisation, sync and views
```

## Tests

```bash
.venv/bin/python manage.py test
```

## Configuration

| Environment variable | Default | Description |
| --- | --- | --- |
| `DJANGO_SECRET_KEY` | dev key | Set a real secret in production |
| `DJANGO_DEBUG` | `1` | Set `0` in production |
| `DJANGO_ALLOWED_HOSTS` | `*` | Comma-separated allowed hosts |
| `DJANGO_CSRF_TRUSTED_ORIGINS` | empty | Comma-separated HTTPS origins |
| `KILO_MODELS_URL` | gateway URL | Override the models endpoint |
| `KILO_FETCH_TIMEOUT` | `20` | Upstream timeout in seconds |

> **Note:** the sync endpoint and admin are unauthenticated by default. Keep the
> dashboard on a trusted network, or add authentication before exposing it.

For a small production deployment, run behind Gunicorn and serve static files
with WhiteNoise or your reverse proxy:

```bash
uv pip install gunicorn whitenoise
python manage.py collectstatic --noinput
gunicorn kilo_dashboard.wsgi:application --bind 0.0.0.0:8000
```
