"""Provider settings use mocked responses and fake keys; no cloud/social requests."""
import json
import re
from pathlib import Path
from urllib.parse import urlparse
from playwright.sync_api import expect, sync_playwright

PUBLIC = Path(__file__).resolve().parents[1] / 'public'
ART = PUBLIC.parent / 'test-artifacts' / 'assistant-provider'
ART.mkdir(parents=True, exist_ok=True)
FAKE_KEY = 'fixture-only-never-a-real-api-key-000001'
NEWER_KEY = 'fixture-only-never-a-real-api-key-000002'
state = dict(token='fixture', posts=[], accounts=[], offline=False, worker=None,
    storageRoot='fixture', features=dict(assistant=True, assistantProvider=True))
provider = dict(provider='auto', effectiveProvider='local', configured=False, model='gemma3:4b', cloudConsent=False)
requests, unexpected, pending_get, pending_save, pending_test, pending_chat, pending_remove = [], [], [], [], [], [], []
delay_get = delay_save = delay_test = delay_chat = delay_remove = False
test_error = None


def provider_result(payload):
    provider.update(provider=payload['provider'], cloudConsent=payload.get('cloudConsent', False),
        configured=provider['configured'] or bool(payload.get('apiKey')))
    provider['effectiveProvider'] = 'gemini' if provider['configured'] and provider['cloudConsent'] and not state['offline'] else 'local'
    provider['model'] = 'gemini-3.8-flash' if provider['effectiveProvider'] == 'gemini' else 'gemma3:4b'
    return dict(provider)


def route_request(route):
    url = urlparse(route.request.url)
    path, method = url.path, route.request.method
    assert FAKE_KEY not in route.request.url and NEWER_KEY not in route.request.url
    if path.startswith('/api/'):
        requests.append((method, path, route.request.post_data_json))
    if path == '/api/state': return route.fulfill(json=state)
    if path == '/api/assistant':
        return route.fulfill(json=dict(brand=dict(name='IDSSPL', about='Banking software', tone='Clear', rules=''),
            prompts=[], model=provider['model'], provider=dict(provider), workspace=dict(accounts=[], brandSource='saved_brand')))
    if path == '/api/assistant/provider':
        if method == 'GET':
            if delay_get:
                pending_get.append(route)
                return
            return route.fulfill(json=dict(provider))
        if method == 'PUT':
            if delay_save:
                pending_save.append(route)
                return
            return route.fulfill(json=provider_result(route.request.post_data_json))
    if path == '/api/assistant/provider/test' and method == 'POST':
        if delay_test:
            pending_test.append(route)
            return
        if test_error:
            return route.fulfill(status=502, json=dict(error=test_error))
        actual = 'local' if state['offline'] else provider['effectiveProvider']
        return route.fulfill(json=dict(provider=actual, model='gemma3:4b' if actual == 'local' else 'gemini-3.8-flash', ok=True, checkedAt='2026-12-04T10:00:00Z'))
    if path == '/api/assistant/provider/key' and method == 'DELETE':
        if delay_remove:
            pending_remove.append(route)
            return
        provider.update(provider='auto', effectiveProvider='local', configured=False, cloudConsent=False, model='gemma3:4b')
        return route.fulfill(json=dict(provider))
    if path == '/api/assistant/chat' and method == 'POST':
        if delay_chat:
            pending_chat.append(route)
            return
        actual = 'local' if state['offline'] else provider['effectiveProvider']
        return route.fulfill(json=dict(message='Your saved posts are ready for review.', createdAt='2026-12-04T10:00:00Z', provider=actual, model='gemma3:4b' if actual == 'local' else 'gemini-3.8-flash'))
    if path.startswith('/api/'):
        unexpected.append((method, path))
        return route.fulfill(status=404, json=dict(error='Unexpected fixture route'))
    file = PUBLIC / ('index.html' if path == '/' else path.lstrip('/'))
    if not file.is_file(): return route.fulfill(status=404)
    types = {'.html':'text/html; charset=utf-8', '.js':'text/javascript; charset=utf-8', '.css':'text/css',
        '.svg':'image/svg+xml', '.png':'image/png', '.woff2':'font/woff2'}
    return route.fulfill(body=file.read_bytes(), content_type=types.get(file.suffix, 'application/octet-stream'))


def open_settings(page):
    dialog = page.locator('#assistant-provider-settings')
    if dialog.get_attribute('open') is None: page.locator('#open-assistant-provider').click()
    expect(dialog).to_be_visible()
    expect(page.locator('#assistant-api-key')).to_be_visible()


def close_settings(page, escape=False):
    if escape: page.keyboard.press('Escape')
    else: page.locator('#close-assistant-provider').click()
    expect(page.locator('#assistant-provider-settings')).not_to_be_visible()
    expect(page.locator('#open-assistant-provider')).to_be_focused()
    expect(page.locator('body')).not_to_have_class(re.compile(r'.*\bmodal-open\b.*'))


def assert_busy_dialog(page):
    expect(page.locator('#close-assistant-provider')).to_be_disabled()
    page.keyboard.press('Escape')
    expect(page.locator('#assistant-provider-settings')).to_be_visible()
    assert page.locator('body').evaluate('(e)=>e.classList.contains("modal-open")')


def secret_is_private(page):
    text = page.locator('body').inner_text()
    html = page.locator('html').evaluate('(e)=>e.outerHTML')
    storage = page.evaluate('JSON.stringify({local:{...localStorage},session:{...sessionStorage}})')
    for key in [FAKE_KEY, NEWER_KEY]:
        assert key not in text, 'A key must never appear in visible page text.'
        assert key not in html, 'A key must not be written into HTML attributes.'
        assert key not in storage, 'A key must never be persisted in browser storage.'


def wait_pending(page, queue):
    for _ in range(100):
        if queue: return
        page.wait_for_timeout(50)
    raise AssertionError('Expected mocked request did not start.')


with sync_playwright() as playwright:
    browser = playwright.chromium.launch(headless=True)
    page = browser.new_page(viewport=dict(width=1440, height=900))
    page.route('https://socialboss.test/**', route_request)
    errors = []
    page.on('pageerror', lambda error: errors.append(str(error)))
    page.goto('https://socialboss.test/#assistant')
    expect(page.locator('#assistant-provider-settings')).not_to_have_attribute('open', '')
    expect(page.locator('#view-assistant #assistant-provider-settings,#view-assistant #assistant-provider-label')).to_have_count(0)
    expect(page.locator('.assistant-toolbar #open-assistant-provider')).to_have_text('AI settings')
    open_settings(page)
    assert page.locator('#assistant-provider-settings').evaluate('(e)=>e.tagName === "DIALOG"')
    expect(page.locator('#assistant-provider-settings')).to_have_attribute('aria-labelledby', 'assistant-provider-title')
    expect(page.get_by_role('dialog', name='AI settings')).to_be_visible()
    page.keyboard.press('Tab')
    assert page.locator('#assistant-provider-settings').evaluate('(e)=>e.contains(document.activeElement)')
    close_settings(page, escape=True)
    open_settings(page)
    expect(page.locator('#assistant-provider')).to_have_value('auto')
    expect(page.locator('#assistant-provider')).to_have_attribute('type', 'hidden')
    expect(page.locator('#assistant-api-key')).to_have_attribute('type', 'password')
    expect(page.locator('#assistant-api-key')).to_have_value('')
    assert not any(method != 'GET' for method, _, _ in requests), 'Opening settings must not mutate them.'

    # An initial GET arriving late cannot replace a newer local form draft.
    delay_get = True
    page.reload()
    open_settings(page)
    wait_pending(page, pending_get)
    editable_during_load = page.locator('#assistant-api-key').is_enabled()
    if editable_during_load:
        page.locator('#assistant-api-key').fill(FAKE_KEY)
        page.locator('#assistant-cloud-consent').check()
    delay_get = False
    pending_get.pop().fulfill(json=dict(provider))
    if editable_during_load:
        expect(page.locator('#assistant-provider')).to_have_value('auto')
        expect(page.locator('#assistant-api-key')).to_have_value(FAKE_KEY)
        expect(page.locator('#assistant-cloud-consent')).to_be_checked()
    else:
        expect(page.locator('#assistant-api-key')).to_be_enabled()
        page.locator('#assistant-api-key').fill(FAKE_KEY)
    secret_is_private(page)

    # Cloud transfer needs consent, and the key crosses only the save JSON body.
    page.locator('#assistant-cloud-consent').uncheck()
    saves_before = sum(method == 'PUT' for method, _, _ in requests)
    if page.locator('#assistant-provider-save').is_enabled():
        page.locator('#assistant-provider-save').click()
    assert sum(method == 'PUT' for method, _, _ in requests) == saves_before
    page.locator('#assistant-cloud-consent').check()
    delay_save = True
    page.locator('#assistant-provider-save').click()
    wait_pending(page, pending_save)
    for selector in ['#assistant-provider-save', '#assistant-provider-test', '#assistant-provider-remove']:
        expect(page.locator(selector)).to_be_disabled()
    assert_busy_dialog(page)
    assert pending_save[0].request.post_data_json == dict(provider='auto', apiKey=FAKE_KEY, cloudConsent=True)
    delay_save = False
    request = pending_save.pop()
    request.fulfill(json=provider_result(request.request.post_data_json))
    expect(page.locator('#assistant-api-key')).to_have_value('')
    expect(page.locator('#assistant-provider-save')).to_be_enabled()
    secret_is_private(page)

    # A saved secret is not returned to the browser after a reload.
    page.reload()
    open_settings(page)
    expect(page.locator('#assistant-provider')).to_have_value('auto')
    expect(page.locator('#assistant-api-key')).to_have_value('')
    expect(page.locator('#assistant-provider-test')).to_be_enabled()
    expect(page.locator('#assistant-provider-remove')).to_be_enabled()
    secret_is_private(page)

    # A response to saving an older draft cannot erase a new replacement key.
    page.locator('#assistant-api-key').fill(FAKE_KEY)
    delay_save = True
    page.locator('#assistant-provider-save').click()
    wait_pending(page, pending_save)
    editable_during_save = page.locator('#assistant-api-key').is_enabled()
    if editable_during_save: page.locator('#assistant-api-key').fill(NEWER_KEY)
    delay_save = False
    request = pending_save.pop()
    request.fulfill(json=provider_result(request.request.post_data_json))
    expect(page.locator('#assistant-api-key')).to_have_value(NEWER_KEY if editable_during_save else '')
    page.locator('#assistant-api-key').fill('')
    page.locator('#assistant-provider-save').click()
    expect(page.locator('#assistant-provider-test')).to_be_enabled()
    secret_is_private(page)

    # Connection checking is explicit and locks overlapping provider actions.
    delay_test = True
    page.locator('#assistant-provider-test').click()
    wait_pending(page, pending_test)
    for selector in ['#assistant-provider-save', '#assistant-provider-test', '#assistant-provider-remove']:
        expect(page.locator(selector)).to_be_disabled()
    assert_busy_dialog(page)
    delay_test = False
    pending_test.pop().fulfill(json=dict(provider='gemini',model='gemini-3.8-flash',ok=True,checkedAt='2026-12-04T10:00:00Z'))
    expect(page.locator('#assistant-provider-status')).to_contain_text('Gemini is ready')
    test_error = 'The connection could not be verified. Check your key and try again.'
    page.locator('#assistant-provider-test').click()
    expect(page.locator('#assistant-provider-status')).to_contain_text('could not be verified')
    test_error = None
    secret_is_private(page)

    # Automatic mode keeps chat and connection checks available through local AI offline.
    state['offline'] = True
    page.reload()
    open_settings(page)
    expect(page.locator('#assistant-provider-test')).to_be_enabled()
    expect(page.locator('#assistant-send')).to_be_enabled()
    expect(page.locator('#assistant-provider-save')).to_be_enabled()
    page.locator('#assistant-provider-test').click()
    expect(page.locator('#assistant-provider-status')).to_contain_text('Local AI is ready')
    close_settings(page)
    page.locator('#assistant-message').fill('Summarize my saved posts offline.')
    page.locator('#assistant-send').click()
    expect(page.locator('.assistant-answer-source').last).to_have_text('Local AI')
    expect(page.locator('.assistant-answer-source').last).to_have_attribute('title','gemma3:4b')
    state['offline'] = False
    page.reload()

    # In-flight chat locks provider changes but does not trap the user in settings.
    delay_chat = True
    page.locator('#assistant-message').fill('Summarize my saved posts.')
    page.locator('#assistant-send').click()
    wait_pending(page, pending_chat)
    open_settings(page)
    for selector in ['#assistant-provider-save', '#assistant-provider-test', '#assistant-provider-remove']:
        expect(page.locator(selector)).to_be_disabled()
    expect(page.locator('#close-assistant-provider')).to_be_enabled()
    close_settings(page, escape=True)
    assert pending_chat, 'Closing settings must not cancel the active assistant request.'
    delay_chat = False
    pending_chat.pop().fulfill(json=dict(message='Your saved posts are ready for review.', createdAt='2026-12-04T10:00:00Z',provider='gemini',model='gemini-3.8-flash'))
    expect(page.locator('#assistant-send')).to_be_enabled()
    expect(page.locator('.assistant-answer-source').last).to_have_text('Gemini')
    expect(page.locator('.assistant-answer-source').last).to_have_attribute('title','gemini-3.8-flash')

    # The popup fits narrow phones; closing restores a compact, uninterrupted chat.
    for width in [1440, 1152, 1024, 768, 390, 320]:
        page.set_viewport_size(dict(width=width, height=720 if width <= 390 else 900))
        open_settings(page)
        assert page.evaluate('document.documentElement.scrollWidth <= innerWidth'), width
        assert page.locator('#assistant-provider-settings').evaluate('''(e)=>{
            const r=e.getBoundingClientRect();
            return r.left>=0 && r.right<=innerWidth && r.top>=0 && r.bottom<=innerHeight && e.scrollWidth<=e.clientWidth+1;
        }'''), ('dialog fit',width)
        for control in page.locator('#assistant-provider-form input:visible,#assistant-provider-form select:visible,#assistant-provider-form button:visible').all():
            assert control.evaluate('(e)=>e.getBoundingClientRect().left>=0 && e.getBoundingClientRect().right<=innerWidth'), (width,control.get_attribute('id'))
        for button in page.locator('#assistant-provider-settings button:visible').all():
            assert button.evaluate('(e)=>e.getBoundingClientRect().height>=44 && e.getBoundingClientRect().width>=44'), ('touch target',width,button.get_attribute('id'))
        page.screenshot(path=str(ART/f'provider-popup-{width}.png'),full_page=True)
        close_settings(page)
        assert page.locator('.assistant-toolbar').evaluate('(e)=>e.nextElementSibling.id==="assistant-messages"'), ('unexpected connection row',width)
        assert page.locator('#assistant-messages').evaluate('(e)=>Math.abs(e.getBoundingClientRect().top-e.previousElementSibling.getBoundingClientRect().bottom)<=1'), ('chat gap',width)
        assert page.locator('#open-assistant-provider').evaluate('(e)=>e.getBoundingClientRect().height>=44'), ('settings touch target',width)
        page.screenshot(path=str(ART/f'provider-chat-{width}.png'),full_page=True)

    open_settings(page)
    delay_remove = True
    page.locator('#assistant-provider-remove').click()
    wait_pending(page, pending_remove)
    assert_busy_dialog(page)
    delay_remove = False
    provider.update(provider='auto', effectiveProvider='local', configured=False, cloudConsent=False, model='gemma3:4b')
    pending_remove.pop().fulfill(json=dict(provider))
    expect(page.locator('#assistant-provider-remove')).to_be_hidden()
    expect(page.locator('#assistant-api-key')).to_have_value('')
    assert any(method == 'DELETE' and path.endswith('/provider/key') for method,path,_ in requests)
    secret_is_private(page)
    assert not errors, errors
    assert not unexpected, unexpected
    assert all(path.startswith('/api/assistant') or path == '/api/state' for _,path,_ in requests)
    close_settings(page)
    browser.close()

print('PASS: AI settings popup, Escape/focus return, save/test/remove close protection, chat continuity, secret privacy, async drafts, offline fallback and six responsive layouts; cloud/social calls mocked.')
