from django.contrib import admin

from .models import ModelEntry


@admin.register(ModelEntry)
class ModelEntryAdmin(admin.ModelAdmin):
    list_display = (
        "name",
        "provider",
        "context_length",
        "prompt_price",
        "completion_price",
        "is_free",
    )
    list_filter = ("provider", "is_free", "supports_reasoning")
    search_fields = ("name", "model_id", "description")
    ordering = ("provider", "name")
