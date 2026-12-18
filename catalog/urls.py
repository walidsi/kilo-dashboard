from django.urls import path

from . import views


app_name = "catalog"

urlpatterns = [
    path("", views.dashboard, name="dashboard"),
    path("api/models/", views.api_models, name="api-models"),
    path("api/models/refresh/", views.api_refresh, name="api-refresh"),
    path("healthz/", views.healthz, name="healthz"),
]

