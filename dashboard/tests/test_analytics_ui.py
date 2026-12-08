"""Six social account metrics, filters, import and responsive layout using local fixtures."""
import json
import subprocess
from pathlib import Path
from urllib.parse import parse_qs, urlparse

from playwright.sync_api import sync_playwright

ROOT = Path(__file__).resolve().parents[2]
PUBLIC = ROOT / 'dashboard' / 'public'
script = """
import { buildSocialAnalytics } from './dashboard/lib/social-analytics.js';
import { buildLiveReport } from './dashboard/lib/live-analytics.js';
const base={from:'2026-09-09',to:'2026-10-08',recordedAt:'2026-10-08T11:00:00Z',source:'Native account export'};
const records=[{...base,platform:'instagram',impressions:1000,clicks:20,likes:70,comments:10,membersReached:600},
 {...base,platform:'linkedin',impressions:2000,clicks:20,likes:60,comments:20,membersReached:1000},
 {...base,platform:'facebook',impressions:3000,clicks:0,likes:30,comments:0,membersReached:2000},
 {...base,platform:'x',impressions:4000,clicks:40,likes:40,comments:20,membersReached:2500},
 {...base,platform:'instagram',from:'2026-10-02',impressions:100,likes:4,comments:0,clicks:null,membersReached:null},
 {...base,platform:'x',from:null,impressions:200,likes:7,comments:4,clicks:1,membersReached:50,source:'<script>Account export</script>'}];
const reports={};
for(const range of ['7','30','90','all','recent']) for(const platform of ['all','instagram','linkedin','facebook','x'])
 for(const to of ['2026-10-08','2026-10-07']) reports[[range,platform,to].join('|')]=
  buildSocialAnalytics(records,{range,platform,to,now:Date.parse('2026-10-08T12:00:00Z')});
for(const from of ['2026-09-09','2026-10-02']) reports[['custom','instagram','2026-10-08',from].join('|')]=
  buildSocialAnalytics(records,{range:'custom',platform:'instagram',from,to:'2026-10-08',now:Date.parse('2026-10-08T12:00:00Z')});
reports.cohort = buildLiveReport(buildSocialAnalytics([], {range:'all',now:Date.parse('2026-10-08T12:00:00Z')}),
 ['one','two','three'].map(id=>({platform:'instagram',status:'published',postUrl:`https://www.instagram.com/p/${id}/`,publishedAt:'2026-10-08T08:00:00Z'})),
 {'instagram:/p/one':{views:100,likes:10,comments:0,membersReached:80},
  'instagram:/p/two':{views:300,likes:2,comments:4,membersReached:160},
  'instagram:/p/three':{views:500,likes:null,comments:100}});
console.log(JSON.stringify(reports));
"""
reports = json.loads(subprocess.run(['node', '--input-type=module', '-e', script], cwd=ROOT,
    check=True, capture_output=True, text=True, encoding='utf-8').stdout)
requests = []
fail_read = False
revision = 0
live = False
synced = False
cohort = False


def route_request(route):
    global fail_read, revision, synced
    url = urlparse(route.request.url)
    path = url.path
    if path == '/api/state':
        return route.fulfill(json=dict(token='fixture', posts=[],
            accounts=[dict(id=key, name=key, session='saved', login=True, publishing=True)
                for key in ['instagram', 'linkedin', 'facebook', 'x']],
            worker=None, features=dict(commentHistory=True, analytics=True, liveAnalytics=live),
            analytics=dict(revision=0 if live else revision, liveRevision=int(synced),
                sync=dict(status='completed', eligible=1, total=1, measured=1, checked=1,
                    results=[dict(platform='LinkedIn', measured=1, checked=1)]) if synced else None),
            commentHistory=dict(timezone='Asia/Kolkata', lastAutoDate='2026-10-08', entries=[]), storageRoot='fixture'))
    if path == '/api/analytics':
        query = parse_qs(url.query)
        key = '|'.join(query[name][0] for name in ['range', 'platform', 'to'] + (['from'] if query['range'][0] == 'custom' else []))
        requests.append(dict(path=path, key=key))
        if fail_read:
            fail_read = False
            return route.fulfill(status=503, json=dict(error='Read interrupted.'))
        report = reports[key]
        if cohort:
            return route.fulfill(json=reports['cohort'])
        if live:
            counts = dict(impressions=123 if synced else None, views=None, likes=None, reactions=None,
                          comments=0 if synced else None, clicks=None, membersReached=None, engagementRate=None)
            return route.fulfill(json={**report, 'scope': 'saved-posts', 'trackedPosts': 1,
                'channels': [{**channel, 'metricCoverage': dict(impressions=int(synced and channel['id'] == 'linkedin'))}
                    for channel in report['channels']],
                'measuredPosts': int(synced), 'summary': counts,
                'coverage': {key: dict(measured=int(value is not None), total=1) for key, value in counts.items()}})
        return route.fulfill(json=report)
    if path == '/api/analytics/sync':
        assert route.request.post_data_json == dict(range='all', platform='all', to='2026-10-08')
        synced = True
        return route.fulfill(status=202, json=dict(started=True))
    if path == '/api/analytics/import':
        requests.append(dict(path=path, body=route.request.post_data_json))
        revision += 1
        recent = reports['7|instagram|2026-10-08']['recentUpdates']
        recent.insert(0, {**recent[0], 'source': 'Fresh CSV import', 'recordedAt': '2026-10-08T12:00:00Z'})
        return route.fulfill(json=dict(imported=1, revision=revision))
    file = PUBLIC / ('index.html' if path == '/' else path.lstrip('/'))
    types = {'.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css', '.svg': 'image/svg+xml'}
    return route.fulfill(body=file.read_bytes(), content_type=types.get(file.suffix, 'text/plain'))


with sync_playwright() as playwright:
    browser = playwright.chromium.launch(channel='chrome')
    page = browser.new_page(viewport=dict(width=1440, height=1000))
    page.add_init_script("""const RealDate=Date;window.Date=class extends RealDate{
      constructor(...args){super(...(args.length?args:['2026-10-08T12:00:00Z']));}
      static now(){return new RealDate('2026-10-08T12:00:00Z').valueOf();}};""")
    errors = []
    page.on('pageerror', lambda error: errors.append(str(error)))
    page.route('http://socialboss.test/**', route_request)
    page.goto('http://socialboss.test/#analytics')
    assert page.locator('html').get_attribute('data-theme') == 'dark'
    page.wait_for_function('document.querySelector("#analytics-status").textContent.includes("4 platform reports loaded")')
    view = page.locator('#view-analytics')
    assert page.get_by_role('heading', name='Social media analytics.', exact=True).is_visible()
    assert view.locator('.analytics-panel').count() == 0
    labels = ['Impressions', 'Clicks', 'Likes', 'Comments', 'Engagement rate', 'Members reached']
    cards = view.locator('.stat-card')
    assert cards.count() == 6
    assert view.locator('.stat-label').all_text_contents() == labels

    def value(label):
        return cards.filter(has=page.get_by_text(label, exact=True)).locator('.stat-number').inner_text()

    assert value('Impressions') == '10,000'
    assert value('Clicks') == '80'
    assert value('Likes') == '200'
    assert value('Comments') == '50'
    assert value('Engagement rate') == '3.3%'
    assert value('Members reached') == '6,100'
    assert 'audiences may overlap' in view.inner_text()
    assert 'Confirmed Socialboss comments' not in view.inner_text()
    assert view.locator('script').count() == 0
    assert not page.locator('#analytics-recent-view').is_visible()
    assert page.locator('#analytics-range option[value=recent]').inner_text() == 'Recent updates'
    page.select_option('#analytics-range', 'recent')
    page.wait_for_function('document.querySelector("#analytics-status").textContent.includes("6 latest imports")')
    assert view.get_by_role('heading', name='Recent updates', exact=True).is_visible()
    assert not page.locator('#analytics-stats').is_visible()
    assert not page.locator('#analytics-to').is_visible()
    assert not page.locator('#analytics-import-help').is_visible()
    assert 'range=recent' in page.locator('#export-analytics').get_attribute('href')
    assert page.locator('#analytics-recent-updates article').count() == 6
    assert '<script>Account export</script>' in page.locator('#analytics-recent-updates').inner_text()
    assert page.locator('#analytics-recent-updates script').count() == 0
    page.select_option('#analytics-range', '30')
    page.wait_for_function('document.querySelector("#analytics-status").textContent.includes("4 platform reports loaded")')
    assert page.locator('#analytics-stats').is_visible()
    assert page.locator('#analytics-to').is_visible()
    assert not page.locator('#analytics-recent-view').is_visible()
    assert all(item['path'] != '/api/comment-history/check' for item in requests)
    artifacts = ROOT / 'dashboard' / 'test-artifacts'
    artifacts.mkdir(exist_ok=True)
    page.screenshot(path=str(artifacts / 'analytics-desktop.png'), full_page=True)
    for platform, expected in [('instagram', '10%'), ('facebook', '1%'), ('linkedin', '5%'), ('x', '2.5%')]:
        page.select_option('#analytics-platform', platform)
        page.wait_for_function('(name) => document.querySelector("#analytics-status").textContent.startsWith(name)',
            arg=dict(instagram='Instagram', facebook='Facebook', linkedin='LinkedIn', x='X')[platform])
        assert value('Engagement rate') == expected
        assert page.locator('#analytics-recent-updates .analytics-update-title strong').all_text_contents() == [
            dict(instagram='Instagram', facebook='Facebook', linkedin='LinkedIn', x='X')[platform] + ' analytics updated'
        ] * page.locator('#analytics-recent-updates article').count()
    page.select_option('#analytics-platform', 'instagram')
    assert page.locator('#analytics-from').is_enabled()
    assert page.locator('#analytics-from').input_value() == '2026-09-09'
    page.locator('#analytics-from').fill('2026-10-02')
    page.locator('#analytics-from').dispatch_event('change')
    assert page.locator('#analytics-range').input_value() == 'custom'
    page.wait_for_function('document.querySelector("#analytics-status").textContent.includes("2026-10-02 to 2026-10-08")')
    assert value('Likes') == '4'
    assert parse_qs(urlparse(page.locator('#export-analytics').get_attribute('href')).query) == {
        'range': ['custom'], 'platform': ['instagram'], 'from': ['2026-10-02'], 'to': ['2026-10-08']}
    assert 'from=2026-10-02' in page.locator('#template-analytics').get_attribute('href')
    page.select_option('#analytics-range', '7')
    page.wait_for_function('document.querySelector("#analytics-status").textContent.includes("2026-10-02")')
    assert value('Engagement rate') == '—'
    assert value('Clicks') == '—'
    assert value('Comments') == '0'
    assert value('Members reached') == '—'
    export_url = page.locator('#export-analytics').get_attribute('href')
    assert parse_qs(urlparse(export_url).query) == dict(range=['7'], platform=['instagram'], to=['2026-10-08'])
    assert '/api/analytics/template?' in page.locator('#template-analytics').get_attribute('href')
    csv = 'platform,from,to,impressions,clicks,likes,comments,membersReached,source\ninstagram,2026-10-02,2026-10-08,100,,4,0,,Instagram Insights\n'
    page.locator('#analytics-file').set_input_files(dict(name='metrics.csv', mimeType='text/csv', buffer=csv.encode()))
    page.get_by_text('Imported 1 platform report. Select the matching dates to view them.', exact=True).wait_for()
    assert next(item for item in requests if item['path'] == '/api/analytics/import')['body'] == dict(csv=csv)
    page.wait_for_function('document.querySelector("#analytics-recent-updates .analytics-update-period").textContent.includes("Fresh CSV import")')
    page.locator('#analytics-to').fill('2026-10-07')
    page.locator('#analytics-to').dispatch_event('change')
    page.wait_for_function('document.querySelector("#analytics-status").textContent.includes("No metrics imported")')
    assert all(value(label) == '—' for label in labels)
    assert page.locator('#analytics-recent-updates article').count() > 0
    page.locator('#analytics-to').fill('2026-10-08')
    page.locator('#analytics-to').dispatch_event('change')
    page.wait_for_function('document.querySelector("#analytics-status").textContent.includes("2026-10-08")')
    for width in [390, 360]:
        page.set_viewport_size(dict(width=width, height=844))
        assert page.evaluate('document.documentElement.scrollWidth <= innerWidth'), width
        assert page.get_by_role('link', name='Analytics', exact=True).is_visible()
    page.screenshot(path=str(artifacts / 'analytics-mobile.png'), full_page=True)
    assert page.evaluate('document.documentElement.scrollWidth <= innerWidth')
    assert page.locator('html').get_attribute('data-theme') == 'dark'
    page.screenshot(path=str(artifacts / 'analytics-dark-mobile.png'), full_page=True)
    fail_read = True
    page.select_option('#analytics-range', '90')
    page.get_by_text('Read interrupted. Previous saved report remains visible. Use Refresh report to retry.', exact=True).wait_for()
    page.get_by_role('button', name='Refresh report', exact=True).click()
    page.wait_for_function('document.querySelector("#analytics-status").textContent.includes("No metrics imported")')
    page.select_option('#analytics-platform', 'x')
    page.select_option('#analytics-range', 'all')
    page.wait_for_function('document.querySelector("#analytics-status").textContent.includes("All time")')
    assert value('Likes') == '7'
    assert value('Engagement rate') == '6%'
    page.select_option('#analytics-range', 'recent')
    page.wait_for_function('document.querySelector("#analytics-status").textContent.includes("Recent updates")')
    assert page.locator('#analytics-recent-updates .analytics-update-title strong').all_text_contents() == ['X analytics updated', 'X analytics updated']
    assert page.evaluate('document.documentElement.scrollWidth <= innerWidth')
    page.screenshot(path=str(artifacts / 'analytics-recent-mobile.png'), full_page=True)
    reports['recent|all|2026-10-08']['recentUpdates'] = []
    page.select_option('#analytics-platform', 'all')
    page.get_by_text('No analytics updates yet for this selection. Import a metrics CSV to see your latest reports here.', exact=True).wait_for()
    live = True
    page.reload()
    page.get_by_text('Select Sync live metrics', exact=False).wait_for()
    assert page.locator('#analytics-range').input_value() == 'all'
    page.get_by_role('button', name='Sync live metrics', exact=True).click()
    page.get_by_text('Collection details', exact=True).click()
    page.get_by_text('Sync complete: read metrics for 1 of 1 posts.', exact=False).wait_for()
    page.get_by_text('123', exact=True).wait_for()
    assert value('Impressions') == '123'
    assert '1 of 1 posts · LinkedIn' in cards.filter(has=page.get_by_text('Impressions', exact=True)).inner_text()
    assert 'Saved post totals, not full account totals.' in page.locator('#analytics-basis').inner_text()
    assert value('Comments') == '0'
    assert value('Engagement rate') == '—'
    cohort = True
    page.reload()
    page.get_by_text('4%', exact=True).wait_for()
    assert value('Engagement rate') == '4%'
    assert 'Likes and comments ÷ views · 2 of 3 posts' in cards.filter(has=page.get_by_text('Engagement rate', exact=True)).inner_text()
    assert value('Average post reach') == '120'
    assert '2 of 3 posts measured · average per post, not unique people' in cards.filter(has=page.get_by_text('Average post reach', exact=True)).inner_text()
    assert 'Unique reach cannot be combined across posts' not in view.inner_text()
    for width in [1440, 390, 360]:
        page.set_viewport_size(dict(width=width, height=844))
        assert page.evaluate('document.documentElement.scrollWidth <= innerWidth'), width
    page.screenshot(path=str(artifacts / 'analytics-cohort-mobile.png'), full_page=True)
    assert not errors, errors
    browser.close()
print('PASS: six social account metrics, four platform filters, dates, import/export, retry and desktop/mobile/dark UI.')
