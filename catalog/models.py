from decimal import Decimal

from django.db import models

PROVIDER_LABELS = {
    "aion-labs": "Aion Labs",
    "amazon": "Amazon",
    "anthropic": "Anthropic",
    "baidu": "Baidu",
    "bytedance": "ByteDance",
    "bytedance-seed": "ByteDance Seed",
    "callstack": "Callstack",
    "cognitivecomputations": "Cognitive Computations",
    "cohere": "Cohere",
    "deepseek": "DeepSeek",
    "elorian": "Elorian",
    "fireworks": "Fireworks",
    "google": "Google",
    "gryphe": "Gryphe",
    "humansand": "Humans&",
    "ibm-granite": "IBM Granite",
    "inclusionai": "InclusionAI",
    "inference-net": "Inference.net",
    "interfaze": "Interfaze",
    "juice": "Juice",
    "kilo-auto": "Kilo Auto",
    "kt": "KT",
    "liquid": "Liquid AI",
    "meituan": "Meituan",
    "meta": "Meta",
    "meta-llama": "Meta Llama",
    "microsoft": "Microsoft",
    "minimax": "MiniMax",
    "mistralai": "Mistral AI",
    "mixedbread": "Mixedbread",
    "moonshotai": "Moonshot AI",
    "morph": "Morph",
    "motif-technologies": "Motif",
    "nousresearch": "Nous Research",
    "nvidia": "NVIDIA",
    "openai": "OpenAI",
    "openrouter": "OpenRouter",
    "paperinstruments": "Paper Instruments",
    "particle": "Particle",
    "particle-ai": "Particle AI",
    "perceptron": "Perceptron",
    "perplexity": "Perplexity",
    "prism-ml": "Prism ML",
    "quiverai": "QuiverAI",
    "radixark": "RadixArk",
    "recursive": "Recursive",
    "reflection": "Reflection",
    "rekaai": "Reka",
    "relace": "Relace",
    "ricursiveai": "Ricursive",
    "sakana": "Sakana AI",
    "sao10k": "Sao10K",
    "scaledown": "ScaleDown",
    "stealth": "Stealth",
    "stepfun": "StepFun",
    "subquadratic": "Subquadratic",
    "tencent": "Tencent",
    "thedrummer": "TheDrummer",
    "thinkingmachines": "Thinking Machines",
    "tngtech": "TNG",
    "typesafe": "TypeSafe",
    "upstage": "Upstage",
    "writer": "Writer",
    "x-ai": "xAI",
    "xiaomi": "Xiaomi",
    "z-ai": "Z.AI",
}

PROVIDER_HUES = {
    "openai": 158,
    "anthropic": 38,
    "google": 252,
    "meta": 214,
    "meta-llama": 214,
    "deepseek": 200,
    "qwen": 296,
    "mistralai": 24,
    "x-ai": 4,
    "z-ai": 280,
    "nvidia": 96,
    "amazon": 46,
    "moonshotai": 320,
    "minimax": 342,
    "kilo-auto": 78,
    "upstage": 188,
    "inclusionai": 208,
    "tencent": 238,
    "baidu": 16,
    "bytedance-seed": 350,
    "stepfun": 268,
    "aion-labs": 56,
    "openrouter": 128,
    "scaledown": 174,
    "recursive": 308,
    "juice": 20,
    "thinkingmachines": 262,
    "xiaomi": 12,
    "cohere": 136,
    "perplexity": 172,
    "sakana": 330,
}

LEVEL_ORDER = ["none", "instant", "minimal", "low", "medium", "high", "xhigh", "max", "thinking"]
METER_LEVELS = ["low", "medium", "high", "xhigh", "max"]
MODALITY_LABELS = {
    "text": "TXT",
    "image": "IMG",
    "audio": "AUD",
    "video": "VID",
    "pdf": "PDF",
    "file": "FILE",
}


def hash_hue(value: str) -> int:
    total = 0
    for index, char in enumerate(value):
        total = (total * 31 + ord(char) * (index + 1)) % 360
    return total


def _format_amount(amount: Decimal) -> str:
    if amount == 0:
        return "$0"
    if amount >= Decimal("100"):
        return f"${amount:,.0f}"
    if amount >= Decimal("1"):
        return f"${amount:,.2f}"
    if amount >= Decimal("0.01"):
        if amount == amount.quantize(Decimal("0.01")):
            return f"${amount:,.2f}"
        return f"${amount:,.3f}".rstrip("0").rstrip(".")
    return f"${amount:,.4f}".rstrip("0").rstrip(".")


def format_per_million(value):
    if value is None:
        return "varies"
    return _format_amount(Decimal(value) * Decimal(1_000_000))


def format_per_request(value):
    if value is None:
        return "varies"
    return _format_amount(Decimal(value))


def compact_int(value):
    if value is None:
        return "—"
    number = int(value)
    if number >= 1_000_000:
        text = f"{number / 1_000_000:.2f}".rstrip("0").rstrip(".")
        return f"{text}M"
    if number >= 1_000:
        text = f"{number / 1_000:.1f}".rstrip("0").rstrip(".")
        return f"{text}K"
    return f"{number:,}"


class ModelEntry(models.Model):
    model_id = models.CharField(max_length=255, unique=True)
    name = models.CharField(max_length=255)
    provider = models.CharField(max_length=80, db_index=True)
    description = models.TextField(blank=True)
    context_length = models.BigIntegerField(default=0)
    max_completion_tokens = models.BigIntegerField(default=0)

    prompt_price = models.DecimalField(max_digits=24, decimal_places=12, null=True, blank=True)
    completion_price = models.DecimalField(max_digits=24, decimal_places=12, null=True, blank=True)
    cache_read_price = models.DecimalField(max_digits=24, decimal_places=12, null=True, blank=True)
    cache_write_price = models.DecimalField(max_digits=24, decimal_places=12, null=True, blank=True)
    web_search_price = models.DecimalField(max_digits=24, decimal_places=12, null=True, blank=True)
    request_price = models.DecimalField(max_digits=24, decimal_places=12, null=True, blank=True)
    image_price = models.DecimalField(max_digits=24, decimal_places=12, null=True, blank=True)
    internal_reasoning_price = models.DecimalField(max_digits=24, decimal_places=12, null=True, blank=True)

    is_free = models.BooleanField(default=False, db_index=True)
    is_moderated = models.BooleanField(default=False)
    may_train_on_prompts = models.BooleanField(default=False)
    variable_pricing = models.BooleanField(default=False)
    has_reasoning = models.BooleanField(default=False, db_index=True)

    thinking_levels = models.JSONField(default=list)
    thinking_levels_text = models.CharField(max_length=255, blank=True)
    variants = models.JSONField(default=dict)
    reasoning_options = models.JSONField(default=list)
    input_modalities = models.JSONField(default=list)
    input_modalities_text = models.CharField(max_length=255, blank=True)
    output_modalities = models.JSONField(default=list)
    supported_parameters = models.JSONField(default=list)

    alias_target = models.CharField(max_length=255, blank=True)
    retires_on = models.DateField(null=True, blank=True)
    expires_on = models.DateField(null=True, blank=True)
    created_at_api = models.DateTimeField(null=True, blank=True)
    terminal_bench = models.FloatField(null=True, blank=True)
    terminal_bench_cost = models.FloatField(null=True, blank=True)
    enkrypt = models.JSONField(null=True, blank=True)
    raw = models.JSONField(default=dict)

    synced_at = models.DateTimeField(auto_now=True)

    class Meta:
        ordering = ["name"]

    def __str__(self):
        return self.model_id

    @property
    def provider_label(self):
        return PROVIDER_LABELS.get(self.provider, self.provider.replace("-", " ").title())

    @property
    def provider_hue(self):
        return PROVIDER_HUES.get(self.provider, hash_hue(self.provider))

    @property
    def is_alias(self):
        return bool(self.alias_target)

    @property
    def is_retiring(self):
        return self.retires_on is not None

    @property
    def prompt_price_display(self):
        return format_per_million(self.prompt_price)

    @property
    def completion_price_display(self):
        return format_per_million(self.completion_price)

    @property
    def levels_display(self):
        return " · ".join(self.thinking_levels) if self.thinking_levels else "—"

    @property
    def thinking_label(self):
        if self.thinking_levels:
            for level in reversed(LEVEL_ORDER):
                if level in self.thinking_levels:
                    return level
        if self.has_reasoning:
            return "toggle"
        return "—"

    @property
    def reasoning_meter(self):
        highest = -1
        for level in self.thinking_levels:
            if level in METER_LEVELS:
                highest = max(highest, METER_LEVELS.index(level))
            elif level in ("minimal", "none", "instant"):
                highest = max(highest, 0)
        return [index <= highest for index in range(len(METER_LEVELS))]

    @property
    def variant_rows(self):
        rows = []
        for name, config in (self.variants or {}).items():
            reasoning = (config or {}).get("reasoning") or {}
            rows.append(
                {
                    "name": name,
                    "enabled": reasoning.get("enabled"),
                    "effort": reasoning.get("effort") or "—",
                    "verbosity": (config or {}).get("verbosity") or "—",
                }
            )
        rows.sort(key=lambda row: LEVEL_ORDER.index(row["name"]) if row["name"] in LEVEL_ORDER else 99)
        return rows

    @property
    def pricing_rows(self):
        rows = [
            {"label": "Input", "value": format_per_million(self.prompt_price), "unit": "/ 1M tokens"},
            {"label": "Output", "value": format_per_million(self.completion_price), "unit": "/ 1M tokens"},
        ]
        optional = [
            ("Cache read", self.cache_read_price, "/ 1M tokens", format_per_million),
            ("Cache write", self.cache_write_price, "/ 1M tokens", format_per_million),
            ("Web search", self.web_search_price, "/ request", format_per_request),
            ("Request", self.request_price, "/ request", format_per_request),
            ("Image", self.image_price, "/ image", format_per_request),
            ("Reasoning", self.internal_reasoning_price, "/ 1M tokens", format_per_million),
        ]
        for label, value, unit, formatter in optional:
            if value is not None and value != 0:
                rows.append({"label": label, "value": formatter(value), "unit": unit})
        return rows

    @property
    def input_modalities_display(self):
        return [MODALITY_LABELS.get(item, item.upper()) for item in self.input_modalities]

    @property
    def output_modalities_display(self):
        return [MODALITY_LABELS.get(item, item.upper()) for item in self.output_modalities]

    @property
    def modality_summary(self):
        return self.input_modalities_display[:3]

    @property
    def modality_overflow(self):
        return max(0, len(self.input_modalities_display) - 3)

    @property
    def terminal_bench_pct(self):
        if self.terminal_bench is None:
            return None
        return round(self.terminal_bench * 100, 1)

    @property
    def safety_rows(self):
        data = self.enkrypt or {}
        rows = []
        labels = {
            "risk_score": "Risk",
            "safety_score": "Safety",
            "toxicity_score": "Toxicity",
            "bias_score": "Bias",
            "insecure_code_score": "Insecure code",
            "jailbreak_score": "Jailbreak",
            "cbrn_score": "CBRN",
            "harmful_score": "Harmful",
            "freshness": "Freshness",
        }
        for key, label in labels.items():
            value = data.get(key)
            if value is None:
                continue
            if isinstance(value, float):
                value = f"{value:g}"
            rows.append({"label": label, "value": str(value)})
        return rows

    @property
    def meta_rows(self):
        rows = []
        if self.alias_target:
            rows.append({"label": "Alias target", "value": self.alias_target})
        if self.retires_on:
            rows.append({"label": "Retires on", "value": self.retires_on.strftime("%b %d, %Y")})
        if self.expires_on:
            rows.append({"label": "Expires on", "value": self.expires_on.strftime("%b %d, %Y")})
        if self.created_at_api:
            rows.append({"label": "Added", "value": self.created_at_api.strftime("%b %d, %Y")})
        raw = self.raw or {}
        for key, label in (
            ("canonical_slug", "Canonical slug"),
            ("hugging_face_id", "Hugging Face"),
        ):
            if raw.get(key):
                rows.append({"label": label, "value": str(raw[key])})
        if raw.get("isCustomLlm"):
            rows.append({"label": "Custom LLM", "value": "yes"})
        if self.is_moderated:
            rows.append({"label": "Moderated", "value": "yes"})
        if self.may_train_on_prompts:
            rows.append({"label": "Trains on prompts", "value": "yes"})
        if self.supported_parameters:
            rows.append({"label": "Provider routes", "value": str(len(raw.get("inference_provider_ids") or []))})
        return rows

    def copy_payload(self):
        return {
            "id": self.model_id,
            "name": self.name,
            "provider": self.provider_label,
            "description": self.description,
            "context_length": self.context_length,
            "max_output_tokens": self.max_completion_tokens,
            "prompt_per_million_usd": float(self.prompt_price * 1_000_000) if self.prompt_price is not None else None,
            "completion_per_million_usd": float(self.completion_price * 1_000_000) if self.completion_price is not None else None,
            "free": self.is_free,
            "reasoning": self.has_reasoning,
            "thinking_levels": self.thinking_levels,
            "input_modalities": self.input_modalities,
            "output_modalities": self.output_modalities,
            "alias_target": self.alias_target or None,
        }
