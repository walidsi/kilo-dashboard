# Kilo Gateway Models Dashboard (Django)

A production-ready Django web dashboard for exploring, filtering, comparing, and copying model metadata from the Kilo AI Gateway (`GET https://ai-gateway.kilo.ai/api/v1/models`).

## Features

- **Resilient Gateway Sync**: Fetches and normalizes the live catalog server-side with SQLite snapshot caching (`GatewaySnapshot`) and stale-while-revalidate error fallback.
- **Full Metadata Display**: Model name, ID, provider, per-1M token pricing (prompt, completion, cache read/write, internal reasoning, image, web search, request fee), dynamic/routed pricing indicators, context window, max output, thinking/reasoning levels (`effort` and `toggle` with variant config JSON), modalities, tokenizer, supported parameters, upstream inference providers, TerminalBench scores, Enkrypt safety scores, privacy status, auto-routing pools, and retirement dates.
- **Search, Faceted Filtering & Sorting**: Multi-token search (`/` or `⌘K`), multi-select provider filter, thinking level filter, price tier, min context length, input/output modalities, capabilities, privacy toggles, table/grid views, density toggle, and column visibility selector.
- **Rich Copy & Export**: One-click copy ID, copy dropdown (Markdown summary, JSON, Python OpenAI SDK, cURL), bulk copy (newline, comma, JSON array, Markdown table), and server-generated CSV export.
- **Workspace CRUD (SQLite)**: Bookmarks/favorites, inline personal notes and custom tags per model, custom collections/shortlists, and saved filter presets with confirmation modals and undo toasts.
- **Side-by-Side Comparison & Cost Estimator**: Compare 2–4 models across specs and estimate workload cost dynamically.
- **Client Persistence (`localStorage`)**: Remembers theme (light/dark), view mode, density, column visibility, and last active filters/sort.

## Quickstart

```bash
cd kilo_dashboard
python3 -m venv .venv
source .venv/bin/activate
pip install -r requirements.txt

python manage.py makemigrations models_hub
python manage.py migrate
python manage.py sync_kilo_models --force
python manage.py test
python manage.py runserver 0.0.0.0:8000
```

## Environment Variables

| Variable | Default | Description |
| :--- | :--- | :--- |
| `DJANGO_SECRET_KEY` | dev key | Secret key for production deployments |
| `DJANGO_DEBUG` | `true` | Set to `false` in production |
| `DJANGO_ALLOWED_HOSTS` | `localhost,127.0.0.1,...` | Comma-separated allowed hostnames |
| `KILO_GATEWAY_MODELS_URL` | `https://ai-gateway.kilo.ai/api/v1/models` | Upstream models catalog URL |
| `KILO_GATEWAY_BASE_URL` | `https://ai-gateway.kilo.ai/api/v1` | Base URL used in generated SDK/cURL snippets |
| `KILO_GATEWAY_CACHE_TTL_SECONDS` | `900` | Cache TTL before auto-refreshing snapshot |
| `KILO_GATEWAY_TIMEOUT_SECONDS` | `20` | Upstream HTTP request timeout |
