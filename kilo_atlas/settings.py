"""Settings for Kilo Atlas.

The defaults are tuned for a zero-configuration local run. For a public
deployment, add a ``kilo_atlas/local_settings.py`` (ignored by git) that
overrides secrets and host settings; it is imported at the bottom of this file.
"""

from pathlib import Path

BASE_DIR = Path(__file__).resolve().parent.parent

SECRET_KEY = "django-insecure-kilo-atlas-change-me-before-deploying"
DEBUG = True
ALLOWED_HOSTS = ["localhost", "127.0.0.1", "[::1]", "testserver"]

INSTALLED_APPS = [
    "django.contrib.staticfiles",
    "catalog.apps.CatalogConfig",
]

MIDDLEWARE = [
    "django.middleware.security.SecurityMiddleware",
    "django.middleware.common.CommonMiddleware",
    "django.middleware.csrf.CsrfViewMiddleware",
    "django.middleware.clickjacking.XFrameOptionsMiddleware",
]

ROOT_URLCONF = "kilo_atlas.urls"

TEMPLATES = [
    {
        "BACKEND": "django.template.backends.django.DjangoTemplates",
        "DIRS": [],
        "APP_DIRS": True,
        "OPTIONS": {
            "context_processors": [
                "django.template.context_processors.request",
                "django.template.context_processors.csrf",
            ],
        },
    },
]

WSGI_APPLICATION = "kilo_atlas.wsgi.application"
ASGI_APPLICATION = "kilo_atlas.asgi.application"

DATABASES = {
    "default": {
        "ENGINE": "django.db.backends.sqlite3",
        "NAME": BASE_DIR / "db.sqlite3",
    }
}

LANGUAGE_CODE = "en"
TIME_ZONE = "UTC"
USE_I18N = False
USE_TZ = True

STATIC_URL = "static/"
STATIC_ROOT = BASE_DIR / "staticfiles"

DEFAULT_AUTO_FIELD = "django.db.models.BigAutoField"

# --- Security headers that are safe for the local defaults -----------------
SECURE_CONTENT_TYPE_NOSNIFF = True
SECURE_REFERRER_POLICY = "strict-origin-when-cross-origin"
SECURE_CROSS_ORIGIN_OPENER_POLICY = "same-origin"
X_FRAME_OPTIONS = "DENY"
CSRF_COOKIE_SAMESITE = "Lax"
CSRF_FAILURE_VIEW = "catalog.views.csrf_failure"

# --- Kilo Atlas catalog service --------------------------------------------
KILO_GATEWAY_URL = "https://ai-gateway.kilo.ai/api/v1/models"
KILO_CACHE_TTL_SECONDS = 300
KILO_RETRY_COOLDOWN_SECONDS = 20
KILO_FETCH_TIMEOUT_SECONDS = 20
KILO_MAX_RESPONSE_BYTES = 16 * 1024 * 1024
KILO_SNAPSHOT_PATH = BASE_DIR / ".cache" / "kilo-models.json"

# Static asset revision appended as ?v=... to stylesheet and script URLs.
ASSET_VERSION = "1.0.1"

LOGGING = {
    "version": 1,
    "disable_existing_loggers": False,
    "formatters": {
        "simple": {"format": "{levelname} {name}: {message}", "style": "{"},
    },
    "handlers": {
        "console": {"class": "logging.StreamHandler", "formatter": "simple"},
    },
    "loggers": {
        "catalog": {"handlers": ["console"], "level": "INFO", "propagate": False},
    },
}

# Optional local/production overrides. Never commit that file.
try:  # pragma: no cover - depends on deployment
    from kilo_atlas.local_settings import *  # noqa: F401,F403,E402
except ImportError:  # pragma: no cover
    pass
