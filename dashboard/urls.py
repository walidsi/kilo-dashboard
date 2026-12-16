from django.urls import path

from . import views

urlpatterns = [
    path("", views.index, name="index"),
    path("api/models.json", views.models_json, name="models_json"),
]
