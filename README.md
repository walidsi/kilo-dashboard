# Kilo Atlas

A production-ready Django dashboard for exploring every model behind the [Kilo AI Gateway](https://ai-gateway.kilo.ai/api/v1/models). Kilo Atlas turns the raw OpenRouter-shaped catalog into a calm, searchable reference: pricing per 1M tokens or per request, context windows, thinking levels and variant toggles, capabilities, routing metadata, and side-by-side comparison.

The UI is server-rendered shell plus a small, dependency-free vanilla JavaScript app and hand-written CSS. There is no frontend build step.

## Highlights

- **Search, filter, and sort** across 460+ models. Search matches name, ID, provider, description, tokenizer, alias target, routing pool, modalities, and supported parameters. Facets cover provider, pricing mode, capabilities, input modalities, thinking effort levels, and minimum context window; facet counts exclude their own dimension so you can see what a choice would add.
- **Grid and table layouts** with pagination ("Show more"). The table view is a compact 25-row ledger; the grid shows 18 rich model cards per page.
- **Copy and export**: copy a model ID, copy a model's JSON, copy filtered JSON, copy visible IDs, or download JSON/CSV. CSV exports are BOM-prefixed for Excel and guard against spreadsheet formula injection.
- **Model dossier drawer** with overview, full pricing rate grid, thinking effort ladder and toggles, capability matrix, supported parameters, routing and inference provider metadata, benchmark signals, and per-request limits. Deep-linkable via `#model=<encoded id>`.
- **Comparison tray** for up to four models, with a sticky-column table that highlights best values (lowest input/output/request price, largest context and output, most inference providers).
- **Saved library**: star models to keep them in `localStorage`; "Favorites only" filters the grid. Removing a favorite is undoable, and clearing the whole library asks for confirmation before applying (with an Undo toast afterwards).
- **Responsive**: sticky filter sidebar on desktop, off-canvas filter sheet with scrim on small screens, bottom-sheet model dossier on mobile, stacked compare tray.
- **Accessible and resilient**: native `<dialog>` elements with focus restoration, live-region announcements, focus preservation across re-renders, visible focus rings, forced-colors support, reduced-motion handling, loading skeletons, empty/search-empty states, stale-catalog banner, and an error panel with retry.
- **Light and dark themes** that follow saved preference or system color scheme, with no flash of the wrong theme on load.

## Quick start

Requires Python 3.12+ and [uv](https://docs.astral.sh/uv/).

```bash
uv sync
uv run python manage.py runserver
```

Open <http://127.0.0.1:8000/>. The first request reads the gateway and writes a snapshot to `.cache/kilo-models.json`; later requests inside the cache TTL are served from memory or that snapshot. If the gateway is unreachable but a snapshot exists, the dashboard keeps working and flags the catalog as stale.

No database migrations are needed: the app does not define models.

## Tests and checks

```bash
uv run python manage.py check
uv run python manage.py test catalog
```

The suite covers pricing normalization (token, request, variable routing, free), thinking-level and variant extraction, modality fallbacks, provider deduplication, snapshot persistence and reload, stale serving with retry cooldown, recovery after failure, corrupt snapshot handling, index embedding, API responses, CSRF rejection on refresh, and health checks. Tests use injected fetchers and stub services; they never contact the gateway.

Client-side checks used during development:

- `node --check catalog/static/catalog/js/app.js`
- Headless Edge DOM dump against a running server (verifies live cards, status, and error/empty states)
- A DevTools-protocol interaction pass covering search, facets, chips, sorting, table view, favorites with undo, the dossier drawer, comparison flows, export menu, theme toggle, confirmation/undo, empty state, and the mobile filter sheet.

## Configuration

Defaults live in `kilo_atlas/settings.py`:

| Setting | Default | Purpose |
| --- | --- | --- |
| `KILO_GATEWAY_URL` | `https://ai-gateway.kilo.ai/api/v1/models` | Upstream catalog endpoint |
| `KILO_CACHE_TTL_SECONDS` | `300` | How long a fetched catalog is considered fresh |
| `KILO_RETRY_COOLDOWN_SECONDS` | `20` | After a failed refresh, reuse the stale snapshot for this long before trying again |
| `KILO_FETCH_TIMEOUT_SECONDS` | `20` | Gateway request timeout |
| `KILO_MAX_RESPONSE_BYTES` | `16 MiB` | Upper bound on the gateway response size |
| `KILO_SNAPSHOT_PATH` | `.cache/kilo-models.json` | On-disk snapshot for restarts and stale fallback |
| `ASSET_VERSION` | `1.0.1` | Cache-busting query string for CSS/JS |

For local or deployed overrides, create `kilo_atlas/local_settings.py` (gitignored) and assign any settings you need; it is imported at the bottom of `kilo_atlas/settings.py`:

```python
# kilo_atlas/local_settings.py
import os

SECRET_KEY = os.environ["DJANGO_SECRET_KEY"]
DEBUG = False
ALLOWED_HOSTS = ["atlas.example.com"]
CSRF_TRUSTED_ORIGINS = ["https://atlas.example.com"]
```

## HTTP API

| Method | Path | Description |
| --- | --- | --- |
| `GET` | `/` | Dashboard shell with the current catalog embedded as JSON (`#initial-catalog`) |
| `GET` | `/api/models/` | Current catalog payload: `ok`, `count`, `models`, `fetched_at`, `generated_at`, `source`, `stale`, `warning`, `gateway`. Returns `503` JSON if no catalog or snapshot is available. |
| `POST` | `/api/models/refresh/` | Forces a gateway refresh. Requires the `X-CSRFToken` header (read from `<meta name="csrf-token">`). Returns `502` JSON if the refresh fails and no snapshot exists; otherwise returns the refreshed payload, or a stale payload with `stale: true` and a `warning` when a snapshot exists. |
| `GET` | `/healthz/` | Lightweight health payload: `status`, `service`, `cached_models`, `snapshot_fetched_at`. Never contacts the gateway. |

API responses send `Cache-Control: no-store, max-age=0` and `X-Content-Type-Options: nosniff`. CSRF failures on the refresh endpoint return a JSON `403` body instead of an HTML error page.

Each normalized model carries: `id`, `name`, `short_name`, `description`, `provider_slug`, `provider_name`, `created`/`created_ts`, `context_length`, `max_output_tokens`, `input_modalities`, `output_modalities`, `tokenizer`, `pricing` (`prompt`, `completion`, `cache_read`, `cache_write`, `internal_reasoning`, `image` per 1M tokens; `request`, `web_search` per unit; raw `discount`), `pricing_mode` (`free`, `paid`, `variable`), `pricing_basis` (`free`, `tokens`, `request`, `variable`), `capabilities`, `reasoning`, `thinking_levels`, `thinking_toggles`, `supported_parameters`, `inference_providers`, `provider_count`, moderation/training flags, `retirement_date`, `expiration_date`, `retires_on`, alias/routing fields (`alias_target`, `is_alias`, `auto_routing_models`, `is_router`, `canonical_slug`), `signals`, `default_parameters`, `per_request_limits`, and `index`.

Pricing conventions from the gateway:

- Token prices arrive as USD per token and are converted to USD per 1M tokens.
- Negative sentinel values (`-1`) mean the gateway routes dynamically; these models are marked `variable` and no negative price is shown.
- Models flagged `isFree` or priced entirely at zero are `free`.
- Non-token models billed per request are `paid` with `pricing_basis: "request"`.

## Deploying

1. Set `DEBUG = False`, a real `SECRET_KEY`, `ALLOWED_HOSTS`, and `CSRF_TRUSTED_ORIGINS` in `kilo_atlas/local_settings.py`.
2. Run `uv run python manage.py collectstatic --noinput` and serve `staticfiles/` from your web server or CDN.
3. Serve the app with a WSGI or ASGI server, e.g. `uv run gunicorn kilo_atlas.wsgi:application` (install gunicorn/uvicorn in your environment).
4. Mount a writable directory for `KILO_SNAPSHOT_PATH` if you want the stale snapshot shared between restarts or instances. The writer uses a temporary file plus `os.replace`, so concurrent readers never observe a partial snapshot.
5. Keep `POST /api/models/refresh/` behind the app's CSRF protection; the page's meta token is what the refresh button uses.

## Project layout

```text
kilo_atlas/                    Django project (settings, urls, wsgi/asgi)
catalog/
  services.py                  Fetching, normalization, snapshot cache, stale fallback
  views.py                     Index, JSON API, refresh, healthz, CSRF failure handler
  tests.py                     Normalization, cache service, and view tests
  templates/catalog/
    index.html                 Page shell, toolbar, hero, tray, state panels
    partials/icons.html        Inline SVG symbol sprite
    partials/filters.html      Filter sidebar / mobile off-canvas structure
    partials/dialogs.html      Model dossier, comparison, confirmation dialogs
  static/catalog/
    css/app.css                Design tokens, light/dark themes, layout, components
    js/app.js                  State, filtering, rendering, dialogs, export, shortcuts
    favicon.svg
```

## Client behavior notes

- Persisted UI state uses one `localStorage` key, `kilo-atlas:v1`: search, filters, sort, view, theme, favorites, comparison selection, and recently viewed models (max 6). Pagination depth is intentionally not persisted. Stored data is sanitized against the current catalog on load and after every refresh.
- The initial theme is applied by a tiny inline script before CSS loads to avoid a flash; the main script takes over afterwards.
- Destructive/removal actions use a confirmation `<dialog>` where appropriate (clear library) or an Undo toast (favorite removal, library clear). Toasts and live announcements inside an open modal are moved into the top-layer dialog so they are visible and announced.
- Native `<dialog>` is opened with `showModal()`. Light dismiss relies on `closedby="any"` where supported, with a click-outside fallback for browsers that do not implement `closedBy`.
- Clipboard copy prefers `navigator.clipboard` in secure contexts and falls back to a hidden textarea plus `execCommand("copy")`; if both are blocked, an error toast explains what happened instead of failing silently.
- Keyboard shortcuts: `/` or `Ctrl/Cmd+K` focuses search when no dialog is open and you are not typing in a field; `Esc` closes the export menu or mobile filter sheet (and natively closes dialogs); arrow keys navigate the export menu.
