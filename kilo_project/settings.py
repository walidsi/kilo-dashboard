import os
from pathlib import Path

BASE_DIR = Path(__file__).resolve().parent.parent

SECRET_KEY = os.environ.get("DJANGO_SECRET_KEY", "dev-only-change-me-in-production")
DEBUG = os.environ.get("DJANGO_DEBUG", "1") not in ("0", "false", "False")
ALLOWED_HOSTS = [h.strip() for h in os.environ.get("DJANGO_ALLOWED_HOSTS", "*").split(",") if h.strip()]

INSTALLED_APPS = [
    "django.contrib.contenttypes",
    "django.contrib.staticfiles",
    "dashboard",
]
MIDDLEWARE = [
    "django.middleware.security.SecurityMiddleware",
    "django.middleware.common.CommonMiddleware",
]
ROOT_URLCONF = "kilo_project.urls"
WSGI_APPLICATION = "kilo_project.wsgi.application"
ASGI_APPLICATION = "kilo_project.asgi.application"

TEMPLATES = [
    {
        "BACKEND": "django.template.backends.django.DjangoTemplates",
        "DIRS": [],
        "APP_DIRS": True,
        "OPTIONS": {"context_processors": []},
    }
]

STATIC_URL = "static/"
STATIC_ROOT = BASE_DIR / "staticfiles"

# Kilo gateway upstream (server-side fetch avoids browser CORS entirely).
KILO_MODELS_URL = os.environ.get(
    "KILO_MODELS_URL", "https://ai-gateway.kilo.ai/api/v1/models"
)
KILO_API_KEY = os.environ.get("KILO_API_KEY", "")
KILO_MODELS_TTL_SECONDS = int(os.environ.get("KILO_MODELS_TTL_SECONDS", "300"))
KILO_MODELS_TIMEOUT_SECONDS = float(os.environ.get("KILO_MODELS_TIMEOUT_SECONDS", "15"))

DEFAULT_AUTO_FIELD = "django.db.models.BigAutoField"
LANGUAGE_CODE = "en-us"
TIME_ZONE = "UTC"
USE_I18N = False
USE_TZ = True
