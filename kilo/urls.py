from django.urls import path

from catalog import views

urlpatterns = [
    path("", views.dashboard, name="dashboard"),
    path("api/models/", views.models_json, name="models-json"),
    path("api/models/<path:model_id>", views.model_detail, name="model-detail"),
    path("api/refresh/", views.refresh, name="refresh"),
]
