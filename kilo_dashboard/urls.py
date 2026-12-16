"""URL configuration for the Kilo Gateway dashboard."""

from django.urls import include, path

urlpatterns = [
    path("", include("gateway.urls")),
]
