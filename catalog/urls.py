from django.urls import path

from . import views

urlpatterns = [
    path("", views.index, name="index"),
    path("refresh/", views.refresh, name="refresh"),
    path("export/", views.export, name="export"),
    path("api/stats/", views.stats_api, name="stats_api"),
    path("models/<path:model_id>/panel/", views.model_panel, name="model_panel"),
]
