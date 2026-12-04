"""Responsive UI review against an isolated server; never uses real accounts."""
import json
import os
import subprocess
import uuid
from pathlib import Path
from playwright.sync_api import expect, sync_playwright

ROOT = Path(__file__).resolve().parents[1]
ART = ROOT / 'test-artifacts' / 'platform-review'
ART.mkdir(parents=True, exist_ok=True)
server = subprocess.Popen(['node', str(ROOT / 'tests/ui-server.js'), '0'], cwd=ROOT,
    stdout=subprocess.PIPE, stderr=subprocess.PIPE, text=True,
    creationflags=subprocess.CREATE_NO_WINDOW if os.name == 'nt' else 0)
try:
    details = json.loads(server.stdout.readline())
    with sync_playwright() as p:
        browser = p.chromium.launch(headless=True)
        page = browser.new_page(viewport={'width':1440, 'height':1000})
        errors = []
        page.on('pageerror', lambda e: errors.append(str(e)))
        page.add_init_script("localStorage.setItem('socialboss-theme-v3','light')")
        page.goto(details['url'])
        expect(page.locator('#connection-label')).to_have_text('Test workspace')
        state = page.request.get(details['url'] + '/api/state').json()
        for i in range(10):
            response = page.request.post(details['url'] + '/api/posts',
                headers={'X-Socialboss-Token':state['token']}, data={
                    'requestId':str(uuid.uuid4()), 'platforms':['linkedin'],
                    'text':f'Post {i}: ' + ('A very long caption to verify wrapping. ' * 18),
                    'mode':'draft','timezone':'Asia/Kolkata'})
            assert response.status == 201, response.text()
        def review_state(route):
            response = route.fetch()
            data = response.json()
            for i, post in enumerate(data['posts'][:2]):
                post['status'] = 'failed' if i == 0 else 'needs_attention'
            route.fulfill(response=response, json=data)
        page.route('**/api/state', review_state)
        page.reload()
        expect(page.locator('#overview-attention-text')).to_have_text('2 posts need attention')
        page.locator('[data-quick-status="attention"]').click()
        expect(page.locator('#all-posts .post-row')).to_have_count(2)
        page.select_option('#status-filter','all')
        expect(page.locator('#all-posts .post-row')).to_have_count(8)
        page.locator('#all-posts [aria-label="Next page"]').click()
        expect(page.locator('#all-posts .post-row')).to_have_count(2)
        page.locator('#all-posts [aria-label="Previous page"]').click()

        def fit(label):
            assert page.evaluate('document.documentElement.scrollWidth <= innerWidth'), label
            dialogs = page.locator('dialog[open]')
            if dialogs.count():
                assert dialogs.first.evaluate('(e)=>e.scrollWidth<=e.clientWidth+1'), label+' dialog overflow'

        for width in [1440,1024,600,390,320]:
            page.set_viewport_size({'width':width,'height':900})
            for view in ['overview','posts','stories','feed','history','analytics','accounts']:
                page.locator(f'.sidebar [data-view="{view}"]').click()
                expect(page.locator(f'#view-{view}')).to_be_visible()
                fit(f'{view} at {width}')
                offsets = page.locator('.sidebar nav a').evaluate_all('''els=>els.map(e=>{
                  const a=e.getBoundingClientRect(),b=e.querySelector('[data-icon]').getBoundingClientRect();
                  return [Math.abs(a.x+a.width/2-b.x-b.width/2),Math.abs(a.y+a.height/2-b.y-b.height/2)];})''')
                assert all(x<1 and y<1 for x,y in offsets), (width,offsets)
                if width in [1440,390]:
                    page.screenshot(path=str(ART/f'{view}-{width}.png'),full_page=True)
            page.locator('.sidebar [data-view="overview"]').click()
            assert page.locator('#theme-toggle').count() == 0
            assert page.locator('html').get_attribute('data-theme') == 'dark'
            page.locator('#plan-post').click()
            expect(page.locator('input[name="delivery"][value="schedule"]')).to_be_checked()
            fit(f'scheduling at {width}')
            if width in [1440,390]:
                page.screenshot(path=str(ART/f'schedule-{width}.png'),full_page=True)
            page.get_by_role('button',name='Close composer',exact=True).click()
            page.locator('.sidebar [data-view="posts"]').click()
            page.locator('#all-posts [aria-label="View post details"]').first.click()
            expect(page.locator('#details-dialog')).to_be_visible()
            fit(f'post details at {width}')
            page.get_by_role('button',name='Close details',exact=True).click()
            page.locator('#all-posts [data-delete-post]').first.click()
            expect(page.locator('#delete-post-dialog')).to_be_visible()
            fit(f'delete confirmation at {width}')
            if width in [1440,390]:
                page.screenshot(path=str(ART/f'delete-{width}.png'),full_page=True)
            page.get_by_role('button',name='Keep post',exact=True).click()
            page.locator('.sidebar [data-view="accounts"]').click()
            page.locator('[data-clear-session="linkedin"]').click()
            expect(page.locator('#clear-session-dialog')).to_be_visible()
            fit(f'session confirmation at {width}')
            page.get_by_role('button',name='Keep session',exact=True).click()
        page.set_viewport_size({'width':1440,'height':1000})
        page.locator('.sidebar [data-view="posts"]').click()
        page.evaluate('window.scrollTo(0, document.body.scrollHeight)')
        page.locator('.sidebar [data-view="overview"]').click()
        assert page.evaluate('scrollY') == 0
        assert not errors, errors
        browser.close()
    print('PASS: seven screens at five widths, centered icons, dark-only theme, attention filter, pagination, scheduling, details and cancel-safe confirmations.')
finally:
    server.terminate()
    server.wait(timeout=15)
