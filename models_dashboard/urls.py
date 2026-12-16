from django.urls import path

from . import views

app_name = "models_dashboard"

urlpatterns = [
    path("", views.dashboard, name="dashboard"),
    path("api/models/", views.api_models, name="api_models"),
]
