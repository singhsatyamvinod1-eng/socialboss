"""Backup actions use fixture responses only; no live workspace is exported or restored."""
import json
from pathlib import Path
from urllib.parse import urlparse

from playwright.sync_api import expect, sync_playwright

PUBLIC = Path(__file__).resolve().parents[1] / 'public'
ART = PUBLIC.parent / 'test-artifacts' / 'backup-layout'
ART.mkdir(parents=True, exist_ok=True)
STAMP = '2026-12-04T10:00:00.000Z'
archive = dict(format='socialboss-backup', version=1, createdAt=STAMP, files=[])
state = dict(token='fixture', posts=[], accounts=[], offline=False, worker=None, scheduler='disabled',
    features=dict(backup=True), storageRoot='fixture', feedSettings=dict(autoEnabled=True),
    analytics=dict(autoSync=dict(enabled=True)))
preview = dict(fileCount=4, postCount=1, totalBytes=2048, createdAt=STAMP,
    conflictCount=0, conflicts=[], canRestore=True, requiresOffline=True)
requests, unexpected, pending_restore = [], [], []
restore_error = None


def route_request(route):
    path = urlparse(route.request.url).path
    if path == '/api/state':
        return route.fulfill(json=state)
    if path.startswith('/api/backup/'):
        requests.append((route.request.method, path, route.request.post_data_json))
        if path == '/api/backup/export':
            return route.fulfill(json=archive)
        if path == '/api/backup/preview':
            return route.fulfill(json=preview)
        if path == '/api/backup/restore':
            if restore_error:
                return route.fulfill(status=409, json=dict(error=restore_error))
            pending_restore.append(route)
            return
    if path.startswith('/api/'):
        unexpected.append((route.request.method, path))
        return route.fulfill(status=404, json=dict(error='Unexpected fixture request'))
    file = PUBLIC / ('index.html' if path == '/' else path.lstrip('/'))
    if not file.is_file():
        return route.fulfill(status=404, body='Fixture asset not found')
    types = {'.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8',
        '.css': 'text/css', '.svg': 'image/svg+xml', '.png': 'image/png', '.woff2': 'font/woff2'}
    return route.fulfill(body=file.read_bytes(), content_type=types.get(file.suffix, 'application/octet-stream'))


with sync_playwright() as playwright:
    browser = playwright.chromium.launch(headless=True)
    page = browser.new_page(viewport=dict(width=1440, height=1000), timezone_id='Asia/Kolkata')
    page.route('http://socialboss.test/**', route_request)
    errors = []
    page.on('pageerror', lambda error: errors.append(str(error)))
    page.goto('http://socialboss.test/#accounts')
    expect(page.locator('#download-content-backup')).to_be_enabled()
    assert not requests, 'Backup actions must never start automatically.'

    geometry = []
    # 1152 CSS px is a 1440px display at 125% zoom; content must still fit.
    for width in (1440, 1152, 1024, 768, 390, 320):
        page.set_viewport_size(dict(width=width, height=900))
        card = page.locator('#content-backup-panel')
        card.scroll_into_view_if_needed()
        metrics = card.evaluate('''e=>{const r=e.getBoundingClientRect(),footer=e.querySelector('.details-content').getBoundingClientRect(),buttons=[...e.querySelectorAll('.backup-actions button')].map(b=>b.getBoundingClientRect()),note=document.querySelector('.session-explainer').getBoundingClientRect();return {width:innerWidth,card:{left:r.left,right:r.right,height:r.height},footerHeight:footer.height,buttons:buttons.map(b=>({left:b.left,right:b.right,top:b.top,bottom:b.bottom})),note:{left:note.left,right:note.right,gap:note.top-r.bottom}}}''')
        assert page.evaluate('document.documentElement.scrollWidth <= innerWidth'), metrics
        assert metrics['card']['height'] < 300, metrics
        assert metrics['footerHeight'] <= 70, metrics
        assert all(button['left'] >= metrics['card']['left'] and button['right'] <= metrics['card']['right'] for button in metrics['buttons']), metrics
        assert abs(metrics['note']['left'] - metrics['card']['left']) < 1 and abs(metrics['note']['right'] - metrics['card']['right']) < 1, metrics
        assert 12 <= metrics['note']['gap'] <= 20, metrics
        geometry.append(metrics)
        page.screenshot(path=str(ART/f'backup-{width}.png'))
    (ART/'geometry.json').write_text(json.dumps(geometry, indent=2))
    page.set_viewport_size(dict(width=1440, height=1000))

    with page.expect_download() as download_info:
        page.locator('#download-content-backup').click()
    download = download_info.value
    assert download.suggested_filename.startswith('socialboss-backup-')
    assert json.loads(Path(download.path()).read_text()) == archive
    assert requests == [('GET', '/api/backup/export', None)]
    expect(page.locator('#content-backup-status')).to_contain_text('download started')

    def choose_backup(contents=None):
        expect(page.locator('#choose-content-backup')).to_be_enabled()
        page.locator('#content-backup-file').set_input_files(dict(name='fixture-backup.json',
            mimeType='application/json', buffer=(contents if contents is not None else json.dumps(archive)).encode()))

    choose_backup('{broken json')
    expect(page.locator('#content-backup-status')).to_contain_text('valid Socialboss JSON')
    assert len(requests) == 1

    choose_backup()
    expect(page.locator('#backup-dialog')).to_be_visible()
    expect(page.locator('#backup-preview-summary')).to_contain_text('1 post · 4 files · 2 KB')
    expect(page.locator('#backup-preview-summary')).to_contain_text('2026')
    expect(page.locator('#backup-requirements')).to_contain_text('Offline mode')
    expect(page.locator('#backup-requirements')).to_contain_text('Automatic replies')
    expect(page.locator('#backup-requirements')).to_contain_text('automatic collection')
    expect(page.locator('#confirm-content-restore')).to_be_disabled()
    assert requests[-1] == ('POST', '/api/backup/preview', {'backup': archive})
    assert not any(path.endswith('/restore') for _, path, _ in requests)
    page.get_by_role('button', name='Cancel', exact=True).click()
    expect(page.locator('#backup-dialog')).not_to_be_visible()

    # Conflict preview cannot be confirmed, and names are rendered as text.
    state['offline'] = True
    state['feedSettings']['autoEnabled'] = False
    state['analytics']['autoSync']['enabled'] = False
    preview.update(conflictCount=1, conflicts=['posts/<img src=x onerror=alert(1)>'], canRestore=False)
    page.reload()
    choose_backup()
    expect(page.locator('#backup-conflicts')).to_contain_text('1 existing files')
    expect(page.locator('#backup-conflicts img')).to_have_count(0)
    expect(page.locator('#confirm-content-restore')).to_be_disabled()
    page.get_by_role('button', name='Cancel', exact=True).click()

    preview.update(conflictCount=0, conflicts=[], canRestore=True)
    state['worker'] = dict(type='login', platform='instagram')
    page.reload()
    choose_backup()
    expect(page.locator('#backup-requirements')).to_contain_text('current task')
    expect(page.locator('#confirm-content-restore')).to_be_disabled()
    page.get_by_role('button', name='Cancel', exact=True).click()

    state['worker'] = None
    page.reload()
    choose_backup()
    expect(page.locator('#confirm-content-restore')).to_be_enabled()
    for width in (390, 320):
        page.set_viewport_size(dict(width=width, height=844))
        assert page.evaluate('document.documentElement.scrollWidth <= innerWidth'), width
        assert page.locator('#backup-dialog').evaluate('(node) => node.scrollWidth <= node.clientWidth'), width
    page.locator('#confirm-content-restore').click()
    expect(page.locator('#confirm-content-restore')).to_be_disabled()
    expect(page.get_by_role('button', name='Cancel', exact=True)).to_be_disabled()
    page.keyboard.press('Escape')
    expect(page.locator('#backup-dialog')).to_be_visible()
    assert requests[-1] == ('POST', '/api/backup/restore', {'backup': archive, 'confirm': True})
    assert len(pending_restore) == 1
    pending_restore.pop().fulfill(json=dict(restored=4, posts=1, drafts=1, restoredAt=STAMP,
        message='Backup restored. Review your content before turning online features back on.'))
    expect(page.locator('#backup-dialog')).not_to_be_visible()
    expect(page.locator('#content-backup-status')).to_contain_text('4 files restored')
    assert state['offline'] and not state['feedSettings']['autoEnabled'] and not state['analytics']['autoSync']['enabled']

    # A server-side conflict/race remains visible; the dialog never claims success.
    restore_error = 'This backup conflicts with existing content. Nothing was overwritten.'
    choose_backup()
    page.locator('#confirm-content-restore').click()
    expect(page.locator('#backup-restore-error')).to_contain_text('Nothing was overwritten')
    expect(page.locator('#backup-dialog')).to_be_visible()
    expect(page.get_by_role('button', name='Cancel', exact=True)).to_be_enabled()
    page.get_by_role('button', name='Cancel', exact=True).click()
    assert not unexpected, unexpected
    assert not errors, errors
    browser.close()

print('PASS: explicit backup download, invalid file handling, preview/confirmation, restore prerequisites, conflicts, busy modal, server errors and mobile layout; all API requests mocked.')
