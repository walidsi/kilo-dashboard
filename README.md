# Kilo Gateway — Model Explorer

A production-ready Django dashboard for the models published by the Kilo
gateway at `GET https://ai-gateway.kilo.ai/api/v1/models`.

Search, filter, sort, compare, favourite, annotate and copy/export any model —
with pricing, context limits, modalities, capabilities and thinking/reasoning
levels surfaced from the gateway payload (plus the untouched raw JSON).

## Run

Uses [uv](https://docs.astral.sh/uv/) for Python environment management
(never the system Python). Dependencies live in `pyproject.toml` / `uv.lock`.

```bash
uv sync
uv run python manage.py runserver
# open http://127.0.0.1:8000/
```

> On filesystems that don't permit symlinks (some worktrees/mounts — e.g. a
> VirtioFS share of a host folder, where `ln -s` returns "Operation not
> permitted"), point the environment elsewhere:
> `UV_PROJECT_ENVIRONMENT=~/.venvs/kilo-dashboard uv sync`.
>
> Note: `UV_PROJECT_ENVIRONMENT` is **not** set/exported globally — pass it
> inline on each command (`UV_PROJECT_ENVIRONMENT=~/.venvs/kilo-dashboard uv run python manage.py runserver`).
> The venv itself persists at that path between sessions.

No database or migrations are required — the catalogue is fetched live
server-side and cached in memory for 5 minutes (Refresh bypasses the cache).

## Configuration (environment)

| Variable | Default | Purpose |
|---|---|---|
| `KILO_MODELS_URL` | `https://ai-gateway.kilo.ai/api/v1/models` | Upstream endpoint to proxy |
| `KILO_API_KEY` | _(empty)_ | Sent as `Authorization: Bearer …` if your gateway requires auth |
| `KILO_MODELS_TTL_SECONDS` | `300` | In-memory cache TTL |
| `DJANGO_DEBUG` | `1` | Set `0` in production |
| `DJANGO_ALLOWED_HOSTS` | `*` | Comma-separated hosts |
| `DJANGO_SECRET_KEY` | dev placeholder | **Set a real secret in production** |

For production serving use gunicorn/any WSGI server plus `collectstatic`
(e.g. `gunicorn kilo_project.wsgi --bind 0.0.0.0:8000`). It also ships an
ASGI entry point (`kilo_project.asgi`).

## Design notes

**Resilience first.** The upstream shape is provider-controlled, so
`dashboard/services.py` normalises defensively: OpenAI-style `{data: [...]}`,
`{models: [...]}`, bare lists, `pricing`/`cost` containers or flat keys,
per-token vs per-1M pricing heuristics, `"200k"` context strings, nested
`limits{}`/`capabilities{}`, thinking as bool/list/dict, provider inference
from `owned_by` or the model-id brand prefix… It also handles the live Kilo
shape specifically: per-token string pricing with `"-1"` = variable
(auto-routed) pricing, `input_cache_read` cache pricing, `top_provider`
limits, `supported_parameters[]` capabilities, and thinking levels from
`opencode.reasoning_options[]` (effort lists and on/off toggles) — plus
`isFree`, `mayTrainOnYourPrompts`, `retires_on`, `alias_target` and
auto-routing candidate lists. Anything unrecognised is kept
in each model's `raw` payload and shown in the inspector drawer.

If the gateway is unreachable the API degrades in order:
live cache → stale cache → clearly-labelled bundled sample data, with the
error surfaced in the UI banner (`meta.source` is `live` / `cache-stale` /
`sample` on `GET /api/models/`).

**Frontend** is dependency-free vanilla JS + CSS (no build step, works
offline): card/table views, instant search (`/`), provider/capability/
pricing/context filters, six sorts, active-filter chips, favourites, private
per-model notes (localStorage), 2–4 model comparison, copy id/name/JSON/
cURL/Python snippets, CSV/JSON/Markdown export of the filtered set,
light/dark themes, skeleton loading, empty/error states, toasts with undo,
and filter state mirrored into the URL for shareable views.

## API

| Route | Description |
|---|---|
| `GET /` | Dashboard |
| `GET /api/models/` | Normalised models + meta (`?refresh=1` bypasses cache) |
| `GET /api/health/` | `{"status": "ok", "source": …, "count": …}` |

## Tests

```bash
uv run python manage.py test
```
