"""Calendar, AI review, scheduling and limits; every request uses local fixtures."""
from pathlib import Path
from urllib.parse import urlparse
from uuid import uuid4
from playwright.sync_api import expect, sync_playwright

PUBLIC = Path(__file__).resolve().parents[1] / 'public'
ARTIFACTS = PUBLIC.parent / 'test-artifacts'
ARTIFACTS.mkdir(exist_ok=True)
NOW = '2026-12-04T10:00:00Z'
posts = [dict(id='post1', platform='linkedin', placement='post', status='published',
    text='Our banking technology update.', media=[], createdAt=NOW, publishedAt=NOW,
    timezone='Asia/Kolkata', postUrl='https://www.linkedin.com/feed/update/urn:li:activity:123456/', folder='fixture'),
    dict(id='missed1', platform='facebook', placement='post', status='missed', mode='schedule',
    text='Missed fixture', media=[], createdAt=NOW, scheduledAt='2026-12-04T06:00:00Z',
    timezone='America/New_York', folder='fixture', missedSchedulePolicy='review'),
    dict(id='published-late', platform='linkedin', placement='post', status='published', mode='schedule',
    text='Published after the originally planned day.', media=[], createdAt='2026-12-02T10:00:00Z',
    scheduledAt='2026-12-03T04:30:00Z', publishedAt='2026-12-04T04:30:00Z',
    timezone='Asia/Kolkata', folder='fixture')]
state = dict(token='fixture', posts=posts, offline=False, worker=None, storageRoot='fixture',
    accounts=[dict(id=p, name=p.title(), session='saved', publishing=True, login=True) for p in ['linkedin','instagram','facebook','x']],
    features=dict(assistant=True, engagement=True, feedReplies=True),
    feedSettings=dict(autoEnabled=True, autoDailyLimit=30, autoTodayConfirmed=30,
        autoBlockedReason='daily_limit', autoTimezone='Asia/Kolkata', hashtags=['banking']))
requests = []
proposal_kind = 'compose'
delay_brand_get = False
delay_brand_put = False
pending_brand_get = []
pending_brand_put = []
saved_prompts = []


def assistant_data():
    return dict(brand=dict(name='IDSSPL',about='Banking software',tone='Clear',rules='No invented facts'),
        model='fixture-model', prompts=saved_prompts,
        workspace=dict(brandSource='linked_profiles', accounts=[
            dict(id='linkedin',name='IDSSPL Technologies',session='saved'),
            dict(id='instagram',name='IDSSPL',handle='@idsspl_official',session='saved'),
            dict(id='facebook',name='IDSSPL Technology',session='saved'),
            dict(id='x',name='IDSSPL',handle='@Idsspl_pvt',session='saved')],
            suggestions=[dict(title='Write an IDSSPL post',prompt='Draft a LinkedIn post for IDSSPL from saved brand details.')]))

def route_request(route):
    path = urlparse(route.request.url).path
    method = route.request.method
    if method != 'GET': requests.append((method, path, route.request.post_data_json))
    if path == '/api/state': return route.fulfill(json=state)
    if path == '/api/assistant/provider' and method == 'GET':
        return route.fulfill(json=dict(provider='auto',effectiveProvider='local',configured=False,model='fixture-model',cloudConsent=False))
    if path == '/api/assistant':
        if delay_brand_get:
            pending_brand_get.append(route)
            return
        return route.fulfill(json=assistant_data())
    if path == '/api/assistant/brand':
        if delay_brand_put:
            pending_brand_put.append(route)
            return
        return route.fulfill(json=dict(brand=route.request.post_data_json))
    if path == '/api/assistant/prompts' and method == 'POST':
        saved_prompts.append(dict(id=str(uuid4()),
            createdAt=NOW, **route.request.post_data_json))
        return route.fulfill(status=201, json=assistant_data())
    if path.startswith('/api/assistant/prompts/') and method == 'DELETE':
        saved_prompts[:] = [prompt for prompt in saved_prompts if prompt['id'] != path.rsplit('/', 1)[1]]
        return route.fulfill(json=assistant_data())
    if path == '/api/assistant/chat':
        proposal = dict(kind='compose', caption='<script>Test caption</script>', platforms=['linkedin'],placement='post',delivery='schedule',scheduledLocal='2026-12-05T09:30',timezone='America/New_York') if proposal_kind=='compose' else dict(kind='reply',postId='post1',commentId='comment1',platform='linkedin',text='Thanks for asking. Here is our response.',target=dict(author='Alice',text='Tell me more?'))
        return route.fulfill(json=dict(message='Review this draft. Nothing has been sent.', createdAt=NOW,proposal=proposal))
    if path == '/api/posts/post1/engagement':
        return route.fulfill(json=dict(syncedAt=NOW,comments=[dict(id='comment1',author='Alice',text='Tell me more?',actionable=True)]))
    if path == '/api/posts' and method=='POST': return route.fulfill(status=201,json=dict(posts=[]))
    if path == '/api/feed-replies/settings':
        state['feedSettings'].update(route.request.post_data_json, updatedAt='new')
        state['feedSettings']['hashtags']=['banking']
        return route.fulfill(json=state['feedSettings'])
    if path.startswith('/api/'): return route.fulfill(status=404,json=dict(error='Unexpected fixture request: '+path))
    file=PUBLIC / ('index.html' if path=='/' else path.lstrip('/'))
    types={'.html':'text/html; charset=utf-8','.js':'text/javascript; charset=utf-8','.css':'text/css','.svg':'image/svg+xml','.png':'image/png'}
    return route.fulfill(body=file.read_bytes(),content_type=types.get(file.suffix,'text/plain'))


def open_brand_form(page):
    details = page.locator('details').filter(has=page.locator('#assistant-brand-form'))
    if details.count() and details.get_attribute('open') is None:
        details.locator('summary').first.click()


def open_context(page):
    if page.locator('.assistant-context').get_attribute('open') is None:
        page.locator('.assistant-context summary').click()


def open_prompt_library(page):
    if page.locator('.assistant-prompt-library').get_attribute('open') is None:
        page.locator('.assistant-prompt-library summary').click()

with sync_playwright() as p:
    browser=p.chromium.launch(headless=True)
    page=browser.new_page(viewport=dict(width=1440,height=900),timezone_id='Asia/Kolkata')
    page.add_init_script("""const RealDate=Date; window.Date=class extends RealDate{
      constructor(...args){super(...(args.length?args:['2026-12-04T10:00:00Z']));}
      static now(){return new RealDate('2026-12-04T10:00:00Z').valueOf();}};""")
    errors=[]
    page.on('pageerror',lambda e: (errors.append(str(e)), print('PAGE ERROR:', str(e))))
    page.route('https://socialboss.test/**',route_request)
    page.goto('https://socialboss.test/#overview')
    expect(page.locator('#recovery-panel')).to_be_visible()
    expect(page.locator('#recovery-list')).to_contain_text('Missed schedule')
    page.locator('#recovery-list [data-details="missed1"]').click()
    page.locator('#edit-current').click()
    expect(page.locator('#schedule-timezone')).to_have_value('America/New_York')
    expect(page.locator('#missed-schedule-policy')).to_have_value('review')
    page.locator('.close-composer').first.click()

    page.goto('https://socialboss.test/#calendar')
    expect(page.locator('#calendar-grid button')).to_have_count(42)
    page.locator('[data-calendar-day="2026-12-04"]').click()
    expect(page.locator('#calendar-day-items .post-row')).to_have_count(3)
    expect(page.locator('#calendar-day-items [data-post="published-late"]')).to_have_count(1)
    page.locator('[data-calendar-day="2026-12-03"]').click()
    expect(page.locator('#calendar-day-items [data-post="published-late"]')).to_have_count(0)
    expect(page.locator('#calendar-create')).to_be_disabled()
    expect(page.locator('#calendar-day-summary')).to_contain_text('Choose today or a future date')
    expect(page.locator('#composer-dialog')).not_to_be_visible()
    page.locator('[data-calendar-day="2026-12-04"]').click()
    page.locator('#calendar-status').select_option('attention')
    expect(page.locator('#calendar-day-items .post-row')).to_have_count(1)
    page.locator('#calendar-next').click()
    expect(page.locator('#calendar-month')).to_contain_text('January')
    page.locator('#calendar-today').click()
    expect(page.locator('#calendar-month')).to_contain_text('December')
    page.locator('#calendar-status').select_option('all')
    page.locator('#calendar-kind').select_option('story')
    page.locator('[data-calendar-day="2026-12-05"]').click()
    page.locator('#calendar-create').click()
    expect(page.locator('input[name="placement"]:checked')).to_have_value('story')
    expect(page.locator('input[name="delivery"]:checked')).to_have_value('schedule')
    expect(page.locator('#schedule-date')).to_have_value('2026-12-05')
    assert page.locator('input[name="platform"]:checked').evaluate_all('(inputs) => inputs.map(input => input.value)') == ['instagram','facebook']
    page.locator('.close-composer').first.click()
    page.locator('#calendar-kind').select_option('all')
    page.locator('#calendar-today').click()
    page.screenshot(path=str(ARTIFACTS/'calendar-workspace.png'),full_page=True)

    page.goto('https://socialboss.test/#assistant')
    expect(page.locator('#assistant-brand-name')).to_have_value('IDSSPL')
    expect(page.locator('#view-assistant .assistant-heading')).to_have_count(0)
    expect(page.locator('#assistant-account-strip')).to_have_count(0)
    open_brand_form(page)
    page.locator('#assistant-brand-tone').fill('Warm and simple')
    page.locator('#assistant-save-brand').click()
    expect(page.locator('#assistant-brand-status')).to_contain_text('Saved')

    # Saved prompts are reusable text; saving or using one never runs it.
    reusable_prompt = 'Explain my saved results in simple terms, including missing measurements.'
    page.locator('#assistant-message').fill(reusable_prompt)
    page.locator('#assistant-save-prompt').click()
    expect(page.locator('#assistant-prompt-text')).to_have_value(reusable_prompt)
    page.locator('#assistant-prompt-name').fill('Results <img src=x>')
    page.locator('#confirm-assistant-prompt').click()
    expect(page.locator('#assistant-prompt-dialog')).not_to_be_visible()
    expect(page.locator('#assistant-prompt-count')).to_have_text('1')
    open_prompt_library(page)
    expect(page.locator('#assistant-saved-prompts img')).to_have_count(0)
    page.locator('#assistant-message').fill('')
    page.locator('[data-use-assistant-prompt]').click()
    expect(page.locator('#assistant-message')).to_have_value(reusable_prompt)
    assert not any(path == '/api/assistant/chat' for _, path, _ in requests)
    page.reload()
    expect(page.locator('#assistant-prompt-count')).to_have_text('1')
    open_prompt_library(page)
    page.locator('[data-use-assistant-prompt]').click()
    expect(page.locator('#assistant-message')).to_have_value(reusable_prompt)
    page.locator('[data-delete-assistant-prompt]').click()
    expect(page.locator('#assistant-prompt-count')).to_have_text('0')
    page.reload()
    expect(page.locator('#assistant-prompt-count')).to_have_text('0')
    assert saved_prompts == []
    assert not any(path == '/api/assistant/chat' for _, path, _ in requests)
    page.locator('[data-assistant-prompt]').first.click()
    page.locator('#assistant-send').click()
    expect(page.locator('[data-assistant-review]')).to_have_count(1)
    assert not page.locator('#assistant-messages script').count()
    assert not any(path=='/api/posts' for _,path,_ in requests)
    page.locator('[data-assistant-review]').click()
    expect(page.locator('#post-text')).to_have_value('<script>Test caption</script>')
    expect(page.locator('#schedule-timezone')).to_have_value('America/New_York')
    expect(page.locator('#schedule-time')).to_have_value('09:30')
    page.locator('#save-post').click()
    expect(page.locator('#composer-dialog')).not_to_be_visible()
    expect(page.locator('#view-posts')).to_be_visible()
    body=next(body for _,path,body in requests if path=='/api/posts')
    assert body['scheduledLocal']=='2026-12-05T09:30' and body['timezone']=='America/New_York'
    assert body['missedSchedulePolicy']=='review'

    page.goto('https://socialboss.test/#assistant')
    proposal_kind='reply'
    open_context(page)
    page.locator('#assistant-context-post').select_option('post1')
    page.locator('#assistant-message').fill('Draft a reply to Alice.')
    page.locator('#assistant-send').click()
    expect(page.locator('[data-assistant-review]')).to_have_count(2)
    page.locator('[data-assistant-review]').last.click()
    expect(page.locator('#comment-text')).to_have_value('Thanks for asking. Here is our response.')
    expect(page.locator('#comment-label')).to_have_text('Reply to Alice')
    last_chat = next(body for _, path, body in reversed(requests) if path == '/api/assistant/chat')
    assert last_chat['postId'] == 'post1'
    assert len(last_chat['history']) == 2 and last_chat['history'][1]['role'] == 'assistant'
    assert 'Draft proposal:' in last_chat['history'][1]['content']
    assert not any(method=='POST' and path.endswith('/engagement') for method,path,_ in requests)
    page.get_by_role('button',name='Close details').click()
    page.screenshot(path=str(ARTIFACTS/'assistant-workspace.png'),full_page=True)

    page.goto('https://socialboss.test/#feed')
    expect(page.locator('#feed-schedule-state')).to_have_text('Daily limit reached')
    page.locator('.schedule-limits summary').click()
    page.locator('#feed-auto-daily-limit').fill('20')
    page.locator('#feed-auto-quiet-enabled').check()
    page.locator('#feed-auto-quiet-start').fill('23:00')
    page.locator('#feed-auto-timezone').select_option('Europe/London')
    page.locator('#save-feed-schedule').click()
    expect(page.locator('#feed-daily-count')).to_contain_text('of 20')
    body=next(body for _,path,body in reversed(requests) if path.endswith('/settings'))
    assert body['autoQuietEnabled'] and body['autoQuietStart']=='23:00' and body['autoTimezone']=='Europe/London'
    for width in (390,320):
        page.set_viewport_size(dict(width=width,height=844))
        for view in ('assistant','calendar','feed'):
            page.goto('https://socialboss.test/#'+view)
            expect(page.locator('#view-'+view)).to_be_visible()
            assert page.evaluate('document.documentElement.scrollWidth <= innerWidth'), (width,view)

    # Late initial brand loading must not overwrite a newer completed save.
    delay_brand_get = True
    delay_brand_put = True
    brand_page = browser.new_page(viewport=dict(width=1280,height=900), timezone_id='Asia/Kolkata')
    brand_page.on('pageerror', lambda error: errors.append(str(error)))
    brand_page.route('https://socialboss.test/**', route_request)
    brand_page.goto('https://socialboss.test/#assistant')
    expect(brand_page.locator('#assistant-send')).to_be_enabled()
    open_brand_form(brand_page)
    brand_page.locator('#assistant-brand-name').fill('New saved name')
    brand_page.locator('#assistant-brand-tone').fill('New saved tone')
    brand_page.locator('#assistant-save-brand').click()
    expect(brand_page.locator('#assistant-save-brand')).to_be_disabled()
    pending_brand_put.pop().fulfill(json=dict(brand=dict(name='New saved name',about='',tone='New saved tone',rules='')))
    expect(brand_page.locator('#assistant-brand-status')).to_contain_text('Saved.')
    pending_brand_get.pop().fulfill(json=dict(brand=dict(name='Old name',about='Old details',tone='Old tone',rules=''),model='fixture-model',
        workspace=dict(suggestions=[dict(title='Late settings loaded',prompt='Use the saved brand instructions.')])) )
    expect(brand_page.get_by_role('button',name='Late settings loaded',exact=True)).to_be_visible()
    expect(brand_page.locator('#assistant-brand-name')).to_have_value('New saved name')
    expect(brand_page.locator('#assistant-brand-tone')).to_have_value('New saved tone')

    # Edits made while a save is in flight remain marked unsaved.
    brand_page.locator('#assistant-brand-tone').fill('Save this version')
    brand_page.locator('#assistant-save-brand').click()
    expect(brand_page.locator('#assistant-save-brand')).to_be_disabled()
    brand_page.locator('#assistant-brand-tone').fill('Newest unsaved version')
    pending_brand_put.pop().fulfill(json=dict(brand=dict(name='New saved name',about='',tone='Save this version',rules='')))
    expect(brand_page.locator('#assistant-brand-status')).to_contain_text('newest edits')
    expect(brand_page.locator('#assistant-brand-tone')).to_have_value('Newest unsaved version')
    brand_page.close()

    # A stale initial GET cannot erase a prompt saved while loading was pending.
    prompt_page = browser.new_page(viewport=dict(width=1280,height=900), timezone_id='Asia/Kolkata')
    prompt_page.on('pageerror', lambda error: errors.append(str(error)))
    prompt_page.route('https://socialboss.test/**', route_request)
    prompt_page.goto('https://socialboss.test/#assistant')
    expect(prompt_page.locator('#assistant-send')).to_be_enabled()
    chats_before = sum(path == '/api/assistant/chat' for _, path, _ in requests)
    prompt_page.locator('#assistant-message').fill('A newly saved prompt while initial settings are loading.')
    prompt_page.locator('#assistant-save-prompt').click()
    prompt_page.locator('#assistant-prompt-name').fill('Keep this new prompt')
    prompt_page.locator('#confirm-assistant-prompt').click()
    expect(prompt_page.locator('#assistant-prompt-count')).to_have_text('1')
    pending_brand_get.pop().fulfill(json=dict(brand=dict(name='Old name',about='',tone='',rules=''), prompts=[],model='fixture-model',
        workspace=dict(suggestions=[dict(title='Old prompt snapshot loaded',prompt='Previous prompt library snapshot.')])) )
    expect(prompt_page.get_by_role('button',name='Old prompt snapshot loaded',exact=True)).to_be_visible()
    expect(prompt_page.locator('#assistant-prompt-count')).to_have_text('1')
    open_prompt_library(prompt_page)
    expect(prompt_page.locator('#assistant-saved-prompts')).to_contain_text('Keep this new prompt')
    prompt_page.locator('[data-delete-assistant-prompt]').click()
    expect(prompt_page.locator('#assistant-prompt-count')).to_have_text('0')
    assert sum(path == '/api/assistant/chat' for _, path, _ in requests) == chats_before
    prompt_page.close()
    delay_brand_get = False
    delay_brand_put = False

    # A local AI reply is still visible in chat offline; no hidden editor or send request.
    state['offline'] = True
    proposal_kind = 'reply'
    page.goto('https://socialboss.test/#assistant')
    page.reload()
    expect(page.locator('#local-mode-banner')).to_be_visible()
    open_context(page)
    page.locator('#assistant-context-post').select_option('post1')
    page.locator('#assistant-message').fill('Draft a reply to Alice.')
    page.locator('#assistant-send').click()
    expect(page.locator('[data-assistant-review]')).to_have_count(1)
    page.locator('[data-assistant-review]').click()
    expect(page.locator('#toast')).to_contain_text('Go online in Accounts')
    expect(page.locator('#details-dialog')).not_to_be_visible()
    expect(page.locator('#assistant-messages')).to_contain_text('Thanks for asking. Here is our response.')
    assert not any(method=='POST' and path.endswith('/engagement') for method,path,_ in requests)
    state['offline'] = False

    # An older overlapping refresh must not replace the newest workspace state.
    pending_state = []
    hold_state = False

    def state_route(route):
        if hold_state and urlparse(route.request.url).path == '/api/state':
            pending_state.append(route)
            return
        return route_request(route)

    state_page = browser.new_page(viewport=dict(width=1280,height=900),timezone_id='Asia/Kolkata')
    state_page.on('pageerror', lambda error: errors.append(str(error)))
    state_page.add_init_script("""const nativeInterval = window.setInterval;
      window.setInterval = (callback, delay, ...args) => delay === 5000 ? 0 : nativeInterval(callback, delay, ...args);""")
    state_page.route('https://socialboss.test/**', state_route)
    state_page.goto('https://socialboss.test/#accounts')
    expect(state_page.locator('#network-mode-status')).to_contain_text('Off.')
    hold_state = True
    for _ in range(2):
        with state_page.expect_request('**/api/state'):
            state_page.evaluate("document.dispatchEvent(new Event('visibilitychange'))")
        state_page.evaluate('Promise.resolve()')
    assert len(pending_state) == 2
    pending_state[1].fulfill(json={**state, 'offline': True})
    expect(state_page.locator('#local-mode-banner')).to_be_visible()
    with state_page.expect_response('**/api/state') as stale_response:
        pending_state[0].fulfill(json={**state, 'offline': False})
    state_page.evaluate('() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))')
    expect(state_page.locator('#local-mode-banner')).to_be_visible()
    expect(state_page.locator('#network-mode-status')).to_contain_text('On.')
    state_page.close()
    assert not errors,errors
    browser.close()
print('PASS: calendar publication dates/story placement/past dates, recovery, AI escaped previews/history/brand races, saved prompt CRUD and reload, offline reply review, out-of-order refresh, timezone payload, daily/quiet settings, mobile. All API requests mocked.')
