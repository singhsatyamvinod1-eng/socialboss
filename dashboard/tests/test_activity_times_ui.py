"""Event timestamps across screens; all API traffic is intercepted with fixtures."""
import re
from pathlib import Path
from urllib.parse import urlparse

from playwright.sync_api import expect, sync_playwright

PUBLIC = Path(__file__).resolve().parents[1] / 'public'
CREATED = '2026-12-03T04:30:00.000Z'
PUBLISHED = '2026-12-04T05:00:00.000Z'
UPDATED = '2026-12-04T05:01:00.000Z'
CHECKED = '2026-12-04T06:00:00.000Z'
FINISHED = '2026-12-04T06:02:00.000Z'
DELETED = '2026-12-04T07:00:00.000Z'


def post(identifier, placement='post', status='published'):
    return dict(id=identifier, platform='instagram', placement=placement, status=status,
        text=f'Fixture {identifier}', media=[], createdAt=CREATED, updatedAt=UPDATED,
        publishedAt=PUBLISHED if status == 'published' else None, timezone='Asia/Kolkata',
        postUrl=f'https://www.instagram.com/p/{identifier}/', folder=f'2026-12-03/{identifier}')


posts = [post('published'), post('draft', status='draft'), post('story', placement='story')]
counts = dict(impressions=100, clicks=2, likes=8, comments=1, membersReached=50, engagementRate=11)
state = dict(token='fixture', posts=posts, offline=False, worker=None, scheduler='disabled', storageRoot='fixture',
    accounts=[dict(id='instagram', name='Instagram', publishing=True, login=True,
        session='saved', hasSavedSession=True, lastSaved=CREATED)],
    accountResult=dict(platform='instagram', ok=True, message='Login verified.', at=UPDATED),
    features=dict(engagement=True, analytics=True, liveAnalytics=True, commentHistory=True),
    analytics=dict(revision=1, liveRevision=1,
        sync=dict(status='completed', startedAt=CHECKED, finishedAt=FINISHED,
            eligible=1, total=1, checked=1, measured=1, results=[])),
    commentHistory=dict(lastAutoDate='2026-12-04', timezone='Asia/Kolkata',
        check=dict(status='completed', startedAt=CHECKED, finishedAt=FINISHED, message='Checked one comment.'),
        summary=dict(tracked=1, likes=2, likesKnown=1, replies=0, repliesKnown=1),
        entries=[dict(id='comment', status='confirmed', text='A saved comment.', createdAt=CREATED,
            deletedAt=DELETED, lastCheckedAt=CHECKED, latest=dict(likes=2, replies=[]),
            post=dict(postUrl='https://www.instagram.com/p/published/'), hashtags=[])]))
report = dict(scope='saved-posts', range='all', from_=None, to='2026-12-04', platform='all',
    timezone='Asia/Kolkata', summary=counts, trackedPosts=1, measuredPosts=1,
    coverage={key: dict(measured=1, total=1) for key in counts}, recentUpdates=[],
    channels=[dict(id='instagram', name='Instagram', measuredAt=CHECKED, source='Connected post', **counts)],
    postDetails=[dict(platform='instagram', text='Measured fixture', postUrl='https://www.instagram.com/p/published/',
        publishedAt=PUBLISHED, recordedAt=CHECKED, source='Connected post', **counts)])
report['from'] = report.pop('from_')
unexpected = []


def route_request(route):
    path = urlparse(route.request.url).path
    if path == '/api/state':
        return route.fulfill(json=state)
    if path == '/api/analytics':
        return route.fulfill(json=report)
    if path == '/api/posts/published/engagement':
        return route.fulfill(json=dict(syncedAt=CHECKED, liked=False,
            comments=[dict(id='native', author='Alice', text='Native timestamp.', time=PUBLISHED, actionable=True),
                dict(id='unknown', author='Bob', text='No native time supplied.', time=None, actionable=False)]))
    if path.startswith('/api/'):
        unexpected.append((route.request.method, path))
        return route.fulfill(status=404, json=dict(error='Unexpected fixture request'))
    file = PUBLIC / ('index.html' if path == '/' else path.lstrip('/'))
    types = {'.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8',
        '.css': 'text/css', '.svg': 'image/svg+xml', '.png': 'image/png'}
    return route.fulfill(body=file.read_bytes(), content_type=types.get(file.suffix, 'text/plain'))


with sync_playwright() as playwright:
    browser = playwright.chromium.launch(headless=True)
    page = browser.new_page(viewport=dict(width=1440, height=1000), timezone_id='Asia/Kolkata')
    page.add_init_script("""const RealDate=Date;window.Date=class extends RealDate{
      constructor(...args){super(...(args.length?args:['2026-12-04T10:00:00Z']));}
      static now(){return new RealDate('2026-12-04T10:00:00Z').valueOf();}};""")
    errors = []
    page.on('pageerror', lambda error: errors.append(str(error)))
    page.route('http://socialboss.test/**', route_request)
    page.goto('http://socialboss.test/#posts')
    expect(page.locator('#all-posts .post-row')).to_have_count(2)

    def timestamp(locator, expected):
        expect(locator).to_have_attribute('datetime', expected)
        expect(locator).to_contain_text('2026')
        expect(locator).to_contain_text(re.compile(r'\d{1,2}:\d{2}'))
        expect(locator).to_contain_text(re.compile(r'GMT\+5:30|IST'))

    timestamp(page.locator('#all-posts time').first, PUBLISHED)
    timestamp(page.locator('#all-posts time').nth(1), UPDATED)
    page.locator('#all-posts [data-details="published"][aria-label="View post details"]').click()
    expect(page.locator('#details-content .detail-facts')).to_contain_text('Published')
    expect(page.locator('#details-content .detail-facts')).to_contain_text('Last updated')
    expect(page.locator('#details-content .detail-facts')).to_contain_text('2026')
    timestamp(page.locator('#comments-list .comment-card').first.locator('time'), PUBLISHED)
    expect(page.locator('#comments-list .comment-card').nth(1).locator('time')).to_have_count(0)
    page.get_by_role('button', name='Close details', exact=True).click()
    page.get_by_role('link', name='Meta stories', exact=True).click()
    timestamp(page.locator('#story-list time'), PUBLISHED)
    page.get_by_role('link', name='Overview', exact=True).click()
    timestamp(page.locator('#recent-posts time').first, PUBLISHED)

    page.get_by_role('link', name='Comment history', exact=True).click()
    timestamp(page.locator('#comment-history-times time').first, CHECKED)
    timestamp(page.locator('#comment-history-times time').nth(1), FINISHED)
    timestamp(page.locator('#comment-history-list time').filter(has_text='Deleted'), DELETED)
    page.get_by_role('link', name='Analytics', exact=True).click()
    timestamp(page.locator('#analytics-posts time').filter(has_text='Published'), PUBLISHED)
    timestamp(page.locator('#analytics-posts time').filter(has_text='Measured'), CHECKED)
    page.locator('.analytics-details summary').filter(has_text='Collection details').click()
    expect(page.locator('#analytics-sync-status')).to_contain_text('2026')
    expect(page.locator('#analytics-sync-status')).to_contain_text(re.compile(r'\d{1,2}:\d{2}'))
    page.get_by_role('link', name='Accounts', exact=True).click()
    timestamp(page.locator('#account-result time'), UPDATED)

    # Invalid/missing dates must not break the full-page render or invent an event time.
    state['accountResult']['at'] = 'not-a-date'
    state['commentHistory']['check']['finishedAt'] = None
    page.reload()
    expect(page.locator('#account-result')).to_contain_text('Login verified.')
    expect(page.locator('#account-result time')).to_have_count(0)
    for width in (390, 320):
        page.set_viewport_size(dict(width=width, height=844))
        for view in ('overview', 'posts', 'stories', 'history', 'analytics', 'accounts'):
            page.locator(f'.sidebar [data-view="{view}"]').click()
            expect(page.locator(f'#view-{view}')).to_be_visible()
            assert page.evaluate('document.documentElement.scrollWidth <= innerWidth'), (view, width)
    assert not unexpected, unexpected
    assert not errors, errors
    browser.close()

print('PASS: dated post/story rows, post details, native comments, history checks/deletion, analytics measurement/sync, account actions, invalid dates and mobile layout.')
