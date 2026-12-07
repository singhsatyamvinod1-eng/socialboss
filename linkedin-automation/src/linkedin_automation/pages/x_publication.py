"""Verify an X publication by matching the account's own visible profile posts."""

from datetime import datetime, timedelta
import re
from urllib.parse import urljoin, urlparse

from playwright.sync_api import Error as BrowserError


def status_url(value, base='https://x.com/', handle=None):
    parsed = urlparse(urljoin(base, value or ''))
    match = re.fullmatch(r'/([A-Za-z0-9_]+)/status/([0-9]+)/?', parsed.path)
    if (parsed.scheme != 'https' or parsed.hostname not in {'x.com', 'www.x.com'} or parsed.username
            or parsed.password or parsed.port or not match or (handle and match[1].lower() != handle.lower())):
        return None
    return f'https://x.com/{match[1]}/status/{match[2]}'


def timestamp(value):
    try:
        parsed = datetime.fromisoformat(value)
        return parsed if parsed.tzinfo is not None else None
    except (ValueError, TypeError):
        return None


def is_create_request(request):
    """Recognize the submit request issued by X's own page; never send it ourselves."""
    parsed = urlparse(request.url)
    return (request.method == 'POST' and parsed.scheme == 'https'
            and parsed.hostname in {'x.com', 'www.x.com', 'api.x.com', 'twitter.com', 'api.twitter.com'}
            and bool(re.fullmatch(r'/(?:i/api/)?(?:graphql/[^/]+/CreateTweet|1\.1/statuses/update\.json)/?', parsed.path)))


class XSubmissionCheck:
    """Keep only a sanitized diagnostic from the browser's existing submit request."""

    def __init__(self, page):
        self.page = page
        self.observed = False
        self.failed = False
        self.http_status = None
        self.finished = []
        self.listeners = {'request': self.request, 'response': self.response,
                          'requestfailed': self.request_failed, 'requestfinished': self.request_finished}

    def __enter__(self):
        for event, listener in self.listeners.items():
            self.page.on(event, listener)
        return self

    def __exit__(self, *_):
        for event, listener in self.listeners.items():
            self.page.remove_listener(event, listener)

    def request(self, request):
        if is_create_request(request):
            self.observed = True

    def response(self, response):
        if is_create_request(response.request):
            self.http_status = response.status

    def request_failed(self, request):
        if is_create_request(request):
            self.failed = True

    def request_finished(self, request):
        if is_create_request(request):
            self.finished.append(request)

    def rejection(self):
        if self.http_status is not None and self.http_status >= 400:
            return f'X returned HTTP {self.http_status} for the post submission.'
        for request in self.finished:
            try:
                response = request.response()
                data = response.json() if response else None
            except (BrowserError, ValueError):
                continue
            if not isinstance(data, dict) or not isinstance(data.get('errors'), list) or not data['errors']:
                continue
            codes = sorted({error['code'] for error in data['errors'] if isinstance(error, dict)
                            and type(error.get('code')) is int and 0 < error['code'] < 100000})[:5]
            return 'X returned a posting error' + (f' (code {", ".join(map(str, codes))}).' if codes else '.')
        return None

    def diagnostic(self):
        if self.failed and self.http_status is None:
            return 'The post request ended without a response from X.'
        if self.http_status is not None:
            return f'X returned HTTP {self.http_status}, but the post could not be verified.'
        if self.observed:
            return 'X started the post request but no response was observed.'
        return 'No recognized X post request was observed after clicking Post.'


def profile_handle(page, timeout=8000):
    links = page.locator('a[data-testid="AppTabBar_Profile_Link"]').or_(
        page.get_by_role('navigation', name='Primary', exact=True).get_by_role(
            'link', name='Profile', exact=True)
    ).filter(visible=True)
    links.first.wait_for(state='visible', timeout=timeout)
    paths = {link.get_attribute('href') for link in links.all()}
    if len(paths) == 1:
        match = re.fullmatch(r'/([A-Za-z0-9_]{1,15})/?', next(iter(paths)) or '')
        if match:
            return match[1]
    return None


PROFILE_ROWS = '''articles => articles.flatMap(article => {
  const header = article.querySelector('[data-testid="User-Name"]');
  const time = header?.querySelector('time');
  const link = time?.closest('a')?.getAttribute('href');
  const author = header?.querySelector('a[href]')?.getAttribute('href');
  const caption = article.querySelector('[data-testid="tweetText"]')?.innerText || '';
  if (!link || !author) return [];
  return [{link, author, caption, timestamp: time.dateTime,
    photos: article.querySelectorAll('[data-testid="tweetPhoto"]').length,
    video: Boolean(article.querySelector('[data-testid="videoPlayer"],video')),
    context: article.querySelector('[data-testid="socialContext"]')?.innerText || ''}];
})'''


def check_profile(page, post, attempted_at, *, handle=None, timeout=12000):
    attempt = timestamp(attempted_at)
    if attempt is None:
        return {'status': 'inconclusive'}
    start, end = attempt - timedelta(seconds=15), attempt + timedelta(minutes=3)
    candidates, covered = {}, False
    try:
        if not handle:
            page.goto('https://x.com/home', wait_until='domcontentloaded', timeout=timeout)
            handle = profile_handle(page, timeout)
        if not handle:
            return {'status': 'inconclusive'}
        page.goto(f'https://x.com/{handle}', wait_until='domcontentloaded', timeout=timeout)
        if (urlparse(page.url).hostname not in {'x.com', 'www.x.com'}
                or urlparse(page.url).path.strip('/').lower() != handle.lower()):
            return {'status': 'inconclusive'}
        articles = page.locator('article[data-testid="tweet"]').filter(visible=True)
        articles.first.wait_for(state='visible', timeout=timeout)
        for _ in range(5):
            rows = articles.evaluate_all(PROFILE_ROWS)
            for row in rows:
                if row['author'].rstrip('/').lower() != f'/{handle}'.lower() or row['context'].strip():
                    continue
                at = timestamp(row['timestamp'])
                url = status_url(row['link'], handle=handle)
                if at is None or not url:
                    continue
                if at < start:
                    covered = True
                same_media = row['video'] if post.video else not row['video'] and row['photos'] == len(post.images)
                if start <= at <= end and row['caption'].strip() == post.caption.strip() and same_media:
                    candidates[url] = at.isoformat()
            if covered:
                break
            page.evaluate('window.scrollBy(0, Math.max(innerHeight * 0.8, 480))')
            page.wait_for_timeout(550)
    except (BrowserError, ValueError):
        return {'status': 'inconclusive'}
    if len(candidates) == 1 and covered:
        url, at = next(iter(candidates.items()))
        return {'status': 'published', 'post_url': url, 'published_at': at}
    return {'status': 'not_found' if covered and not candidates else 'inconclusive'}
