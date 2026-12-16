from django.urls import path

from dashboard import views

urlpatterns = [
    path("", views.index, name="index"),
    path("api/models/", views.models_api, name="models-api"),
]
