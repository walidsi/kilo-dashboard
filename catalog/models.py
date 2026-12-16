from django.db import models


class ModelEntry(models.Model):
    """A single model exposed by the Kilo AI gateway.

    The upstream payload is kept verbatim in ``raw`` so that nothing is lost,
    while the fields below are the denormalised, queryable view used by the
    dashboard.
    """

    model_id = models.CharField(max_length=255, unique=True)
    name = models.CharField(max_length=255)
    provider = models.CharField(max_length=80, db_index=True)
    description = models.TextField(blank=True, default="")

    created = models.DateTimeField(null=True, blank=True)
    context_length = models.BigIntegerField(null=True, blank=True)
    max_completion_tokens = models.BigIntegerField(null=True, blank=True)

    # Prices are stored in USD per 1,000,000 tokens for easy comparison.
    # ``None`` means "not published / variable" (the API uses -1 for that).
    prompt_price = models.DecimalField(max_digits=14, decimal_places=6, null=True, blank=True)
    completion_price = models.DecimalField(max_digits=14, decimal_places=6, null=True, blank=True)
    cache_read_price = models.DecimalField(max_digits=14, decimal_places=6, null=True, blank=True)
    cache_write_price = models.DecimalField(max_digits=14, decimal_places=6, null=True, blank=True)
    request_price = models.DecimalField(max_digits=14, decimal_places=6, null=True, blank=True)
    web_search_price = models.DecimalField(max_digits=14, decimal_places=6, null=True, blank=True)

    is_free = models.BooleanField(default=False, db_index=True)
    is_moderated = models.BooleanField(default=False)
    may_train_on_prompts = models.BooleanField(default=False)

    input_modalities = models.JSONField(default=list, blank=True)
    output_modalities = models.JSONField(default=list, blank=True)
    tokenizer = models.CharField(max_length=80, blank=True, default="")
    supported_parameters = models.JSONField(default=list, blank=True)

    # Thinking configuration distilled from ``opencode.variants``.
    thinking_levels = models.JSONField(default=list, blank=True)
    thinking_options = models.JSONField(default=list, blank=True)
    variants = models.JSONField(default=dict, blank=True)
    supports_reasoning = models.BooleanField(default=False, db_index=True)

    benchmarks = models.JSONField(default=dict, blank=True)
    raw = models.JSONField(default=dict, blank=True)
    synced_at = models.DateTimeField(auto_now=True)

    class Meta:
        ordering = ["provider", "name"]
        indexes = [
            models.Index(fields=["provider", "name"]),
            models.Index(fields=["prompt_price"]),
        ]

    def __str__(self) -> str:
        return f"{self.name} ({self.model_id})"

    # -- display helpers -------------------------------------------------
    @property
    def is_vision(self) -> bool:
        return bool({"image", "video"} & set(self.input_modalities or []))

    @property
    def supports_tools(self) -> bool:
        return "tools" in (self.supported_parameters or [])

    @property
    def context_label(self) -> str:
        n = self.context_length or 0
        if n <= 0:
            return "—"
        if n % 1_048_576 == 0:
            return f"{n // 1_048_576}M"
        if n % 1024 == 0:
            return f"{n // 1024}K"
        if n >= 1_000_000:
            return f"{n / 1_000_000:.1f}M"
        if n >= 1_000:
            return f"{n // 1000}K"
        return str(n)

    @property
    def thinking_label(self) -> str:
        if self.thinking_levels:
            return " · ".join(level.title() for level in self.thinking_levels)
        if self.supports_reasoning:
            return "Reasoning"
        return "—"
