"""Small formatting filters used only for the server-rendered first paint."""

from django import template


register = template.Library()


@register.filter
def tokens(value):
    try:
        number = float(value)
    except (TypeError, ValueError):
        return "—"
    if number <= 0:
        return "—"
    if number >= 1_000_000_000:
        return f"{number / 1_000_000_000:.1f}".rstrip("0").rstrip(".") + "B"
    if number >= 1_000_000:
        return f"{number / 1_000_000:.1f}".rstrip("0").rstrip(".") + "M"
    if number >= 1_000:
        return f"{number / 1_000:.0f}K"
    return f"{number:.0f}"


@register.filter
def usd_short(value):
    try:
        number = float(value)
    except (TypeError, ValueError):
        return "—"
    if number == 0:
        return "$0"
    if number < 0.01:
        rendered = f"{number:.4f}"
    elif number < 1:
        rendered = f"{number:.3f}"
    else:
        rendered = f"{number:.2f}"
    return "$" + rendered.rstrip("0").rstrip(".")
