"""Unit and integration tests for Kilo AI Gateway models dashboard."""

from __future__ import annotations

import json
from unittest.mock import MagicMock, patch

from django.core.cache import cache
from django.test import Client, TestCase
from django.urls import reverse

from .services import (
    compute_facets,
    fetch_kilo_models,
    filter_and_sort_models,
    normalize_model,
)

SAMPLE_MODELS = [
    {
        'id': 'google/gemini-4-hydrogen',
        'name': 'Google: Gemini 4 Hydrogen',
        'created': 1760000000,
        'description': 'Flagship multimodal reasoning model with [docs](https://kilo.ai/docs).',
        'context_length': 1048576,
        'architecture': {
            'input_modalities': ['text', 'image', 'video', 'pdf'],
            'output_modalities': ['text'],
            'tokenizer': 'Gemini',
        },
        'top_provider': {
            'is_moderated': False,
            'context_length': 1048576,
            'max_completion_tokens': 65536,
        },
        'pricing': {
            'prompt': '0.000003',
            'completion': '0.000015',
            'input_cache_read': '0.00000015',
            'internal_reasoning': '0.0000075',
        },
        'supported_parameters': ['tools', 'reasoning', 'include_reasoning', 'structured_outputs'],
        'isFree': False,
        'mayTrainOnYourPrompts': False,
        'preferredIndex': 1,
        'terminalBench': {'overallScore': 0.812, 'avgAttemptCostUsd': 4.5},
        'opencode': {
            'reasoning_options': [
                {'type': 'effort', 'values': ['low', 'medium', 'high', 'xhigh']}
            ],
            'variants': {
                'low': {'reasoning': {'enabled': True, 'effort': 'low'}},
                'high': {'reasoning': {'enabled': True, 'effort': 'high'}},
                'xhigh': {'reasoning': {'enabled': True, 'effort': 'xhigh'}},
            },
        },
    },
    {
        'id': 'upstage/solar-mini-4-5-free',
        'name': 'Upstage: Solar Mini 4.5 (free)',
        'created': 1756238927,
        'description': 'Compact free model.',
        'context_length': 524288,
        'architecture': {
            'input_modalities': ['text'],
            'output_modalities': ['text'],
            'tokenizer': 'Other',
        },
        'top_provider': {'is_moderated': True, 'max_completion_tokens': 131072},
        'pricing': {'prompt': '0', 'completion': '0'},
        'supported_parameters': ['tools', 'reasoning'],
        'isFree': True,
        'mayTrainOnYourPrompts': True,
        'opencode': {
            'reasoning_options': [{'type': 'toggle'}],
            'variants': {
                'instant': {'reasoning': {'enabled': False, 'effort': 'none'}},
                'thinking': {'reasoning': {'enabled': True, 'effort': 'high'}},
            },
        },
    },
    {
        'id': 'kilo-auto/efficient',
        'name': 'Auto Efficient',
        'created': 0,
        'description': 'Dynamic router.',
        'context_length': 1000000,
        'architecture': {'input_modalities': ['text', 'image'], 'output_modalities': ['text']},
        'top_provider': {'is_moderated': False, 'max_completion_tokens': 65536},
        'pricing': {'prompt': '-1', 'completion': '-1'},
        'supported_parameters': ['tools'],
        'isFree': False,
        'mayTrainOnYourPrompts': False,
        'preferredIndex': 0,
        'autoRouting': {'models': ['google/gemini-4-hydrogen']},
    },
]


class ModelNormalizationTests(TestCase):
    def setUp(self) -> None:
        cache.clear()

    def test_normalize_paid_reasoning_model(self) -> None:
        m = normalize_model(SAMPLE_MODELS[0])
        self.assertEqual(m['provider'], 'google')
        self.assertEqual(m['pricing']['prompt_per_m'], 3.0)
        self.assertEqual(m['pricing']['completion_per_m'], 15.0)
        self.assertEqual(m['pricing']['prompt_display'], '$3.00')
        self.assertEqual(m['pricing']['cache_read_display'], '$0.15')
        self.assertTrue(m['thinking']['supports_reasoning'])
        self.assertEqual(m['thinking']['levels'], ['low', 'medium', 'high', 'xhigh'])
        self.assertEqual(m['thinking']['max_level'], 'xhigh')
        self.assertEqual(m['terminal_bench']['score'], 81.2)
        self.assertTrue(m['architecture']['is_multimodal'])

    def test_normalize_free_toggle_model(self) -> None:
        m = normalize_model(SAMPLE_MODELS[1])
        self.assertTrue(m['is_free'])
        self.assertEqual(m['pricing']['prompt_display'], 'Free')
        self.assertEqual(m['thinking']['type'], 'toggle')
        self.assertEqual(m['thinking']['levels'], ['instant', 'thinking'])
        self.assertTrue(m['may_train_on_prompts'])

    def test_normalize_dynamic_router(self) -> None:
        m = normalize_model(SAMPLE_MODELS[2])
        self.assertTrue(m['pricing']['is_dynamic'])
        self.assertEqual(m['pricing']['prompt_display'], 'Dynamic')
        self.assertTrue(m['is_auto_router'])
        self.assertFalse(m['thinking']['supports_reasoning'])


class FilterAndSortTests(TestCase):
    def setUp(self) -> None:
        self.models = [normalize_model(item) for item in SAMPLE_MODELS]

    def test_search_and_facets(self) -> None:
        res = filter_and_sort_models(self.models, {'q': 'hydrogen'})
        self.assertEqual([m['id'] for m in res], ['google/gemini-4-hydrogen'])

        free = filter_and_sort_models(self.models, {'pricing': 'free'})
        self.assertEqual([m['id'] for m in free], ['upstage/solar-mini-4-5-free'])

        dyn = filter_and_sort_models(self.models, {'pricing': 'dynamic'})
        self.assertEqual([m['id'] for m in dyn], ['kilo-auto/efficient'])

        xhigh = filter_and_sort_models(self.models, {'level': 'xhigh'})
        self.assertEqual([m['id'] for m in xhigh], ['google/gemini-4-hydrogen'])

        no_train = filter_and_sort_models(self.models, {'privacy': 'no_train'})
        self.assertEqual(len(no_train), 2)

        facets = compute_facets(self.models)
        self.assertEqual(facets['total_count'], 3)
        self.assertEqual(facets['free_count'], 1)
        self.assertEqual(facets['reasoning_count'], 2)

    def test_sorting_by_price_and_bench(self) -> None:
        by_price = filter_and_sort_models(self.models, {'sort': 'prompt_price', 'dir': 'asc'})
        self.assertEqual(by_price[0]['id'], 'upstage/solar-mini-4-5-free')
        self.assertEqual(by_price[-1]['id'], 'kilo-auto/efficient')

        by_bench = filter_and_sort_models(self.models, {'sort': 'bench', 'dir': 'desc'})
        self.assertEqual(by_bench[0]['id'], 'google/gemini-4-hydrogen')


class FetchAndViewTests(TestCase):
    def setUp(self) -> None:
        cache.clear()
        self.client = Client()

    @patch('models_catalog.services.httpx.Client')
    def test_fetch_caches_and_falls_back_to_stale(self, mock_client_cls: MagicMock) -> None:
        mock_resp = MagicMock()
        mock_resp.json.return_value = {'data': SAMPLE_MODELS}
        mock_resp.raise_for_status.return_value = None
        mock_client = mock_client_cls.return_value.__enter__.return_value
        mock_client.get.return_value = mock_resp

        first = fetch_kilo_models()
        self.assertEqual(first['status'], 'live')
        self.assertFalse(first['cache_hit'])
        self.assertEqual(len(first['models']), 3)

        second = fetch_kilo_models()
        self.assertTrue(second['cache_hit'])

        mock_client.get.side_effect = RuntimeError('timeout')
        stale = fetch_kilo_models(force_refresh=True)
        self.assertEqual(stale['status'], 'stale')
        self.assertEqual(len(stale['models']), 3)

    @patch('models_catalog.services.httpx.Client')
    def test_dashboard_and_api_endpoints(self, mock_client_cls: MagicMock) -> None:
        mock_resp = MagicMock()
        mock_resp.json.return_value = {'data': SAMPLE_MODELS}
        mock_resp.raise_for_status.return_value = None
        mock_client_cls.return_value.__enter__.return_value.get.return_value = mock_resp

        resp = self.client.get(reverse('models_catalog:dashboard'))
        self.assertEqual(resp.status_code, 200)
        self.assertContains(resp, 'Google: Gemini 4 Hydrogen')
        self.assertContains(resp, 'google/gemini-4-hydrogen')

        api_resp = self.client.get(reverse('models_catalog:api_models'), {'pricing': 'free'})
        self.assertEqual(api_resp.status_code, 200)
        payload = json.loads(api_resp.content)
        self.assertEqual(payload['filtered_count'], 1)
        self.assertEqual(payload['models'][0]['id'], 'upstage/solar-mini-4-5-free')

        csv_resp = self.client.get(reverse('models_catalog:api_export'), {'format': 'csv'})
        self.assertEqual(csv_resp.status_code, 200)
        self.assertIn('text/csv', csv_resp['Content-Type'])
        self.assertIn('google/gemini-4-hydrogen', csv_resp.content.decode('utf-8'))

        refresh_resp = self.client.post(reverse('models_catalog:api_refresh'))
        self.assertEqual(refresh_resp.status_code, 200)
        self.assertEqual(json.loads(refresh_resp.content)['total_count'], 3)
