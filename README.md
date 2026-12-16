# Kilo Model Atlas

A Django dashboard for browsing the 470+ models served by the
[Kilo AI Gateway](https://ai-gateway.kilo.ai/api/v1/models). It turns the raw
gateway JSON into a searchable, sortable, copyable model catalog.

## Run it

```bash
uv sync
uv run python manage.py runserver
```

Open <http://127.0.0.1:8000/>. No database or migrations are required.

## What it does

- **Live snapshot** — fetches `GET /api/v1/models` with the standard library,
  caches it in `.cache/gateway-models.json` for one hour, and falls back to the
  last good snapshot if the gateway is unreachable. The refresh button in the
  header forces a new fetch.
- **Search & filters** — full-text search over name, ID, provider and
  description, plus provider, input modality, thinking-level, free-only,
  reasoning and tools filters.
- **Sorting** — click any table header (or use the sort dropdown) to reorder
  by name, price, context or parameter count.
- **Comparison mode** — mark up to four models with the Compare button and open
  a side-by-side grid. Best values (lowest price, largest context, highest score)
  are highlighted, and the comparison can be copied as Markdown or JSON.
- **Shareable views** — search, filters, sorting and the current comparison are
  synced into the URL, so any view can be bookmarked or sent to someone.
- **Copying** — per-row copy of model IDs, bulk copy of the *currently filtered*
  rows as JSON, CSV or Markdown, and copy-as-JSON from the full record dialog.
- **Full records** — click a model name or "Full record" to see every pricing
  field, supported parameters, safety scores, benchmark results and
  auto-routing pool.
- **Theme** — dark by default, with a light theme toggle and system-preference
  detection.

## Endpoints

| Path | Description |
| --- | --- |
| `/` | Dashboard UI |
| `/refresh/` | Force a gateway refresh (POST) |
| `/api/models/` | Normalized catalog as JSON |

## Layout

```
config/                 Django settings and URLs
dashboard/services.py   Gateway fetch, cache and normalization
dashboard/views.py      Dashboard, refresh and JSON API views
templates/dashboard/    Page skeleton and partials
static/dashboard/       app.css and app.js
```

The secret key and `ALLOWED_HOSTS` are set for local development only; change
them before deploying.
