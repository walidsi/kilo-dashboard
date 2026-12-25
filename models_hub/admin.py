"""Django admin registration for models_hub."""
from django.contrib import admin
from .models import Collection, FilterPreset, GatewaySnapshot, ModelPreference


@admin.register(GatewaySnapshot)
class GatewaySnapshotAdmin(admin.ModelAdmin):
    list_display = ("fetched_at", "model_count", "source_url", "payload_hash")
    readonly_fields = ("fetched_at", "payload_hash", "etag", "model_count")
    ordering = ("-fetched_at",)


@admin.register(ModelPreference)
class ModelPreferenceAdmin(admin.ModelAdmin):
    list_display = ("model_id", "is_bookmarked", "updated_at")
    list_filter = ("is_bookmarked",)
    search_fields = ("model_id", "notes")


@admin.register(Collection)
class CollectionAdmin(admin.ModelAdmin):
    list_display = ("name", "color", "model_count", "updated_at")
    search_fields = ("name", "description")

    @admin.display(description="Models")
    def model_count(self, obj: Collection) -> int:
        return len(obj.model_ids or [])


@admin.register(FilterPreset)
class FilterPresetAdmin(admin.ModelAdmin):
    list_display = ("name", "created_at", "updated_at")
    search_fields = ("name",)
