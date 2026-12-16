from django.urls import path

from . import views

app_name = "catalog"

urlpatterns = [
    path("", views.dashboard, name="dashboard"),
    path("api/models/", views.models_api, name="models_api"),
    path("api/refresh/", views.refresh_api, name="refresh_api"),
]
