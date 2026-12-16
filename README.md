# Kilo Gateway — Model Catalog

**Author:** Walid

A Django dashboard that lists every model routable through the Kilo AI gateway
(`GET https://ai-gateway.kilo.ai/api/v1/models`) with pricing, context windows,
thinking levels, modalities and provider routing — plus full-text search,
faceted filtering, sortable columns and one-click copying of the data
(JSON / CSV / Markdown / plain IDs). Tick the checkboxes on two or more models
and press **Compare** for a side-by-side table that highlights the best model in
each scored row (context, output, pricing, thinking levels, tools, vision and
extra per-use pricing), marking ties as well.

Built with vanilla HTML/CSS/JS on the server side template (no frontend build
step), progressive enhancement throughout (native `<dialog>`, popover menus,
invoker commands with click fallbacks), light/dark themes that follow the OS
with a manual override.

## Stack

- **Python 3.13 / Django 6.1** — serves the page and proxies the upstream API
- **httpx** — upstream fetching with a 5-minute, stale-on-error cache
- **uv** — environment & dependency management

## Run it

```bash
uv sync                 # create the venv and install dependencies
uv run python manage.py runserver
```

Then open <http://127.0.0.1:8000/>.

## Endpoints

| Route                  | Purpose                                              |
| ---------------------- | ---------------------------------------------------- |
| `/`                    | The catalog dashboard                                |
| `/api/models/`         | JSON proxy of the gateway listing (server-cached)    |
| `/api/models/?refresh=1` | Bypass the cache; re-fetch from the upstream       |

## Layout

```
kilo_dashboard/   Django project (settings, root urls)
gateway/
  services.py     upstream fetch + TTL cache (threadsafe, stale-on-error)
  views.py        dashboard view + JSON proxy
  templates/gateway/dashboard.html
  static/gateway/dashboard.css   design system (light-dark tokens, components)
  static/gateway/dashboard.js    catalog app (filter/sort/copy/dialog/theme)
```

Settings worth knowing (in `kilo_dashboard/settings.py`):

- `GATEWAY_MODELS_URL` — upstream endpoint (public, no key required)
- `GATEWAY_CACHE_TTL` — seconds a fetched catalog stays fresh (default 300)

## Keyboard & a11y

- `/` focuses search, `Esc` clears it (`Esc` also closes menus/dialogs)
- column headers sort via invoker commands; state exposed with `aria-sort`
- live announcements for filter results, sort actions and copy outcomes
- every visual state has a text equivalent; focus is always visible

_\*This is a development-oriented setup (DEBUG on, SQLite placeholder, no
auth). Harden it before any public deployment._
