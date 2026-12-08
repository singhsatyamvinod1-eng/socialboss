"""Manual setup never changes authentication; only server state reports a saved login."""
from pathlib import Path
from playwright.sync_api import expect, sync_playwright

PUBLIC = Path(__file__).resolve().parents[1] / 'public'
saved = False
busy = False
terminal = True
state_reads = 0
mutations = []


def route_request(route):
    global state_reads
    path = route.request.url.split('socialboss.test', 1)[1].split('?', 1)[0]
    if route.request.method != 'GET':
        mutations.append(path)
    if path == '/api/state':
        state_reads += 1
        return route.fulfill(json=dict(token='fixture', posts=[], accounts=[dict(
            id='x', name='X', login=True, publishing=True, session='saved' if saved else 'missing',
            hasSavedSession=saved, targetPage=dict(name='@Idsspl_pvt', url='https://x.com/Idsspl_pvt'))],
            worker=dict(type='feed-replies', platform='instagram') if busy else None,
            features=dict(terminalSocialLogin=terminal, clearSession=True, importXCookies=True),
            storageRoot='fixture', scheduler='disabled'))
    if path.startswith('/api/'):
        return route.fulfill(json=dict(started=True))
    file = PUBLIC / ('index.html' if path == '/' else path.lstrip('/'))
    types = {'.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml'}
    return route.fulfill(body=file.read_bytes(), content_type=types.get(file.suffix, 'application/octet-stream'))


with sync_playwright() as playwright:
    browser = playwright.chromium.launch()
    page = browser.new_page(viewport=dict(width=1440, height=1000))
    errors = []
    page.on('pageerror', lambda error: errors.append(str(error)))
    page.route('https://socialboss.test/**', route_request)
    page.add_init_script("""window.copiedCommands=[]; Object.defineProperty(navigator, 'clipboard', {
        value:{writeText:async text=>window.copiedCommands.push(text)}});""")
    page.goto('https://socialboss.test/#accounts')
    card = page.locator('[data-account="x"]')
    facebook = page.locator('[data-account="facebook"]')
    for width in (1440, 1024, 390):
        page.set_viewport_size(dict(width=width, height=1000))
        expect(card).to_be_visible()
        fb_box = facebook.bounding_box()
        x_box = card.bounding_box()
        assert abs(fb_box['x'] - x_box['x']) < 1
        assert x_box['y'] >= fb_box['y'] + fb_box['height']
    page.set_viewport_size(dict(width=1440, height=1000))
    toggle = card.get_by_role('switch', name="Manual setup I'll sign in and connect X myself")
    expect(card.locator('.badge')).to_have_text('Not connected')
    expect(page.locator('#x-manual-steps')).to_be_hidden()
    toggle.focus()
    page.keyboard.press('Space')
    expect(page.locator('#x-manual-steps')).to_be_visible()
    expect(card.locator('.badge')).to_have_text('Not connected')
    card.get_by_role('button', name='Copy sign-in command').click()
    assert page.evaluate('window.copiedCommands') == ['cd ~/socialboss && sh scripts/connect-account.sh x']
    reads = state_reads
    card.get_by_role('button', name='Refresh connection').click()
    expect(page.get_by_text('X login is not ready yet.', exact=False)).to_be_visible()
    assert state_reads > reads
    assert not mutations
    toggle.uncheck()
    card.get_by_role('button', name='Switch account', exact=True).click()
    expect(toggle).to_be_checked()
    expect(page.locator('#x-signin-command')).to_have_value('cd ~/socialboss && sh scripts/connect-account.sh x --fresh')
    expect(card.locator('.badge')).to_have_text('Not connected')
    expect(card.get_by_text('Your saved login stays in place until the new sign-in is verified.', exact=True)).to_be_visible()
    card.get_by_role('button', name='Copy sign-in command').click()
    assert page.evaluate('window.copiedCommands.at(-1)') == 'cd ~/socialboss && sh scripts/connect-account.sh x --fresh'
    page.reload()
    expect(toggle).to_be_checked()
    expect(page.locator('#x-manual-steps')).to_be_visible()
    busy = True
    page.reload()
    expect(card.get_by_role('button', name='Paste cookies', exact=True)).to_be_disabled()
    expect(card.get_by_role('button', name='Copy sign-in command')).to_be_enabled()
    expect(toggle).to_be_enabled()
    expect(card.get_by_role('button', name='Switch account', exact=True)).to_be_enabled()
    saved = True
    card.get_by_role('button', name='Refresh connection').click()
    expect(card.locator('.badge')).to_have_text('Session saved')
    expect(page.get_by_text('X login saved. Account access is checked when you use it.', exact=True)).to_be_visible()
    artifacts = PUBLIC.parent / 'test-artifacts' / 'x-manual-setup'
    artifacts.mkdir(parents=True, exist_ok=True)
    saved = False
    busy = False
    page.reload()
    card.screenshot(path=str(artifacts / 'desktop.png'))
    page.set_viewport_size(dict(width=390, height=844))
    assert page.evaluate('document.documentElement.scrollWidth <= innerWidth')
    command_box = page.locator('#x-signin-command').bounding_box()
    copy_box = card.get_by_role('button', name='Copy sign-in command').bounding_box()
    assert command_box['height'] <= 90
    assert copy_box['y'] >= command_box['y'] + command_box['height']
    assert abs(copy_box['width'] - command_box['width']) <= 2
    card.screenshot(path=str(artifacts / 'mobile.png'))
    toggle.uncheck()
    page.reload()
    expect(toggle).not_to_be_checked()
    expect(page.locator('#x-manual-steps')).to_be_hidden()
    assert not mutations
    terminal = False
    page.reload()
    card.get_by_role('button', name='Switch account', exact=True).click()
    expect(page.get_by_text('Fresh X sign-in opened. Use @Idsspl_pvt.', exact=True)).to_be_visible()
    assert mutations == ['/api/accounts/x/connect-fresh']
    assert not errors, errors
    browser.close()
print('PASS: manual X setup, keyboard switch, persistence, command copy, busy controls, server-only status and mobile layout.')
