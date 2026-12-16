"""URL routes for the gateway dashboard app."""

from django.urls import path

from . import views

app_name = "gateway"

urlpatterns = [
    path("", views.dashboard, name="dashboard"),
    path("api/models/", views.models_api, name="models-api"),
]
