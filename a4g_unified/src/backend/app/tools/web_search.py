"""Search public summaries using the submitted keywords and report provider outcomes."""
import asyncio
import html
import os
import re
from itertools import zip_longest
from urllib.parse import urlsplit
from xml.etree import ElementTree

import httpx


BRAVE = 'Brave Search'
BING = 'Bing 网页搜索'
NEWS = 'Google 新闻'
CJK = re.compile(r'[\u3400-\u9fff]+')
RECENT = re.compile(
    r'最近|近期|最新|今日|今天|实时|近况|去世|逝世|死讯|死了|讣告|'
    r'\b(?:recent|latest|today|current|death|died|dead|obituary)\b', re.I)
# Conversational wording and event words alone cannot establish the subject of a result.
QUERY_FILLER = re.compile(
    r'帮我|请问|好耶|核实|查证|是否|有无|有没有|是不是真的|是真的吗|怎么样|怎么回事|'
    r'最近|近期|最新|今日|今天|实时|新闻|消息|报道|去世|逝世|死讯|死了|讣告|了吗|'
    r'\b(?:a|an|and|or|is|are|was|were|has|the|in|on|what|when|how|'
    r'recent|latest|today|current|news|about|death|died|dead|obituary)\b', re.I)


class SearchUnavailable(ValueError):
    def __init__(self, attempts):
        self.attempts = attempts
        super().__init__('检索服务均不可用')


def _plain(value):
    if not isinstance(value, str):
        return ''
    # Preserve words within inline highlights, separate adjacent block items in RSS.
    value = re.sub(r'</(?:li|p|div)>|<br\s*/?>', ' ', value, flags=re.I)
    return ' '.join(html.unescape(re.sub(r'<[^>]*>', '', value)).split())[:1200]


def _rss_rows(content):
    channel = ElementTree.fromstring(content).find('channel')
    if channel is None:
        raise ValueError('缺少 RSS 频道')
    return [{'title': item.findtext('title'), 'url': item.findtext('link'),
             'snippet': item.findtext('description'), 'published': item.findtext('pubDate'),
             'publisher': item.findtext('source')} for item in channel.findall('item')]


def _relevant(query, title, snippet):
    subject = QUERY_FILLER.sub(' ', query).casefold()
    chinese_pairs = {word[i:i+2] for word in CJK.findall(subject) for i in range(len(word)-1)}
    words = set(re.findall(r'[a-z0-9][a-z0-9.+#-]*', subject))
    # Keep feeds usable for intentionally broad requests such as “今日新闻”.
    if not chinese_pairs and not words:
        return True
    body = (title + ' ' + snippet).casefold()
    if words.intersection(re.findall(r'[a-z0-9][a-z0-9.+#-]*', body)):
        return True
    return bool(chinese_pairs) and sum(pair in body for pair in chinese_pairs) >= min(2, len(chinese_pairs))


def _usable(query, rows):
    results = []
    seen = set()
    for row in rows:
        title, snippet = _plain(row.get('title')), _plain(row.get('snippet'))
        url = row.get('url')
        if not title or not snippet or not isinstance(url, str) or url in seen:
            continue
        try:
            parts = urlsplit(url)
            valid_url = parts.scheme in ('http', 'https') and parts.hostname and parts.username is None
        except ValueError:
            continue
        if not valid_url or not _relevant(query, title, snippet):
            continue
        result = {'title': title, 'snippet': snippet, 'url': url}
        for field in ('published', 'publisher'):
            value = _plain(row.get(field))
            if value:
                result[field] = value[:150]
        results.append(result)
        seen.add(url)
        if len(results) == 5:
            break
    return results


async def _fetch(client, provider, query, key):
    if provider == BRAVE:
        response = await client.get('https://api.search.brave.com/res/v1/web/search',
                                    params={'q': query, 'count': 5}, headers={'X-Subscription-Token': key})
        response.raise_for_status()
        rows = response.json().get('web', {}).get('results', [])
        if not isinstance(rows, list):
            raise ValueError('无效结果列表')
        return [{'title': row.get('title'), 'url': row.get('url'), 'snippet': row.get('description'),
                 'published': row.get('page_age')} for row in rows if isinstance(row, dict)]
    if provider == BING:
        response = await client.get('https://www.bing.com/search', params={'q': query, 'format': 'rss'})
    else:
        locale = {'hl': 'zh-CN', 'gl': 'CN', 'ceid': 'CN:zh-Hans'} if CJK.search(query) else {
            'hl': 'en-US', 'gl': 'US', 'ceid': 'US:en'}
        response = await client.get('https://news.google.com/rss/search', params={'q': query, **locale})
    response.raise_for_status()
    return _rss_rows(response.content)


async def _attempt(client, provider, query, key):
    try:
        results = _usable(query, await _fetch(client, provider, query, key))
        return {'provider': provider, 'status': 'ok' if results else 'empty', 'count': len(results)}, results
    except httpx.HTTPStatusError as exc:
        reason = f'HTTP {exc.response.status_code}'
    except httpx.TimeoutException:
        reason = '请求超时'
    except (httpx.RequestError, OSError):
        reason = '网络连接失败'
    except (ValueError, ElementTree.ParseError, AttributeError):
        reason = '响应格式异常'
    return {'provider': provider, 'status': 'unavailable', 'count': 0, 'reason': reason}, []


async def search_web(query):
    key = os.environ.get('BRAVE_SEARCH_API_KEY', '').strip()
    primary = BRAVE if key else BING
    first = [NEWS, primary] if RECENT.search(query) else [primary]
    async with httpx.AsyncClient(timeout=7, headers={'User-Agent': 'A4G-workbench/1.0'}) as client:
        outcomes = list(await asyncio.gather(*(_attempt(client, name, query, key) for name in first)))
        for fallback in (BING, NEWS):
            if any(rows for _, rows in outcomes):
                break
            if fallback not in first:
                outcomes.append(await _attempt(client, fallback, query, key))

    attempts = [status for status, _ in outcomes]
    if all(status['status'] == 'unavailable' for status in attempts):
        raise SearchUnavailable(attempts)
    providers = [status['provider'] for status, rows in outcomes if rows]
    if not providers:
        providers = [status['provider'] for status in attempts if status['status'] == 'empty']
    # Alternate news and general results so the five-item cap keeps both sources visible.
    results, urls, titles = [], set(), set()
    for group in zip_longest(*(rows for _, rows in outcomes)):
        for row in group:
            if row and row['url'] not in urls and row['title'] not in titles:
                results.append(row)
                urls.add(row['url'])
                titles.add(row['title'])
    return {'provider': ' / '.join(providers), 'results': results[:5], 'attempts': attempts}
