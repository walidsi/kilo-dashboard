from django.urls import include, path
from django.views.generic import RedirectView

urlpatterns = [
    path("favicon.ico", RedirectView.as_view(url="/static/catalog/favicon.svg", permanent=True)),
    path("", include("catalog.urls")),
]
