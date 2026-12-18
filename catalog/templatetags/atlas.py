from django import template

from catalog.models import compact_int

register = template.Library()


@register.simple_tag(takes_context=True)
def sort_url(context, value):
    request = context["request"]
    params = request.GET.copy()
    params["sort"] = value
    return f"?{params.urlencode()}"


@register.filter
def compact(value):
    return compact_int(value)


@register.filter
def thousands(value):
    try:
        return f"{int(value):,}"
    except (TypeError, ValueError):
        return value
