# Kilo Model Atlas

A Django dashboard for the [Kilo AI gateway](https://ai-gateway.kilo.ai/api/v1/models) model catalog: search, filter, sort, inspect and copy all 468 models across 67 providers.

## Run it

```powershell
uv sync
uv run python manage.py migrate
uv run python manage.py runserver 127.0.0.1:8000
```

The database seeds itself from the bundled snapshot (`data/models_snapshot.json`) on first request. Use the **Refresh** button (or `uv run python manage.py sync_models`) to pull the live gateway instead. `sync_models --file path.json` syncs from a local payload.

## What's in it

- **Search + filters** — free-text across name, id, provider and description; provider, reasoning capability/level, input modality, minimum context and free-only; seven sort orders. Filters update live via `fetch` + `history.replaceState` without a page reload, and fall back to normal links/forms without JavaScript.
- **Model rows** — per-row provider accent, context, per-million-token input/output pricing (variable pricing shown as *varies*), reasoning meter with supported levels, and input modalities.
- **Spec sheet dialog** — native `<dialog>` with a server-rendered panel per model: pricing table incl. cache/web-search/request/image rates, limits, capabilities, reasoning variants, benchmarks, safety flags and the full raw JSON payload. Deep-linkable with `#model=<id>`.
- **Copying** — per-row model ID, per-dialog raw JSON, and bulk copy of the current filtered result as JSON, CSV, Markdown table or newline-separated IDs. Also downloadable via `/export/?format=csv|json|markdown` with the same query parameters as the page.
- **Theming** — warm paper light theme and near-black dark theme driven by `light-dark()` and `color-scheme`, following `prefers-color-scheme` with a manual toggle persisted in `localStorage["atlas-theme"]`.
- **Responsive** — the table collapses into stacked cards through a container query; the dialog becomes a full-screen sheet on phones.
- **Keyboard** — `/` focuses search, `Esc` closes the dialog, visible focus rings, reduced-motion and forced-colors support.

## Layout

```
kilo_dashboard/           Django project (settings, urls)
catalog/
  models.py               ModelEntry + display/formatting helpers
  services.py             gateway fetch, snapshot load, normalize, sync
  views.py                index / panel / refresh / export / stats
  templates/catalog/      index, results partial, model panel partial
  management/commands/    sync_models
  templatetags/atlas.py   sort_url, compact, thousands
static/catalog/           fonts, CSS, JS, favicon
data/models_snapshot.json bundled snapshot of the gateway catalog
```

## Tests / checks

```powershell
uv run python manage.py check
uv run python manage.py sync_models --file data/models_snapshot.json
```

Endpoints: `/`, `/models/<id>/panel/`, `/api/stats/`, `/export/?format=csv|json|markdown`, `POST /refresh/`.
