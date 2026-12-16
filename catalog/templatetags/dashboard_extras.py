from decimal import Decimal, InvalidOperation

from django import template

from catalog.services import provider_label

register = template.Library()


@register.filter
def provider_name(slug):
    return provider_label(str(slug or ""))


@register.filter
def money(value):
    """Format a USD-per-million price for display."""
    if value is None or value == "":
        return "—"
    try:
        amount = float(Decimal(value))
    except (InvalidOperation, TypeError, ValueError):
        return "—"
    if amount == 0:
        return "Free"
    if amount < 0.01:
        return f"${amount:.4f}"
    if amount < 1:
        return f"${amount:.3f}".rstrip("0").rstrip(".")
    if amount < 100:
        return f"${amount:,.2f}"
    return f"${amount:,.0f}"


@register.filter
def compact_number(value):
    """Render token counts using binary-friendly units (262144 -> 256K)."""
    try:
        n = int(value or 0)
    except (TypeError, ValueError):
        return "—"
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


@register.filter
def hue(slug):
    """Deterministic colour hue for a provider badge."""
    text = str(slug or "")
    total = sum((i + 1) * ord(ch) for i, ch in enumerate(text))
    return (total * 47) % 360


@register.filter
def initial(slug):
    text = str(slug or "?").lstrip("~")
    return text[:1].upper() if text else "?"


@register.filter
def nice_level(level):
    return str(level).replace("_", " ").title()
