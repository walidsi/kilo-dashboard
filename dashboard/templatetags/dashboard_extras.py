"""Template filters for the dashboard app."""

import re

from django import template
from django.utils.html import conditional_escape
from django.utils.safestring import mark_safe

register = template.Library()


@register.filter
def highlight(text, query):
    """Escape `text` and wrap case-insensitive matches of any query token in <mark>."""
    text = "" if text is None else str(text)
    tokens = sorted({t for t in str(query or "").split() if t}, key=len, reverse=True)
    if not tokens:
        return conditional_escape(text)

    pattern = re.compile("|".join(re.escape(t) for t in tokens), re.IGNORECASE)
    out = []
    last = 0
    for m in pattern.finditer(text):
        out.append(conditional_escape(text[last:m.start()]))
        out.append("<mark>%s</mark>" % conditional_escape(m.group(0)))
        last = m.end()
    out.append(conditional_escape(text[last:]))
    return mark_safe("".join(out))


SNIPPET_BEFORE = 50
SNIPPET_AFTER = 110


@register.simple_tag
def description_html(model, query):
    """Render a model description for the current search.

    - No search, or the name/ID already matches: plain (unhighlighted) text.
    - Description-only match: a short excerpt around the first match, with
      the matches highlighted.
    """
    description = model.get("description") or ""
    tokens = [t.lower() for t in str(query or "").split() if t]
    if not tokens or not description:
        return conditional_escape(description)

    name_id = f"{model.get('name', '')}\n{model.get('id', '')}".lower()
    if any(t in name_id for t in tokens):
        return conditional_escape(description)

    lowered = description.lower()
    positions = [p for p in (lowered.find(t) for t in tokens) if p != -1]
    if not positions:
        return conditional_escape(description)

    first = min(positions)
    start = max(0, first - SNIPPET_BEFORE)
    end = min(len(description), first + SNIPPET_AFTER)
    # Snap to word boundaries so words aren't cut in half.
    if start > 0:
        space = description.find(" ", start, first)
        start = space + 1 if space != -1 else start
    if end < len(description):
        space = description.rfind(" ", first, end)
        end = space if space != -1 else end

    snippet = description[start:end].strip()
    html = highlight(snippet, query)
    prefix = "…" if start > 0 else ""
    suffix = "…" if end < len(description) else ""
    return mark_safe(f"{prefix}{html}{suffix}")
