from django.urls import path

from . import views

app_name = "catalog"

urlpatterns = [
    path("", views.dashboard, name="dashboard"),
    path("api/models/", views.api_models, name="api_models"),
    path("sync/", views.sync_models, name="sync"),
]
