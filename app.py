"""Read-only Kilo model catalog and WSGI application."""
import json
import logging
import secrets
import threading
import time
from pathlib import Path
from urllib.error import HTTPError, URLError
from urllib.request import Request, urlopen

from django.conf import settings

BASE_DIR = Path(__file__).resolve().parent

# This small application has no user accounts, cookies, or database. Keeping its
# settings here also makes it runnable as either a WSGI app or with manage.py.
if not settings.configured:
    settings.configure(
        SECRET_KEY=secrets.token_urlsafe(48),
        DEBUG=False,
        ALLOWED_HOSTS=["localhost", "127.0.0.1", "[::1]", "testserver"],
        ROOT_URLCONF=__name__,
        MIDDLEWARE=[
            "django.middleware.security.SecurityMiddleware",
            "django.middleware.common.CommonMiddleware",
            "django.middleware.clickjacking.XFrameOptionsMiddleware",
        ],
        TEMPLATES=[{
            "BACKEND": "django.template.backends.django.DjangoTemplates",
            "DIRS": [BASE_DIR / "templates"],
            "APP_DIRS": False,
        }],
        DEFAULT_CHARSET="utf-8",
        SECURE_CONTENT_TYPE_NOSNIFF=True,
        X_FRAME_OPTIONS="DENY",
    )

import django
django.setup()

from django.http import FileResponse, JsonResponse
from django.shortcuts import render
from django.urls import path
from django.core.wsgi import get_wsgi_application

GATEWAY_URL = "https://ai-gateway.kilo.ai/api/v1/models"
CACHE_SECONDS = 300
MAX_RESPONSE_BYTES = 12 * 1024 * 1024
_cache = {"data": None, "fetched_at": 0.0}
_lock = threading.Lock()
logger = logging.getLogger(__name__)


def index(request):
    return render(request, "index.html")


def asset(request, name):
    assets = {"dashboard.css": "text/css", "dashboard.js": "text/javascript"}
    if name not in assets:
        from django.http import Http404
        raise Http404
    response = FileResponse(open(BASE_DIR / "static" / name, "rb"), content_type=assets[name])
    response["Cache-Control"] = "public, max-age=3600"
    return response


def models(request):
    with _lock:
        now = time.time()
        if _cache["data"] is not None and now - _cache["fetched_at"] < CACHE_SECONDS and request.GET.get("refresh") != "1":
            return JsonResponse({"data": _cache["data"], "fetched_at": _cache["fetched_at"], "stale": False})
        try:
            upstream_request = Request(GATEWAY_URL, headers={"Accept": "application/json", "User-Agent": "Kilo-Catalog/1.0"})
            with urlopen(upstream_request, timeout=15) as upstream:
                body = upstream.read(MAX_RESPONSE_BYTES + 1)
            if len(body) > MAX_RESPONSE_BYTES:
                raise ValueError("Gateway response too large")
            payload = json.loads(body)
            data = payload.get("data") if isinstance(payload, dict) else None
            if not isinstance(data, list) or not all(isinstance(item, dict) for item in data):
                raise ValueError("Invalid gateway response")
            _cache.update(data=data, fetched_at=time.time())
            return JsonResponse({"data": data, "fetched_at": _cache["fetched_at"], "stale": False})
        except (HTTPError, URLError, TimeoutError, OSError, ValueError, json.JSONDecodeError):
            logger.warning("Could not retrieve gateway catalog", exc_info=True)
            if _cache["data"] is not None:
                return JsonResponse({"data": _cache["data"], "fetched_at": _cache["fetched_at"], "stale": True})
            return JsonResponse({"error": "The gateway is unavailable. Please try again."}, status=503)


urlpatterns = [
    path("", index, name="index"),
    path("api/models/", models, name="models"),
    path("assets/<str:name>", asset, name="asset"),
]

application = get_wsgi_application()
