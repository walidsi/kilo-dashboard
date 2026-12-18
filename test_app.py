import io
import json
import re
from html.parser import HTMLParser
from unittest import TestCase
from unittest.mock import patch

import app
from django.test import Client


class MarkupValidator(HTMLParser):
    void_tags = {'area', 'base', 'br', 'col', 'embed', 'hr', 'img', 'input', 'link', 'meta', 'param', 'source', 'track', 'wbr'}

    def __init__(self):
        super().__init__()
        self.stack = []
        self.errors = []
        self.ids = set()

    def handle_starttag(self, tag, attrs):
        self.ids.update(value for name, value in attrs if name == 'id')
        if tag not in self.void_tags:
            self.stack.append(tag)

    def handle_startendtag(self, tag, attrs):
        self.ids.update(value for name, value in attrs if name == 'id')

    def handle_endtag(self, tag):
        if not self.stack or self.stack[-1] != tag:
            self.errors.append(f'mismatched closing tag: {tag}')
        else:
            self.stack.pop()


class CatalogTests(TestCase):
    def setUp(self):
        self.client = Client()
        app._cache.update(data=None, fetched_at=0)

    def test_index_and_assets(self):
        self.assertEqual(self.client.get('/').status_code, 200)
        asset = self.client.get('/assets/dashboard.css')
        self.assertEqual(asset.status_code, 200)
        asset.close()
        self.assertEqual(self.client.get('/assets/not-allowed').status_code, 404)

    def test_markup_and_javascript_targets(self):
        markup = MarkupValidator()
        markup.feed(self.client.get('/').content.decode())
        self.assertEqual(markup.errors, [])
        self.assertEqual(markup.stack, [])
        script = (app.BASE_DIR / 'static' / 'dashboard.js').read_text(encoding='utf-8')
        targets = set(re.findall(r"\$\('([\w-]+)'\)", script))
        self.assertEqual(targets - markup.ids, set())

    def test_gateway_response_is_cached(self):
        body = json.dumps({'data': [{'id': 'example/model'}]}).encode()
        with patch.object(app, 'urlopen', return_value=io.BytesIO(body)) as upstream:
            first = self.client.get('/api/models/')
            second = self.client.get('/api/models/')
        self.assertEqual(first.json()['data'][0]['id'], 'example/model')
        self.assertFalse(second.json()['stale'])
        self.assertEqual(upstream.call_count, 1)

    def test_failed_refresh_returns_stale_catalog(self):
        app._cache.update(data=[{'id': 'cached/model'}], fetched_at=1)
        with patch.object(app, 'urlopen', side_effect=OSError('offline')):
            response = self.client.get('/api/models/?refresh=1')
        self.assertEqual(response.status_code, 200)
        self.assertTrue(response.json()['stale'])
        self.assertEqual(response.json()['data'][0]['id'], 'cached/model')

    def test_gateway_failure_without_cache(self):
        with patch.object(app, 'urlopen', side_effect=OSError('offline')):
            response = self.client.get('/api/models/')
        self.assertEqual(response.status_code, 503)
        self.assertNotIn('offline', response.json()['error'])

    def test_invalid_gateway_response_is_not_cached(self):
        with patch.object(app, 'urlopen', return_value=io.BytesIO(b'{"data": {}}')):
            response = self.client.get('/api/models/')
        self.assertEqual(response.status_code, 503)
        self.assertIsNone(app._cache['data'])
