"""URL routes for models_hub."""
from django.urls import path
from . import views

app_name = "models_hub"

urlpatterns = [
    path("", views.dashboard_view, name="dashboard"),
    path("api/models/", views.api_models_list, name="api_models"),
    path("api/models/refresh/", views.api_models_refresh, name="api_models_refresh"),
    path("api/models/export/", views.api_models_export_csv, name="api_models_export"),
    path("api/preferences/", views.api_preference_detail, name="api_preferences"),
    path("api/collections/", views.api_collections, name="api_collections"),
    path(
        "api/collections/<str:collection_id>/",
        views.api_collection_detail,
        name="api_collection_detail",
    ),
    path("api/presets/", views.api_presets, name="api_presets"),
    path(
        "api/presets/<str:preset_id>/",
        views.api_preset_detail,
        name="api_preset_detail",
    ),
]
