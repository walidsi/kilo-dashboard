from django.urls import path

from . import views

urlpatterns = [
    path("", views.index, name="index"),
    path("api/models/", views.api_models, name="api-models"),
    path("api/health/", views.health, name="api-health"),
]
