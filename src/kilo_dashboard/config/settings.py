from pathlib import Path

SECRET_KEY = "django-insecure-dev-only-change-me"
DEBUG = True
ALLOWED_HOSTS = ["*"]
INSTALLED_APPS = [
    "django.contrib.staticfiles",
    "dashboard",
]
MIDDLEWARE = [
    "django.middleware.common.CommonMiddleware",
]
ROOT_URLCONF = "config.urls"
TEMPLATES = [
    {
        "BACKEND": "django.template.backends.django.DjangoTemplates",
        "DIRS": [],
        "APP_DIRS": True,
        "OPTIONS": {},
    }
]
DATABASES = {"default": {"ENGINE": "django.db.backends.sqlite3", "NAME": ":memory:"}}
USE_TZ = True
TIME_ZONE = "UTC"
STATIC_URL = "static/"
BASE_DIR = Path(__file__).resolve().parent.parent
KILO_API_URL = "https://ai-gateway.kilo.ai/api/v1/models"
KILO_CACHE_SECONDS = 300
DEFAULT_AUTO_FIELD = "django.db.models.BigAutoField"
