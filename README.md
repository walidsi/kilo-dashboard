# Kilo Model Index

A Django dashboard for the [Kilo AI gateway](https://ai-gateway.kilo.ai/api/v1/models)
model catalogue. It lists every model the gateway serves with pricing, context
window, thinking/reasoning levels, modalities, benchmarks and safety scores —
with search, filtering, sorting and copy-to-clipboard.

## Run it

```bash
uv sync
uv run python manage.py runserver
```

Then open <http://127.0.0.1:8000/>.

## What it does

- **Fetches** `https://ai-gateway.kilo.ai/api/v1/models` server-side and caches
  the normalized catalogue for 5 minutes (`KILO_CACHE_TTL`).
- **Normalizes** the OpenRouter-shaped payload: per-token price strings become
  USD per million tokens, `-1` prices become "variable", reasoning options are
  collapsed into a thinking level (`toggle`, `effort`, or both), and Enkrypt
  safety scores plus Terminal-Bench results are surfaced.
- **Searches** across name, id, vendor, description, parameters, providers and
  modalities. Multiple words are ANDed.
- **Filters** by vendor, thinking kind, and 13 capability chips (tools,
  reasoning, structured output, vision/audio/video/PDF input, image output,
  free tier, benchmarked, safety scored, retiring soon, auto-router).
- **Sorts** by any column header or the sort dropdown, including price, context
  and Terminal-Bench score.
- **Copies** the current view as TSV (spreadsheet-ready) or JSON, plus one-click
  copy of a single model id or its full JSON record.
- **Deep links**: the filter/sort/view state is mirrored into the URL.

## Endpoints

| Path | Purpose |
| --- | --- |
| `/` | The dashboard |
| `/api/models/` | Full normalized catalogue as JSON |
| `/api/models/<id>` | One model, e.g. `/api/models/anthropic/claude-opus-5.5` |
| `/api/refresh/` | POST — force a re-fetch from the gateway |

## Configuration

| Env var | Default | Meaning |
| --- | --- | --- |
| `KILO_MODELS_URL` | `https://ai-gateway.kilo.ai/api/v1/models` | Catalogue source |
| `KILO_CACHE_TTL` | `300` | Cache lifetime in seconds |
| `KILO_HTTP_TIMEOUT` | `20` | Upstream request timeout in seconds |
| `DJANGO_DEBUG` | `1` | Django debug mode |
| `DJANGO_SECRET_KEY` | dev key | Set this in production |

If the gateway is unreachable, the last cached catalogue is served with a
"showing cached data" banner rather than an empty page.

## Tests

```bash
uv run pytest -q
```

## Layout

```
kilo/            Django project (settings, urls, wsgi)
catalog/
  gateway.py     Fetch, cache and normalize the gateway payload
  views.py       Dashboard, JSON API, refresh
templates/catalog/
  base.html      Shell, fonts, dialog, toast
  dashboard.html Hero, filter console, table skeleton
static/
  css/app.css    Editorial "ledger" theme
  js/app.js      Search, filter, sort, copy, detail sheet
tests/           pytest suite for normalization and views
```
