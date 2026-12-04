"""Read only analytics for posts on the connected IDSSPL pages."""

import argparse
import base64
import json
import re
from datetime import UTC, datetime, timedelta, timezone
from pathlib import Path
from urllib.parse import parse_qs, urlparse

from playwright.sync_api import Error as BrowserError

from linkedin_automation.analytics_cli import count, labeled, text_lines
from linkedin_automation.browser import browser_page
from linkedin_automation.config import Settings


INDIA = timezone(timedelta(hours=5, minutes=30))
INSTAGRAM_HANDLE = 'idsspl_official'
LINKEDIN_COMPANY = '112565186'
FACEBOOK_PAGE = 'IDSSPLTechnology'
FACEBOOK_ID = '61575769619021'


def instagram_insights(text):
    lines = text_lines(text)
    try:
        start = lines.index('Views')
    except ValueError:
        return {}
    # A crossposted Facebook section must not be counted again as Instagram.
    end = lines.index('Facebook', start) if 'Facebook' in lines[start:] else len(lines)
    lines = lines[start:end]
    return {'views': labeled(lines, ['Views']), 'membersReached': labeled(lines, ['Viewers', 'Accounts reached']),
            'likes': labeled(lines, ['Likes']), 'comments': labeled(lines, ['Comments']),
            'clicks': labeled(lines, ['External link taps'])}


def linkedin_row(cells, href):
    if len(cells) != 12:
        return None
    match = re.fullmatch(rf'https://www\.linkedin\.com/company/{LINKEDIN_COMPANY}/admin/post-analytics/urn:li:activity:([0-9]+)/?', href or '')
    date = re.search(r'\b(\d{1,2})/(\d{1,2})/(20\d{2})\b', cells[0])
    if not match or not date:
        return None
    try:
        published = datetime(int(date[3]), int(date[1]), int(date[2]), 12, tzinfo=INDIA).astimezone(UTC).isoformat()
    except ValueError:
        return None
    rate = re.fullmatch(r'([0-9]+(?:\.[0-9]+)?)%', cells[11].strip())
    return {'postUrl': f'https://www.linkedin.com/feed/update/urn:li:activity:{match[1]}/',
            'insightsUrl': href, 'publishedAt': published, 'text': cells[0].split('Posted by')[0].strip()[:250],
            'metrics': {'impressions': count(cells[3]), 'views': count(cells[4]), 'clicks': count(cells[5]),
                        'reactions': count(cells[7]), 'comments': count(cells[8]), 'reposts': count(cells[9]),
                        'engagementRate': float(rate[1]) if rate else None}}


def facebook_insights(text):
    lines = [line.replace('\ufeff', '').strip() for line in text_lines(text)]
    if 'Crossposted post insights' in lines:
        return {'views': labeled(lines, ['Facebook views']),
                'reactions': None, 'likes': None, 'comments': None, 'clicks': None, 'membersReached': None}
    if 'Post insights' not in lines or 'Views over time' not in lines:
        return {}
    lines = lines[lines.index('Views over time'):]
    return {'views': labeled(lines, ['Views']), 'membersReached': labeled(lines, ['Viewers']),
            'reactions': labeled(lines, ['Reactions']), 'comments': labeled(lines, ['Comments']),
            'clicks': labeled(lines, ['Clicks'])}


def facebook_post_id(insights_url):
    url = urlparse(insights_url)
    if url.scheme != 'https' or url.hostname != 'www.facebook.com' or url.path != '/content/insights/' or url.port:
        return None
    encoded = parse_qs(url.query).get('content_id', [None])[0]
    try:
        decoded = base64.b64decode(encoded, validate=True).decode('ascii')
    except (ValueError, TypeError):
        return None
    match = re.fullmatch(rf'S:_I{FACEBOOK_ID}:(\d+)(?::\1)?', decoded)
    return match[1] if match else None


def date_from_post(text):
    match = re.search(r'\b([A-Z][a-z]{2}) (\d{1,2}) at \d{1,2}:\d{2}', text)
    if match:
        try:
            month = datetime.strptime(match[1], '%b').month
            year = datetime.now(INDIA).year
            return datetime(year, month, int(match[2]), 12, tzinfo=INDIA).astimezone(UTC).isoformat()
        except ValueError:
            pass
    return None


def instagram(page, limit, offset=0):
    page.goto(f'https://www.instagram.com/{INSTAGRAM_HANDLE}/', wait_until='domcontentloaded')
    try:
        page.get_by_text('Edit profile', exact=True).first.wait_for(timeout=8000)
    except BrowserError:
        return [], 'wrong_account_or_profile_unavailable', False
    if urlparse(page.url).path.rstrip('/') != f'/{INSTAGRAM_HANDLE}':
        return [], 'wrong_account_or_profile_unavailable', False
    posts = []
    stalled = 0
    for _ in range(30):
        before = len(posts)
        links = page.locator('a[href]').evaluate_all('nodes => nodes.map(a => a.href)')
        for link in links:
            match = re.fullmatch(rf'https://www\.instagram\.com/{INSTAGRAM_HANDLE}/(p|reel)/([A-Za-z0-9_-]+)/?', link)
            if match:
                # Instagram routes a direct /reel/ visit to the recommendation viewer.
                # /p/<shortcode>/ opens this account's own reel with its timestamp and insights.
                url = f'https://www.instagram.com/p/{match[2]}/'
                if url not in posts:
                    posts.append(url)
        if len(posts) > offset + limit:
            break
        stalled = stalled + 1 if len(posts) == before else 0
        if stalled >= 4:
            break
        page.mouse.wheel(0, 900)
        page.wait_for_timeout(450)
    output = []
    failures = []
    for url in posts[offset:offset + limit]:
        try:
            page.goto(url, wait_until='domcontentloaded')
            time_element = page.locator('time[datetime]').first
            time_element.wait_for(timeout=7000)
            if urlparse(page.url).path.rstrip('/') != urlparse(url).path.rstrip('/'):
                continue
            stamp = time_element.get_attribute('datetime')
            if not stamp:
                continue
            title = page.locator('main').first.inner_text()[:250]
            metrics = {}
            try:
                controls = page.get_by_text('View insights', exact=True).filter(visible=True)
                if controls.count() == 1:
                    controls.first.click(timeout=4000)
                    try:
                        page.get_by_text('Viewers', exact=True).first.wait_for(timeout=7000)
                    except BrowserError:
                        pass
                    if re.fullmatch(r'/insights/media/\d+/?', urlparse(page.url).path):
                        metrics = instagram_insights(page.locator('body').inner_text())
            except BrowserError:
                pass
            output.append({'platform': 'instagram', 'postUrl': url, 'publishedAt': stamp,
                           'text': title, 'metrics': metrics, 'source': 'Instagram post insights'})
        except (BrowserError, ValueError) as error:
            failures.append(f'{url}: {type(error).__name__}')
            continue
    return output, None if output else f'No readable Instagram posts in this batch: {failures[:2]}', len(posts) > offset + limit


def linkedin(page, limit, offset=0):
    url = f'https://www.linkedin.com/company/{LINKEDIN_COMPANY}/admin/analytics/updates/'
    page.goto(url, wait_until='domcontentloaded')
    if urlparse(page.url).path.rstrip('/') != urlparse(url).path.rstrip('/'):
        return [], 'company_admin_unavailable', False
    try:
        picker = page.get_by_role('button', name=re.compile(r'^Time range:')).first
        picker.wait_for(timeout=8000)
        picker.click()
        page.get_by_text('Last 12 months', exact=True).click()
        page.get_by_role('button', name='Update', exact=True).click()
    except BrowserError:
        pass
    output = []
    seen = set()
    while len(output) <= offset + limit:
        try:
            table = page.locator('table').filter(has=page.get_by_role('columnheader', name='Impressions'))
            table.wait_for(timeout=9000)
            rows = table.get_by_role('row').evaluate_all('''nodes => nodes.map(row => ({
                cells:[...row.querySelectorAll('th,td')].map(cell=>cell.innerText.trim()),
                href:row.querySelector('a[href*="/admin/post-analytics/"]')?.href||''
            }))''')
        except BrowserError:
            break
        for row in rows:
            item = linkedin_row(row['cells'], row['href'])
            if item and item['postUrl'] not in seen:
                seen.add(item['postUrl'])
                output.append({'platform': 'linkedin', **item, 'source': 'LinkedIn company post analytics'})
        if len(output) > offset + limit:
            break
        next_button = page.get_by_role('button', name='Next', exact=True)
        if not next_button.count() or not next_button.is_enabled():
            break
        next_button.click()
    selected = output[offset:offset + limit]
    for item in selected:
        try:
            page.goto(item['insightsUrl'], wait_until='domcontentloaded')
            if urlparse(page.url).path != urlparse(item['insightsUrl']).path:
                continue
            page.get_by_text('Organic discovery', exact=True).first.wait_for(timeout=7000)
            lines = text_lines(page.locator('main').first.inner_text())
            start = lines.index('Organic discovery') if 'Organic discovery' in lines else 0
            end = lines.index('Amplify your reach', start) if 'Amplify your reach' in lines[start:] else len(lines)
            item['metrics']['membersReached'] = labeled(lines[start:end], ['Members reached'], before=True)
        except BrowserError:
            pass
    return selected, None, len(output) > offset + limit


def facebook(page, limit, offset=0):
    url = f'https://www.facebook.com/{FACEBOOK_PAGE}/'
    output = []
    seen = set()
    failures = []
    for attempt in range(min(limit * 2, 14)):
        if len(output) >= limit:
            break
        try:
            page.goto(url, wait_until='domcontentloaded')
            page.get_by_text('Manage Page', exact=True).first.wait_for(timeout=9000)
            if urlparse(page.url).path.rstrip('/') != f'/{FACEBOOK_PAGE}':
                return output, 'page_admin_unavailable', False
            for _ in range(5):
                page.mouse.wheel(0, 1200)
                page.wait_for_timeout(700)
            controls = page.get_by_text('See insights and ads', exact=True).filter(visible=True)
            if not controls.count():
                break
            controls.nth(attempt % controls.count()).click()
            page.wait_for_url('**/content/insights/**', timeout=9000)
            post_id = facebook_post_id(page.url)
            if not post_id or post_id in seen:
                failures.append(f'duplicate_or_missing_id={post_id}')
                continue
            seen.add(post_id)
            page.wait_for_timeout(3500)
            body = page.locator('body').inner_text()
            title_match = re.search(r'(?:Post insights|Crossposted post insights).*?Idsspl Technologies Pvt\. Ltd\..*?\n(.{10,250})', body, re.S)
            output.append({'platform': 'facebook', 'postUrl': f'https://www.facebook.com/{FACEBOOK_PAGE}/posts/{post_id}/',
                           'insightsUrl': f'https://www.facebook.com/content/insights/?content_id={parse_qs(urlparse(page.url).query)["content_id"][0]}',
                           'publishedAt': date_from_post(body), 'text': title_match[1].strip()[:250] if title_match else '',
                           'metrics': facebook_insights(body), 'source': 'Facebook Page post insights'})
        except (BrowserError, ValueError, KeyError) as error:
            failures.append(f'{type(error).__name__}: {str(error)[:100]}')
            continue
    return output, None if output else f'No readable Page post insights: {failures[:2]}', False


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument('--request', type=Path, required=True)
    parser.add_argument('--profile-dir', type=Path, required=True)
    args = parser.parse_args()
    request = json.loads(args.request.read_text(encoding='utf-8'))
    platform = request['platform']
    if platform not in {'instagram', 'linkedin', 'facebook'}:
        raise ValueError('Unsupported owned analytics platform')
    settings = Settings(args.profile_dir, platform=platform, channel='chrome', headless=True,
                        action_timeout_ms=5000, navigation_timeout_ms=20000)
    with browser_page(settings, save_session=False) as page:
        posts, warning, has_more = {'instagram': instagram, 'linkedin': linkedin, 'facebook': facebook}[platform](
            page, min(15, request.get('limit', 12)), max(0, int(request.get('offset', 0))))
    output = Path(request['resultFile'])
    output.write_text(json.dumps({'posts': posts, 'warning': warning, 'hasMore': has_more}), encoding='utf-8')


if __name__ == '__main__':
    main()
