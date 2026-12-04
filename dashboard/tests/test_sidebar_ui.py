"""Sidebar geometry and new panel layout on a disposable, non-publishing server."""
import json
import os
import subprocess
import sys
from pathlib import Path
from playwright.sync_api import expect, sync_playwright

ROOT = Path(__file__).resolve().parents[1]
ART = ROOT / 'test-artifacts' / 'sidebar-review'
ART.mkdir(parents=True, exist_ok=True)
capture_only = '--capture-before' in sys.argv
phase = 'before' if capture_only else 'after'
server = subprocess.Popen(['node', str(ROOT / 'tests/ui-server.js'), '0'], cwd=ROOT,
    stdout=subprocess.PIPE, stderr=subprocess.PIPE, text=True,
    creationflags=subprocess.CREATE_NO_WINDOW if os.name == 'nt' else 0)
try:
    details = json.loads(server.stdout.readline())
    with sync_playwright() as p:
        browser = p.chromium.launch(headless=True)
        page = browser.new_page(viewport={'width':1440, 'height':720})
        page.goto(details['url'])
        expect(page.locator('.app-shell')).to_be_visible()
        expect(page.locator('.sidebar nav a')).to_have_count(9)
        if not capture_only:
            state = page.request.get(details['url'] + '/api/state').json()
            for platform in ['linkedin', 'facebook']:
                response = page.request.post(details['url'] + '/api/posts', headers={'X-Socialboss-Token':state['token']},
                    data={'platforms':[platform], 'text':'New service update: a clear plan for the next chapter.', 'mode':'draft', 'timezone':'Asia/Kolkata'})
                assert response.status == 201, response.text()
            def layout_state(route):
                response = route.fetch()
                data = response.json()
                data.setdefault('features', {})['assistant'] = True
                for index, post in enumerate(data['posts']):
                    post['status'] = 'failed' if index == 0 else 'missed'
                    post['error'] = 'This scheduled update needs review. Check the connected account and choose a new time before publishing.'
                route.fulfill(response=response, json=data)
            page.route('**/api/state', layout_state)
            page.route('**/api/assistant/provider', lambda route: route.fulfill(json={'provider':'auto','effectiveProvider':'local','configured':False,'model':'Test model','cloudConsent':False}))
            page.route('**/api/assistant', lambda route: route.fulfill(json={'brand':{'name':'IDSSPL','about':'Digital banking and payment solutions.','tone':'Clear and friendly'},'model':'Test model','prompts':[{'id':'fixture-prompt','title':'Weekly update','prompt':'Write a clear weekly update for IDSSPL using our latest saved posts.'}]}))
            page.route('**/api/assistant/chat', lambda route: route.fulfill(json={'message':'Here is a draft for your review.\nYou can edit it before scheduling.', 'createdAt':'2026-12-04T12:00:00Z', 'proposal':{'kind':'compose','delivery':'draft','placement':'post','platforms':['linkedin'],'caption':'Make every customer interaction count.\n\nA clear plan and the right tools can make the next step simpler.'}}))
            page.reload()
            expect(page.locator('#recovery-panel')).to_be_visible()
        measurements = []
        for width, height in [(1440, 720), (1440, 900), (768, 720), (390, 844), (320, 720)]:
            page.set_viewport_size({'width':width, 'height':height})
            page.locator('.sidebar nav').evaluate('(e) => e.scrollLeft = 0')
            page.mouse.move(width - 2, height - 2)
            metrics = page.evaluate('''() => {
              const rect = e => { const r=e.getBoundingClientRect(); return {x:r.x,y:r.y,w:r.width,h:r.height,bottom:r.bottom,right:r.right}; };
              const sidebar=document.querySelector('.sidebar'),nav=sidebar.querySelector('nav'),links=[...nav.querySelectorAll('a')];
              const folder=sidebar.querySelector('.sidebar-note');
              return {width:innerWidth,height:innerHeight,sidebar:rect(sidebar),nav:rect(nav),links:links.map(rect),
                centered:links.every(e=>{const a=rect(e),b=rect(e.querySelector('[data-icon]'));return Math.abs(a.x+a.w/2-b.x-b.w/2)<1 && Math.abs(a.y+a.h/2-b.y-b.h/2)<1;}),
                folder:getComputedStyle(folder).display==='none'?null:rect(folder),documentWidth:document.documentElement.scrollWidth,
                scrollWidth:nav.scrollWidth,clientWidth:nav.clientWidth,
                badge:rect(document.querySelector('.nav-count'))};
            }''')
            measurements.append(metrics)
            page.screenshot(path=str(ART/f'{phase}-{width}x{height}.png'))
            if capture_only:
                continue
            assert metrics['documentWidth'] <= width, metrics
            assert metrics['centered'], metrics
            assert all(item['w'] <= 44 and item['h'] <= 44 for item in metrics['links']), metrics
            assert metrics['badge']['w'] < 30 and metrics['badge']['h'] <= 18, metrics
            if width > 520:
                links = metrics['links']
                assert all(b['y'] - a['bottom'] >= 6 for a,b in zip(links,links[1:])), metrics
                assert metrics['folder']['y'] - links[-1]['bottom'] >= 20, metrics
                assert metrics['folder']['bottom'] < height - 12, metrics
                # The tooltip's sidebar stacking context must be above page content.
                account = page.locator('.sidebar [data-view="accounts"]')
                account.hover()
                assert account.evaluate('(e) => getComputedStyle(e,"::after").opacity') == '1'
                assert page.evaluate('''() => +getComputedStyle(document.querySelector('.sidebar')).zIndex > +getComputedStyle(document.querySelector('.app-shell>main')).zIndex''')
            else:
                assert metrics['scrollWidth'] > metrics['clientWidth'], metrics
                assert all(item['w'] >= 44 and item['h'] >= 44 for item in metrics['links']), metrics
                # Every link remains keyboard reachable even beyond the visible rail.
                for link in page.locator('.sidebar nav a').all():
                    link.focus()
                    page.wait_for_function('''name=>{const e=document.querySelector(`.sidebar [data-view="${name}"]`),r=e.getBoundingClientRect(),n=e.closest('nav').getBoundingClientRect();return r.left>=n.left-1 && r.right<=n.right+1}''', arg=link.get_attribute('data-view'), timeout=1500)
                    assert link.evaluate('''e=>{const r=e.getBoundingClientRect(),n=e.closest('nav').getBoundingClientRect();return r.left>=n.left-1 && r.right<=n.right+1}'''), (width,link.get_attribute('data-view'),link.evaluate('e=>({link:e.getBoundingClientRect().toJSON(),nav:e.closest("nav").getBoundingClientRect().toJSON(),scroll:e.closest("nav").scrollLeft})'))
                    assert link.get_attribute('aria-label')
                page.locator('.sidebar [data-view="accounts"]').click()
                expect(page.locator('#view-accounts')).to_be_visible()
        (ART/f'{phase}-geometry.json').write_text(json.dumps(measurements,indent=2))
        if not capture_only:
            for width in [1440, 1152, 1024, 768, 390, 320]:
                page.set_viewport_size({'width':width, 'height':900})
                for view in ['calendar', 'assistant']:
                    page.locator(f'.sidebar [data-view="{view}"]').click()
                    expect(page.locator(f'#view-{view}')).to_be_visible()
                    if view == 'assistant':
                        expect(page.locator('#view-assistant .assistant-heading,#view-assistant .assistant-identity,#assistant-account-strip')).to_have_count(0)
                        expect(page.locator('#view-assistant #assistant-provider-settings')).to_have_count(0)
                        expect(page.locator('.assistant-toolbar + #assistant-messages')).to_be_visible()
                        expect(page.locator('#open-assistant-provider')).to_be_visible()
                        expect(page.locator('#view-assistant h1.sr-only')).to_have_text('Socialboss AI')
                        assert page.locator('#view-assistant').evaluate('(e)=>Math.abs(e.querySelector(".assistant-main").getBoundingClientRect().top-e.getBoundingClientRect().top)<=1'), ('assistant top gap',width)
                    if view == 'assistant' and page.locator('.assistant-message').count() == 0:
                        expect(page.locator('.assistant-settings')).not_to_have_attribute('open','')
                        expect(page.locator('#view-assistant img')).to_have_count(1)
                        expect(page.locator('.assistant-welcome img')).to_be_visible()
                        page.screenshot(path=str(ART/f'assistant-welcome-{width}.png'),full_page=True)
                        page.locator('#assistant-message').fill('Draft a new post for our business.')
                        page.locator('#assistant-send').click()
                        expect(page.locator('.assistant-proposal')).to_be_visible()
                    assert page.evaluate('document.documentElement.scrollWidth <= innerWidth'), (view,width)
                    if view == 'calendar' and width <= 700:
                        assert page.locator('.calendar-day-panel .post-summary').first.evaluate('(e)=>e.getBoundingClientRect().width >= 160'), width
                        assert all(row.evaluate('(e)=>e.getBoundingClientRect().height < 240') for row in page.locator('.calendar-day-panel .post-row').all()), width
                    page.screenshot(path=str(ART/f'{view}-{width}.png'),full_page=True)
                expect(page.locator('.assistant-chat-form')).to_be_visible()
                page.locator('.assistant-settings>summary').click()
                page.locator('.assistant-context>summary').click()
                for field in page.locator('#view-assistant input:visible,#view-assistant textarea:visible,#view-assistant select:visible').all():
                    assert field.evaluate('(e)=>e.getBoundingClientRect().right<=innerWidth && e.getBoundingClientRect().left>=0'), (width,field.get_attribute('id'))
                assert page.locator('#assistant-brand-name').evaluate('(e)=>parseFloat(getComputedStyle(e).borderRadius)>=10')
                page.screenshot(path=str(ART/f'assistant-settings-{width}.png'),full_page=True)
                page.locator('.assistant-settings>summary').click()
                page.locator('.assistant-context>summary').click()
                page.locator('.assistant-prompt-library>summary').click()
                expect(page.locator('.assistant-saved-prompt')).to_be_visible()
                assert page.evaluate('document.documentElement.scrollWidth <= innerWidth'), ('saved prompts',width)
                page.locator('.assistant-prompt-library>summary').click()
                page.locator('#assistant-message').fill('Prepare a short weekly update for IDSSPL.')
                page.locator('#assistant-save-prompt').click()
                expect(page.locator('#assistant-prompt-dialog')).to_be_visible()
                assert page.locator('#assistant-prompt-dialog').evaluate('(e)=>e.scrollWidth<=e.clientWidth'), ('prompt dialog',width)
                page.screenshot(path=str(ART/f'assistant-prompt-{width}.png'),full_page=True)
                page.locator('#close-assistant-prompt').click()
                page.locator('#open-assistant-provider').click()
                expect(page.get_by_role('dialog', name='AI settings', exact=True)).to_be_visible()
                assert page.locator('#assistant-provider-settings').evaluate('(e)=>e.scrollWidth<=e.clientWidth && e.getBoundingClientRect().left>=0 && e.getBoundingClientRect().right<=innerWidth'), ('AI settings dialog',width)
                assert page.locator('#close-assistant-provider').evaluate('(e)=>e.getBoundingClientRect().width>=44 && e.getBoundingClientRect().height>=44'), width
                page.screenshot(path=str(ART/f'assistant-ai-settings-{width}.png'),full_page=True)
                page.keyboard.press('Escape')
                expect(page.locator('#assistant-provider-settings')).not_to_be_visible()
                expect(page.locator('#open-assistant-provider')).to_be_focused()
                page.locator('.sidebar [data-view="overview"]').click()
                assert page.evaluate('document.documentElement.scrollWidth <= innerWidth'), ('recovery',width)
                page.screenshot(path=str(ART/f'recovery-{width}.png'),full_page=True)
        browser.close()
    print(f'PASS {phase}: sidebar geometry at five viewports, centered icons, folder gap, mobile keyboard access and panel layouts.' )
    print(json.dumps([{ 'viewport':f"{m['width']}x{m['height']}", 'button':m['links'][0]['w'], 'navHeight':m['nav']['h'], 'folderGap':round(m['folder']['y']-m['links'][-1]['bottom'],1) if m['folder'] else None, 'documentWidth':m['documentWidth']} for m in measurements]))
finally:
    server.terminate()
    server.wait(timeout=15)
