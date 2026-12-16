import json
from decimal import Decimal

import pytest
from django.test import Client, override_settings

from catalog import gateway

SAMPLE = {
    "data": [
        {
            "id": "anthropic/claude-opus-5.5",
            "name": "Claude Opus 5.5",
            "description": "A frontier reasoning model.",
            "created": 1790094732,
            "architecture": {
                "input_modalities": ["text", "image", "pdf"],
                "output_modalities": ["text"],
                "tokenizer": "Other",
            },
            "top_provider": {
                "is_moderated": True,
                "context_length": 200000,
                "max_completion_tokens": 64000,
            },
            "pricing": {
                "prompt": "0.000005",
                "completion": "0.000025",
                "input_cache_read": "0.0000005",
                "input_cache_write": "0.00000625",
                "request": "0",
                "image": "0",
                "web_search": "0.01",
                "internal_reasoning": "0",
                "discount": 0,
            },
            "context_length": 200000,
            "supported_parameters": ["tools", "reasoning", "reasoning_effort"],
            "opencode": {
                "variants": {"low": {}, "medium": {}, "high": {}},
                "reasoning_options": [
                    {"type": "effort", "values": ["low", "medium", "high"]}
                ],
            },
            "inference_provider_ids": ["anthropic", "amazon-bedrock"],
            "preferredIndex": 0,
            "isFree": False,
            "mayTrainOnYourPrompts": False,
            "terminalBench": {"overallScore": 0.7528, "avgAttemptCostUsd": 2.58},
            "enkrypt": {
                "risk_score": 12.6,
                "safety_score": 19.9,
                "freshness": "fresh",
                "lastCheckedAt": "2026-11-11T04:00:23.964Z",
            },
        },
        {
            "id": "kilo-auto/free",
            "name": "Auto Free",
            "description": "Free routing.",
            "architecture": {
                "input_modalities": ["text"],
                "output_modalities": ["text"],
                "tokenizer": "Router",
            },
            "top_provider": {"context_length": 1000000, "max_completion_tokens": 8192},
            "pricing": {"prompt": "0", "completion": "0"},
            "context_length": 1000000,
            "supported_parameters": ["tools"],
            "isFree": True,
            "autoRouting": {"models": ["a/b", "c/d"]},
        },
        {
            "id": "kilo-auto/efficient",
            "name": "Auto Efficient",
            "architecture": {"input_modalities": ["text"], "output_modalities": ["text"]},
            "top_provider": {"context_length": 1000000},
            "pricing": {"prompt": "-1", "completion": "-1"},
            "context_length": 1000000,
            "supported_parameters": [],
            "isFree": False,
        },
    ]
}


@pytest.fixture
def catalog():
    return gateway.build_catalog(SAMPLE)


def by_id(catalog, model_id):
    return next(m for m in catalog["models"] if m["id"] == model_id)


def test_token_prices_are_converted_to_per_million(catalog):
    model = by_id(catalog, "anthropic/claude-opus-5.5")
    assert model["pricing"]["prompt"] == pytest.approx(5.0)
    assert model["pricing"]["completion"] == pytest.approx(25.0)
    assert model["pricing"]["input_cache_read"] == pytest.approx(0.5)
    assert model["pricing_display"]["prompt"] == "$5.00"


def test_unit_prices_are_not_scaled(catalog):
    model = by_id(catalog, "anthropic/claude-opus-5.5")
    assert model["pricing"]["web_search"] == pytest.approx(0.01)
    assert model["pricing_display"]["web_search"] == "$0.0100"


def test_negative_prices_mark_variable_pricing(catalog):
    model = next(m for m in catalog["models"] if m["id"] == "kilo-auto/efficient")
    assert model["variable_pricing"] is True
    assert model["pricing"]["prompt"] is None


def test_free_model_is_flagged(catalog):
    model = next(m for m in catalog["models"] if m["id"] == "kilo-auto/free")
    assert model["is_free"] is True
    assert model["pricing"]["prompt"] == 0


def test_reasoning_effort_levels_are_ordered(catalog):
    model = by_id(catalog, "anthropic/claude-opus-5.5")
    assert model["reasoning"]["kind"] == "effort"
    assert model["reasoning"]["levels"] == ["low", "medium", "high"]
    assert model["reasoning"]["supported"] is True


def test_reasoning_absent_for_plain_model(catalog):
    model = next(m for m in catalog["models"] if m["id"] == "kilo-auto/efficient")
    assert model["reasoning"]["supported"] is False
    assert model["reasoning"]["kind"] == "none"


def test_benchmark_and_safety_are_normalized(catalog):
    model = by_id(catalog, "anthropic/claude-opus-5.5")
    assert model["benchmark"]["score_display"] == "75.3%"
    assert model["benchmark"]["cost_display"] == "$2.58"
    assert model["safety"]["scores"]["risk_score"] == 12.6
    assert model["safety"]["checked"] == "2026-11-11"


def test_models_sorted_by_preferred_index_then_name(catalog):
    assert catalog["count"] == 3
    assert [m["id"] for m in catalog["models"]] == [
        "kilo-auto/efficient",
        "kilo-auto/free",
        "anthropic/claude-opus-5.5",
    ]


def test_index_entry_is_compact_and_complete(catalog):
    entry = gateway.index_entry(by_id(catalog, "anthropic/claude-opus-5.5"))
    assert entry["id"] == "anthropic/claude-opus-5.5"
    assert entry["pd"][0] == "$5.00"
    assert "tools" in entry["feat"]
    assert "vision" in entry["feat"]
    assert "benchmark" in entry["feat"]
    assert entry["r"]["kind"] == "effort"
    assert "search" not in entry


def test_build_catalog_rejects_bad_payload():
    with pytest.raises(ValueError):
        gateway.build_catalog({"nope": []})


def test_format_helpers():
    assert gateway.format_price(None) == "—"
    assert gateway.format_price(0) == "free"
    assert gateway.format_price(0.0004) == "$0.0004"
    assert gateway.format_tokens(1_000_000) == "1M"
    assert gateway.format_tokens(200_000) == "200K"
    assert gateway.format_tokens(8192) == "8.2K"
    assert gateway.format_tokens(None) == "—"


@pytest.fixture
def client(monkeypatch):
    monkeypatch.setattr(gateway, "_download", lambda url, timeout: SAMPLE)
    from django.core.cache import cache

    cache.clear()
    return Client()


def test_dashboard_renders(client):
    response = client.get("/")
    assert response.status_code == 200
    html = response.content.decode()
    assert "The model" in html
    assert 'id="model-index"' in html
    assert 'id="rows"' in html
    assert "<tbody id=\"rows\">" in html  # rows are rendered client-side


def test_dashboard_embeds_index_payload(client):
    response = client.get("/")
    html = response.content.decode()
    start = html.index('id="model-index"')
    payload = html[html.index(">", start) + 1 : html.index("</script>", start)]
    entries = json.loads(payload)
    assert len(entries) == 3
    assert {entry["id"] for entry in entries} == {
        "anthropic/claude-opus-5.5",
        "kilo-auto/free",
        "kilo-auto/efficient",
    }


def test_models_api(client):
    response = client.get("/api/models/")
    assert response.status_code == 200
    body = response.json()
    assert body["count"] == 3
    opus = next(m for m in body["data"] if m["id"] == "anthropic/claude-opus-5.5")
    assert opus["pricing"]["prompt"] == pytest.approx(5.0)


def test_model_detail(client):
    response = client.get("/api/models/anthropic/claude-opus-5.5")
    assert response.status_code == 200
    assert response.json()["name"] == "Claude Opus 5.5"


def test_model_detail_404(client):
    assert client.get("/api/models/nope/nope").status_code == 404


def test_refresh_requires_post(client):
    assert client.get("/api/refresh/").status_code == 405


def test_refresh_redirects(client):
    response = client.post("/api/refresh/")
    assert response.status_code == 302


@override_settings(KILO_MODELS_URL="https://example.test/models")
def test_fetch_failure_returns_empty_catalog(monkeypatch):
    from django.core.cache import cache

    cache.clear()

    def boom(url, timeout):
        raise OSError("network down")

    monkeypatch.setattr(gateway, "_download", boom)
    catalog = gateway.fetch_catalog()
    assert catalog["models"] == []
    assert catalog["stale"] is True
    assert "network down" in catalog["error"]


def test_fetch_failure_keeps_cached_catalog(monkeypatch):
    from django.core.cache import cache

    cache.clear()
    monkeypatch.setattr(gateway, "_download", lambda url, timeout: SAMPLE)
    first = gateway.fetch_catalog()
    assert first["count"] == 3

    def boom(url, timeout):
        raise OSError("network down")

    monkeypatch.setattr(gateway, "_download", boom)
    second = gateway.fetch_catalog(force=True)
    assert second["count"] == 3
    assert second["stale"] is True
    assert "network down" in second["error"]
