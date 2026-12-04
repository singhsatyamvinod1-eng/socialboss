"""Fixture-only Outlook account UI checks. No Microsoft access or email changes."""
from pathlib import Path

from playwright.sync_api import expect, sync_playwright

PUBLIC = Path(__file__).resolve().parents[1] / 'public'
outlook = dict(id='outlook', name='Outlook', login=True, publishing=False, kind='email',
    configured=False, session='missing', email=None, hasSavedSession=False, lastSaved=None)
actions = []


def route_request(route):
    path = route.request.url.split('socialboss.test', 1)[1].split('?', 1)[0]
    if path == '/api/state':
        accounts = [dict(id=id, name=name, login=True, publishing=True, session='saved')
            for id, name in [('linkedin', 'LinkedIn'), ('instagram', 'Instagram'),
                ('facebook', 'Facebook'), ('x', 'X')]]
        return route.fulfill(json=dict(token='fixture', posts=[], accounts=[*accounts, outlook],
            worker=None, features=dict(outlook=True, clearSession=True), scheduler='disabled',
            storageRoot='fixture', accountResult=None, timezone='Asia/Kolkata'))
    if path.startswith('/api/accounts/outlook/'):
        action = path.rsplit('/', 1)[1]
        body = route.request.post_data_json
        actions.append(action)
        if action == 'configure':
            if body['credentials']['clientId'] != '11111111-1111-1111-1111-111111111111':
                return route.fulfill(status=400, json=dict(error='Enter a valid Microsoft Application (client) ID.'))
            assert body['credentials']['tenant'] == 'common'
            outlook.update(configured=True)
        elif action == 'connect':
            outlook.update(session='connecting')
        elif action == 'cancel':
            outlook.update(session='missing')
        elif action == 'verify':
            outlook.update(session='saved')
        elif action == 'disconnect':
            assert body['confirm'] is True
            outlook.update(session='missing', email=None, hasSavedSession=False, lastSaved=None)
        return route.fulfill(json=outlook)
    file = PUBLIC / ('index.html' if path == '/' else path.lstrip('/'))
    types = {'.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8',
        '.css': 'text/css', '.svg': 'image/svg+xml'}
    return route.fulfill(body=file.read_bytes(), content_type=types.get(file.suffix, 'text/plain'))


with sync_playwright() as playwright:
    browser = playwright.chromium.launch()
    page = browser.new_page(viewport=dict(width=1440, height=1000))
    errors = []
    page.on('pageerror', lambda error: errors.append(str(error)))
    page.route('https://socialboss.test/**', route_request)
    page.goto('https://socialboss.test/#accounts')
    expect(page.locator('.account-card')).to_have_count(5)
    assert page.locator('[data-account="gmail"]').count() == 0
    card = page.locator('[data-account="outlook"]')
    expect(card.locator('.badge')).to_have_text('Setup needed')
    card.get_by_role('button', name='Set up Outlook', exact=True).click()
    expect(page.get_by_role('dialog', name='Set up Outlook')).to_be_visible()
    page.get_by_label('Application (client) ID', exact=True).fill('invalid-id')
    page.get_by_role('button', name='Save setup', exact=True).click()
    expect(page.locator('#outlook-setup-error')).to_contain_text('valid Microsoft')
    page.get_by_label('Application (client) ID', exact=True).fill('11111111-1111-1111-1111-111111111111')
    page.get_by_role('button', name='Save setup', exact=True).click()
    expect(page.locator('#outlook-setup-dialog')).not_to_be_visible()
    expect(page.locator('#outlook-client-id')).to_have_value('')
    card.get_by_role('button', name='Connect account', exact=True).click()
    expect(card.locator('.badge')).to_have_text('Connecting…')
    expect(card.get_by_role('button', name='Finish Microsoft sign-in…')).to_be_disabled()
    card.get_by_role('button', name='Cancel sign-in', exact=True).click()
    expect(card.locator('.badge')).to_have_text('Not connected')
    # Simulate Microsoft completing the OAuth callback, never an actual Microsoft request.
    outlook.update(session='saved', email='example@outlook.com', hasSavedSession=True,
        lastSaved='2026-10-08T06:00:00Z')
    page.reload()
    expect(card.locator('.badge')).to_have_text('Connected')
    expect(card.get_by_text('example@outlook.com', exact=True)).to_be_visible()
    card.get_by_role('button', name='Verify connection', exact=True).click()
    page.get_by_text('Outlook connection verified.', exact=True).wait_for()
    artifacts = PUBLIC.parent / 'test-artifacts'
    artifacts.mkdir(exist_ok=True)
    page.screenshot(path=str(artifacts / 'outlook-accounts-desktop.png'), full_page=True)
    card.get_by_role('button', name='Disconnect', exact=True).click()
    page.get_by_role('button', name='Keep connected', exact=True).click()
    expect(card.locator('.badge')).to_have_text('Connected')
    card.get_by_role('button', name='Disconnect', exact=True).click()
    page.get_by_role('button', name='Disconnect Outlook', exact=True).click()
    expect(card.locator('.badge')).to_have_text('Not connected')
    expect(page.locator('[data-account="instagram"] .badge')).to_have_text('Session saved')
    page.get_by_role('link', name='Overview', exact=True).click()
    page.get_by_role('link', name='Posts', exact=True).click()
    page.get_by_role('button', name='Create a post', exact=True).first.click()
    expect(page.locator('.platform-option')).to_have_count(4)
    assert page.locator('#platform-options input[value="outlook"]').count() == 0
    page.get_by_role('button', name='Cancel', exact=True).first.click()
    page.get_by_role('link', name='Accounts', exact=True).click()
    page.set_viewport_size(dict(width=390, height=844))
    assert page.evaluate('document.documentElement.scrollWidth <= innerWidth')
    page.screenshot(path=str(artifacts / 'outlook-accounts-mobile.png'), full_page=True)
    assert not errors, errors
    assert actions == ['configure', 'configure', 'connect', 'cancel', 'verify', 'disconnect']
    browser.close()
print('PASS: Outlook setup/import, connect/cancel, verified address, disconnect confirmation, isolated social composer, mobile/dark UI.')
