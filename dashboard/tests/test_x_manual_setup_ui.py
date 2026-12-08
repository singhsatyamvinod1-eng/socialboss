"""The X card starts blank even if the server reports a saved account."""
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
    page.goto('https://socialboss.test/#accounts')
    for saved, busy, terminal in [(False, False, True), (True, True, True), (True, False, False)]:
        page.reload()
        expect(page.locator('#accounts-grid [data-account="instagram"]')).to_be_visible()
        card = page.locator('#accounts-grid [data-account="x"]')
        expect(card.get_by_role('heading', name='X', exact=True)).to_be_visible()
        expect(card).to_have_text('X Connect account', use_inner_text=True)
        expect(card.locator('a, input, textarea')).to_have_count(0)
        button = card.get_by_role('button', name='Connect account', exact=True)
        expect(button).to_be_enabled()
        button.click()
        if terminal:
            dialog = page.get_by_role('dialog', name='Connect X account')
            expect(dialog.get_by_text('@Idsspl_pvt', exact=True)).to_be_visible()
            expect(dialog.locator('textarea')).to_have_value('cd ~/socialboss && sh scripts/connect-account.sh x --fresh')
            dialog.get_by_role('button', name='Close').click()
            expect(dialog).to_be_hidden()
    assert mutations == ['/api/accounts/x/connect-fresh']
    assert not errors, errors
    browser.close()
print('PASS: Clean X card, manual server sign-in and fresh desktop login.')
