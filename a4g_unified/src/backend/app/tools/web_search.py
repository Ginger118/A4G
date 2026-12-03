"""Search public web summaries using only the submitted query."""
import html
import os
import re
from urllib.parse import urlsplit
from xml.etree import ElementTree

import httpx


def _rss_rows(content):
    try:
        channel = ElementTree.fromstring(content).find('channel')
    except ElementTree.ParseError as exc:
        raise ValueError('网页搜索服务未返回有效 RSS') from exc
    if channel is None:
        raise ValueError('网页搜索服务未返回结果频道')
    return [(item.findtext('title', ''), item.findtext('link', ''), item.findtext('description', ''))
            for item in channel.findall('item')]


def _plain(value):
    return html.unescape(re.sub(r'<[^>]+>', '', value)).strip()[:1200]


def _chinese_matches(query, rows):
    # Suppress unrelated RSS hits before handing them to the answer model.
    terms = {word[i:i+2] for word in re.findall(r'[\u3400-\u9fff]{2,}', query)
             for i in range(len(word)-1)}
    if not terms:
        return rows
    minimum = min(2, len(terms))
    return [row for row in rows if sum(term in _plain(row[0] + ' ' + row[2]) for term in terms) >= minimum]


async def search_web(query):
    key = os.environ.get('BRAVE_SEARCH_API_KEY', '').strip()
    async with httpx.AsyncClient(timeout=10, headers={'User-Agent': 'A4G-workbench/1.0'}) as client:
        if key:
            provider = 'Brave Search'
            response = await client.get('https://api.search.brave.com/res/v1/web/search',
                                        params={'q': query, 'count': 5}, headers={'X-Subscription-Token': key})
            response.raise_for_status()
            rows = [(r['title'], r['url'], r.get('description', ''))
                    for r in response.json().get('web', {}).get('results', [])]
        else:
            provider = 'Bing 网页搜索'
            response = await client.get('https://www.bing.com/search', params={'q': query, 'format': 'rss'})
            response.raise_for_status()
            rows = _chinese_matches(query, _rss_rows(response.content))
            if not rows and re.search(r'[\u3400-\u9fff]{2}', query):
                provider = 'Google 新闻'
                response = await client.get('https://news.google.com/rss/search',
                                            params={'q': query, 'hl': 'zh-CN', 'gl': 'CN', 'ceid': 'CN:zh-Hans'})
                response.raise_for_status()
                rows = _chinese_matches(query, _rss_rows(response.content))

    results = []
    seen = set()
    for title, url, snippet in rows:
        parts = urlsplit(url)
        if parts.scheme not in ('http', 'https') or not parts.hostname or url in seen or not title.strip():
            continue
        seen.add(url)
        results.append({'title': _plain(title), 'url': url, 'snippet': _plain(snippet)})
        if len(results) == 5:
            break
    return {'provider': provider, 'results': results}
