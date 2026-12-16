"""Dashboard URL patterns."""

from django.urls import path

from . import views

app_name = "dashboard"

urlpatterns = [
    path("", views.index, name="index"),
    path("refresh/", views.refresh, name="refresh"),
    path("api/models/", views.api_models, name="api-models"),
]
