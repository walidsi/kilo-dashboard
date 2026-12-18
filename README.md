# Kilo Gateway Model Directory

A read-only Django dashboard for exploring the live Kilo Gateway model catalog. Search and filter by provider or capability, compare per-million-token prices and context windows, inspect reasoning options, copy model IDs or complete model JSON, and save favorites locally in your browser.

Use **Appearance** in the header to choose Light, Dark, or System. The selection is stored in your browser and synchronized across tabs; System follows your device's color scheme.

## Run locally

Requires Python 3.10 or newer and [uv](https://docs.astral.sh/uv/).

```sh
uv run --with 'django>=5.2,<6' python manage.py runserver 127.0.0.1:8000
```

Open http://127.0.0.1:8000/. Run tests with:

```sh
uv run --with 'django>=5.2,<6' python -m unittest -q test_app
```

If Node.js is installed, run `node test_theme.js` to check theme persistence and system-preference behavior.

The browser calls the app's same-origin `/api/models/` endpoint; the server fetches the public Kilo endpoint with a 15-second timeout and caches responses in memory for five minutes. A failed refresh serves the last cached catalog with a warning, if available. The cache is per process and does not survive a restart. Favorites and filter preferences are stored in the browser only. Pricing is converted from the gateway's per-token values; negative prices are displayed as variable, and absent prices as unavailable. Upstream prices may change; consult Kilo before making purchasing decisions.

For deployment, `app:application` is the WSGI callable. The application currently allows requests for localhost only; update `ALLOWED_HOSTS` in `app.py` for the intended hostname and run it behind a production WSGI server and HTTPS reverse proxy. The built-in Django development server is not intended for production. This app has no database, accounts, or write API.
