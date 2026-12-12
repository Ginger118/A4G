"""Verify public search fallback and filtering with local HTTP fixtures."""
import asyncio
from contextlib import contextmanager
from html import escape
import os
from pathlib import Path
import sys
from unittest.mock import patch

import httpx

sys.path.insert(0, str(Path(__file__).resolve().parent / 'src/backend'))
from app.tools import web_search


def feed(*items):
    xml = ''.join(
        f'<item><title>{escape(title)}</title><link>{escape(url)}</link>'
        f'<description>{escape(summary)}</description>'
        '<pubDate>Tue, 08 Dec 2026 00:00:00 GMT</pubDate><source>演示来源</source></item>'
        for title, url, summary in items
    )
    return httpx.Response(200, text='<rss><channel>' + xml + '</channel></rss>')


@contextmanager
def providers(responses, *, brave_key=''):
    requests = []
    client_type = httpx.AsyncClient

    def send(request):
        host = request.url.host
        requests.append((host, request.url.params.get('q')))
        assert host in responses, (host, requests)
        return responses[host]()

    def local_client(*args, **kwargs):
        return client_type(*args, **kwargs, transport=httpx.MockTransport(send))

    with patch.dict(os.environ, BRAVE_SEARCH_API_KEY=brave_key), patch.object(
        web_search.httpx, 'AsyncClient', local_client
    ):
        yield requests


async def run():
    bing = 'www.bing.com'
    news = 'news.google.com'
    brave = 'api.search.brave.com'
    query = '红杉天文台 观测'
    hit = ('红杉天文台发布观测简报', 'https://example.org/observations', '红杉天文台公布教学用观测记录。')
    missed = ('最近发现的新事物', 'https://example.org/unrelated', '最近观测记录有调整，机构未具名。')
    bad_url = (hit[0], '', hit[2])
    bad_summary = (hit[0], hit[1], '')

    # Restricted or malformed RSS and unusable rows all require another provider.
    for first in (lambda: httpx.Response(403), lambda: httpx.Response(200, text='<html>blocked</html>'),
                  lambda: feed(bad_url, bad_summary), lambda: feed(missed)):
        with providers({bing: first, news: lambda: feed(hit)}) as requests:
            result = await web_search.search_web(query)
        assert requests == [(bing, query), (news, query)], requests
        assert [row['url'] for row in result['results']] == [hit[1]], result
        assert result['results'][0]['snippet'] == hit[2]
        assert result['results'][0]['publisher'] == '演示来源'
        assert result['results'][0]['published'] == 'Tue, 08 Dec 2026 00:00:00 GMT'
        assert result['attempts'][0]['status'] in {'unavailable', 'empty'}
        assert result['attempts'][1]['status'] == 'ok'

    # A configured but unavailable paid index must not disable the free providers.
    with providers({
        brave: lambda: httpx.Response(429), bing: lambda: feed(hit), news: lambda: feed(hit)
    }, brave_key='fixture-only') as requests:
        result = await web_search.search_web(query)
    assert [host for host, _ in requests][:2] == [brave, bing]
    assert [row['url'] for row in result['results']] == [hit[1]]
    assert result['attempts'][0]['status'] == 'unavailable'

    # Recency queries consult news alongside the web index and deduplicate mirrored hits.
    recent = '红杉天文台 最近'
    with providers({bing: lambda: feed(hit, missed), news: lambda: feed(hit)}) as requests:
        result = await web_search.search_web(recent)
    assert set(requests) == {(bing, recent), (news, recent)}
    assert [row['url'] for row in result['results']] == [hit[1]]

    # A provider that answered with an empty feed differs from total network failure.
    with providers({bing: lambda: feed(), news: lambda: feed()}) as requests:
        result = await web_search.search_web(query)
    assert not result['results'] and len(requests) == 2
    assert all(item['status'] == 'empty' for item in result['attempts'])
    with providers({bing: lambda: httpx.Response(503), news: lambda: httpx.Response(503)}):
        try:
            await web_search.search_web(query)
        except ValueError as exc:
            assert [item['status'] for item in exc.attempts] == ['unavailable', 'unavailable']
        else:
            raise AssertionError('all providers returned HTTP 503 but failure was hidden')
    print('PASS: 8 offline HTTP provider scenarios — blocked/invalid/unusable/unrelated first results, '
          'Brave fallback, news plus web deduplication, empty feeds, total outage')


if __name__ == '__main__':
    asyncio.run(run())
