"""Only a verified OAuth identity can mark the live X card connected."""
from pathlib import Path
from playwright.sync_api import expect, sync_playwright

PUBLIC = Path(__file__).resolve().parents[1] / 'public'
saved = False
busy = False
terminal = True
state_reads = 0
mutations = []
oauth = dict(configured=False, connected=False)


def route_request(route):
    global state_reads
    path = route.request.url.split('socialbox.idsspl.com', 1)[1].split('?', 1)[0]
    if route.request.method != 'GET':
        mutations.append(path)
    if path == '/api/state':
        state_reads += 1
        return route.fulfill(json=dict(token='fixture', posts=[], accounts=[dict(
            id='x', name='X', login=True, publishing=True, session='saved' if saved else 'missing',
            hasSavedSession=saved, oauth=oauth, targetPage=dict(name='@Idsspl_pvt', url='https://x.com/Idsspl_pvt'))],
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
    page.route('https://socialbox.idsspl.com/**', route_request)
    page.goto('https://socialbox.idsspl.com/#accounts')
    for saved, busy, terminal in [(False, False, True), (True, True, True), (True, False, False)]:
        page.reload()
        expect(page.locator('#accounts-grid [data-account="instagram"]')).to_be_visible()
        card = page.locator('#accounts-grid [data-account="x"]')
        expect(card.get_by_role('heading', name='X', exact=True)).to_be_visible()
        expect(card.get_by_text('Not connected', exact=True)).to_be_visible()
        expect(card.locator('a, input, textarea')).to_have_count(0)
        button = card.get_by_role('button', name='Connect account', exact=True)
        expect(button).to_be_enabled()
        button.click()
        dialog = page.get_by_role('dialog', name='Connect X account')
        expect(dialog.get_by_label('Callback URL')).to_have_value('https://socialbox.idsspl.com/oauth/x/callback')
        expect(dialog.get_by_label('Client Secret')).to_have_attribute('type', 'password')
        dialog.get_by_role('button', name='Close').click()
        expect(dialog).to_be_hidden()
    oauth.update(configured=True, connected=True, username='Idsspl_pvt', verifiedAt='2026-12-08T10:00:00Z')
    page.reload()
    expect(card.get_by_text('Connected', exact=True)).to_be_visible()
    expect(card.get_by_role('button', name='Verify connection')).to_be_visible()
    grid = page.locator('#accounts-grid')
    for width in (1600, 900, 390):
        page.set_viewport_size(dict(width=width, height=950))
        boxes = {item.get_attribute('data-account'): item.bounding_box() for item in grid.locator('article').all()}
        first, insta, x, mail = (boxes[key] for key in ('linkedin', 'instagram', 'x', 'outlook'))
        for box in boxes.values():
            assert abs(box['width'] - first['width']) < 1
            if width > 520:
                assert abs(box['height'] - first['height']) < 1
        if width > 1200:
            assert x['y'] == mail['y'] > first['y']
            assert x['x'] == first['x'] and mail['x'] == insta['x']
        else:
            assert x['y'] < mail['y']
        assert page.evaluate('document.documentElement.scrollWidth <= innerWidth')
    assert mutations == []
    assert not errors, errors
    browser.close()
print('PASS: X authorization card, setup and verified identity status.')
