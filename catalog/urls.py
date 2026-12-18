from django.urls import path

from . import views

app_name = "catalog"

urlpatterns = [
    path("", views.index, name="index"),
    path("api/models/", views.models_api, name="models-api"),
    path("api/models/refresh/", views.models_refresh, name="models-refresh"),
    path("healthz/", views.healthz, name="healthz"),
]
