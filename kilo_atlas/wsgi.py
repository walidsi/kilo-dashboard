"""WSGI config for kilo_atlas."""

import os

from django.core.wsgi import get_wsgi_application

os.environ.setdefault("DJANGO_SETTINGS_MODULE", "kilo_atlas.settings")

application = get_wsgi_application()
