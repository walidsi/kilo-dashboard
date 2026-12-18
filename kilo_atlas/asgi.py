"""ASGI config for kilo_atlas."""

import os

from django.core.asgi import get_asgi_application

os.environ.setdefault("DJANGO_SETTINGS_MODULE", "kilo_atlas.settings")

application = get_asgi_application()
