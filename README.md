# Kilo Atlas

An editorial **model index for the Kilo AI Gateway**: search, filter, sort, compare and copy live model data in a Django dashboard. The page is a warm, paper-and-ink reading room for a technical catalog — Instrument Serif headlines, Manrope UI text, IBM Plex Mono data, one vermilion accent and fine rules instead of heavy chrome.

The index is fed by `GET https://ai-gateway.kilo.ai/api/v1/models`. At the time of writing the gateway returns **471 models across 67 providers**, including pricing, context windows, thinking ranges, capabilities and inference providers.

## Run it locally

Requires Python 3.12 and [uv](https://docs.astral.sh/uv/).

```sh
uv sync --locked
cp .env.example .env        # optional: adjust cache TTL or port settings
uv run python manage.py refresh_models   # optional warm-up; the dashboard also self-fetches
uv run python manage.py runserver
```

Open <http://127.0.0.1:8000/>. No API key, database migration or JavaScript build step is needed.

The first request fetches the gateway and writes a normalized snapshot to `var/cache/kilo-models.json`. Later requests reuse it for `KILO_CACHE_TTL_SECONDS` (default 300). If the gateway is temporarily unavailable, the last good snapshot is served with a visible warning; the page never silently hides stale data.

## What you can do

- **Search across the whole record** — names, IDs, providers, descriptions, capabilities, modalities, thinking levels, supported parameters, inference providers and routing candidates. Multi-word searches require every term to match.
- **Filter with intent** — provider (with a searchable provider picker), thinking level or mode, capabilities (vision, PDF, tool calling, structured output, audio/video, image generation, free), minimum context and maximum input/output price. Capability filters combine with AND; thinking levels match any chosen level.
- **Sort and switch layouts** — newest, name, context window, input price, output price, inference provider count or thinking range. Choose the dense table or the card grid; paginate at 12, 24 or 48 rows. Phones start in card layout.
- **Inspect a model dossier** — full pricing table with units (token prices per 1M; image/search/request prices per use), all published thinking levels, capabilities, modalities, parameters, inference providers, routing models, release/retirement dates, prompt-training and moderation flags.
- **Keep a watchlist** — star models in either layout, browse the watchlist scope, and undo removals from a toast.
- **Compare up to four models** — a tray collects picks; the comparison table marks the lowest input/output/cache price and the widest context, longest output and most inference providers. Remove, clear and undo from outside the dialog.
- **Take your notes** — per-model notes are private to this browser. Saving validates the 1,200-character limit; clearing a note can be undone immediately.
- **Save and manage views** — a saved view stores your search, filters, sort, scope and layout. Create, apply, rename and delete views; deleting asks for confirmation and offers an inline undo (not a toast hidden behind the modal).
- **Copy and export** — copy the visible page or all matching models as CSV or JSON, copy all matching IDs (one per line), copy a single model ID or full JSON from the dossier, or download a UTF-8 CSV with a BOM for Excel. CSV values that could be interpreted as spreadsheet formulas are neutralized with a leading apostrophe.
- **Refresh on demand** — the header button asks the server to force a fresh gateway snapshot (CSRF-protected). On failure your current rows stay in place with an inline error banner and a retry action.
- **Make it yours** — light/dark theme, layout, page size, last search/filters, watchlist, notes, comparison and saved views persist in `localStorage` (versioned and sanitized on every load). Filters, sort, page, size, layout and scope also live in the URL, so views are shareable and browser back/forward works.

### Keyboard and accessibility

- Press `/` or `Ctrl/⌘ K` outside a field to jump to search. `Esc` closes an open filter panel or dialog; in the search field it clears or blurs.
- Dialogs are native `<dialog>` elements with browser focus containment, `Esc` handling and focus return. Inline errors are linked with `aria-invalid`/`aria-describedby` only while invalid; the filter strip, results count and toasts announce changes.
- Table column headers are real buttons inside `<th scope="col">` with `aria-sort` on the active header only; sorting keeps focus on the activated header. The table wrapper is a keyboard-scrollable region.
- Toasts live in a manual popover region: they persist until dismissed or timed out, pause while hovered or focused, never take focus from your work, and move focus to the next notification or origin when dismissed while focused.
- Motion respects `prefers-reduced-motion`.

## Configuration

Settings load from real environment variables first; a local, git-ignored `.env` fills any gaps.

| Variable | Default | Purpose |
| --- | --- | --- |
| `DJANGO_DEBUG` | `0` | Set `1` for local development. Production fails closed without a secret. |
| `DJANGO_SECRET_KEY` | dev-only value when `DEBUG=1` | Required in production. |
| `DJANGO_ALLOWED_HOSTS` | `127.0.0.1,localhost` | Comma-separated hostnames. Add your real domain in production. |
| `DJANGO_CSRF_TRUSTED_ORIGINS` | empty | Comma-separated scheme + host origins for HTTPS form/refresh posts behind a domain. |
| `DJANGO_SECURE_SSL_REDIRECT` | `0` | Set `1` when TLS is terminated at your proxy. |
| `DJANGO_COOKIE_SECURE` | `1` when `DEBUG=0` | Secure CSRF cookie. |
| `DJANGO_TRUST_PROXY_SSL` | `0` | Set `1` only behind a proxy that sets `X-Forwarded-Proto`. |
| `DJANGO_SECURE_HSTS_SECONDS` | `0` | Enable HSTS once HTTPS is verified for the domain. |
| `KILO_API_URL` | `https://ai-gateway.kilo.ai/api/v1/models` | Upstream catalog URL. |
| `KILO_CACHE_TTL_SECONDS` | `300` | Freshness window for the shared snapshot. `0` always revalidates. |
| `KILO_FETCH_TIMEOUT_SECONDS` | `12` | Upstream socket timeout. |
| `KILO_CACHE_DIR` | `var/cache` | Writable persistent directory for the snapshot. |
| `KILO_MAX_RESPONSE_BYTES` | `15000000` | Hard cap on an upstream response body. |
| `KILO_ASSET_VERSION` | `20261218-02` | Cache-busting query value for the stylesheet/module. |
| `KILO_LOG_LEVEL` | `INFO` | Logger level for `catalog`. |

`.env` is for local convenience only; inject variables from your platform in production.

## Endpoints

| Route | Methods | Behavior |
| --- | --- | --- |
| `/` | `GET` | Server-rendered dashboard with the normalized snapshot embedded for first paint. `Cache-Control: no-store`, CSRF cookie. |
| `/api/models/` | `GET` | Normalized catalog JSON: `schema_version`, `fetched_at`, `source_url`, `models`, `summary`, `stale`, `error`. |
| `/api/models/refresh/` | `POST` | Force-refresh upstream. Requires the CSRF token from the page (`X-CSRFToken`). Returns `{ok: true, catalog}` or `{ok: false, error}` with status 502. |
| `/healthz/` | `GET` | Liveness JSON `{status: "ok", version}`. |

Refresh programmatically or from cron:

```sh
uv run python manage.py refresh_models
uv run python manage.py refresh_models --quiet
```

The command exits non-zero without erasing a good cache when the gateway cannot be reached.

## Production notes

- **Serve with Gunicorn** (Linux production; Windows developers should use `runserver`):

  ```sh
  export DJANGO_DEBUG=0
  export DJANGO_SECRET_KEY="$(uv run python -c 'import secrets; print(secrets.token_urlsafe(64))')"
  export DJANGO_ALLOWED_HOSTS="atlas.example.com"
  export DJANGO_CSRF_TRUSTED_ORIGINS="https://atlas.example.com"
  export DJANGO_SECURE_SSL_REDIRECT=1
  export DJANGO_TRUST_PROXY_SSL=1        # only if your proxy sets X-Forwarded-Proto
  export DJANGO_COOKIE_SECURE=1
  export DJANGO_SECURE_HSTS_SECONDS=31536000   # after confirming HTTPS
  export KILO_CACHE_DIR=/var/lib/kilo-atlas/cache
  uv sync --locked --no-dev
  uv run --no-sync python manage.py collectstatic --noinput
  uv run --no-sync gunicorn config.wsgi:application --bind 0.0.0.0:8000 --workers 2 --access-logfile -
  ```

- **Static files:** WhiteNoise serves collected assets with hashed manifest names (`collectstatic` is required in production). Fonts are self-hosted; the dashboard makes no third-party font or script requests.
- **Shared cache:** the snapshot is written to a temporary file and atomically replaced. In-process threads share a lock; multiple Gunicorn workers may each refresh once at TTL expiry, which is safe but means you can raise the TTL or use an external cron `refresh_models` against a shared cache directory for a single upstream fetch.
- **Reverse proxy:** terminate TLS in front of Gunicorn, forward `Host` and (if trusted) `X-Forwarded-Proto`, and keep the `csrftoken` cookie intact. `DJANGO_SECURE_SSL_REDIRECT` should stay `0` until the proxy sends the forwarded proto header.
- **No database required:** the catalog is a read-only projection of the gateway plus a file cache. SQLite is configured only so Django's standard commands work; no migrations are needed for the dashboard.
- **Privacy:** watchlists, notes, saved views and comparison picks stay in the browser's `localStorage`. Nothing is sent to a third party; the only outbound request is to the configured Kilo Gateway URL.

## Tests and checks

```sh
uv run python manage.py test catalog -v 1
uv run python manage.py check
```

The backend suite covers normalization (token vs per-use pricing, malformed records, thinking modes/levels, routing, aliases, free and variable pricing), TTL cache behavior, atomic writes, stale fallback, corrupt cache recovery, CSRF enforcement on refresh, endpoint responses and the management command. One concurrency stress test is currently skipped because it stalled the test runner; the lock's double-check path remains in the implementation.

## Project map

```text
config/                    settings, URLs, WSGI/ASGI entry points
catalog/services.py        gateway client, normalization, atomic snapshot cache
catalog/views.py           dashboard and JSON endpoints
catalog/tests.py           backend tests
catalog/management/commands/refresh_models.py
templates/catalog/         dashboard, icon sprite, dialogs
static/catalog/css/app.css design tokens + responsive UI
static/catalog/js/
  app.js                   state, events, dialogs, toasts, refresh, persistence
  catalog.js               normalization guards, query/filter/sort, URL + localStorage
  render-results.js        stats, filters, results table/cards, pagination, empty states
  render-dialogs.js        dossier, comparison table, saved views, tray
  export.js                CSV/JSON/ID serialization
  utils.js                 formatting, clipboard, download, icon helpers
  types.js                 shared JSDoc types
static/catalog/fonts/      self-hosted WOFF2 (Instrument Serif, Manrope, IBM Plex Mono)
```

## Data interpretation notes

- **Pricing:** token-priced fields (`prompt`, `completion`, `input_cache_read`, `input_cache_write`, `internal_reasoning`) are shown in USD per 1,000,000 tokens. Auxiliary fields (`image`, `web_search`, `request`) are absolute USD per use as published by the gateway. A negative sentinel (for example `-1` for variable auto-routers) is shown as `Variable`, not as a dollar amount, and is excluded when a max-price limit is active. Zero input and output prices mark a model as free.
- **Thinking level:** the gateway's `opencode.reasoning_options` and `opencode.variants` are normalized into named effort levels (`minimal`, `low`, `medium`, `high`, `xhigh`, `max`), named modes (`instant`, `thinking`), a basic reasoning flag, or no reasoning. The UI never invents a level the gateway did not publish; `None / off` appears only when the API offers that variant.
- **Aliases and providers:** IDs beginning with `~` are grouped under their parent lab (for example `~openai/...` → OpenAI) and tagged `Alias`; the original ID is always shown and copied verbatim. The alias target is listed in the dossier.
- **Freshness:** `is_new` reflects a 45-day window calculated when a snapshot is normalized; `fetched_at` and the source URL are included in JSON exports and the page header. Prices and availability are snapshots, not guarantees from the gateway operator.

This project is an independent dashboard over the public gateway catalog and is not affiliated with Kilo.
