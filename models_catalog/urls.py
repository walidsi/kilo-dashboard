"""URL routes for the models_catalog app."""

from django.urls import path

from . import views

app_name = 'models_catalog'

urlpatterns = [
    path('', views.dashboard, name='dashboard'),
    path('api/models/', views.api_models, name='api_models'),
    path('api/models/refresh/', views.api_refresh, name='api_refresh'),
    path('api/models/export/', views.api_export, name='api_export'),
]
