"""Delivery-mode regression checks with local fixtures, never live publishing."""
import base64
from pathlib import Path

from playwright.sync_api import expect, sync_playwright

PUBLIC = Path(__file__).resolve().parents[1] / 'public'
image = base64.b64decode('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+a9WQAAAAASUVORK5CYII=')
posts = []
for index, (status, mode) in enumerate([('draft', 'draft'), ('failed', 'now'),
    ('queued', 'now'), ('scheduled', 'schedule'), ('cancelled', 'now')]):
    posts.append(dict(id=f'fixture{index}', platform='linkedin', text=f'Caption {index}',
        status=status, mode=mode, timezone='Asia/Kolkata', createdAt='2026-10-08T07:40:00Z',
        scheduledAt='2099-10-09T09:00:00Z' if mode == 'schedule' else None,
        folder=f'2026-10-08/fixture{index}-linkedin', media=[dict(filename='image-01.png',
            bytes=len(image), originalName='photo.png', url='/fixture.png')],
        error='Image upload did not complete.' if status == 'failed' else None,
        lastFailure=dict(error='Previous <script>failure</script>') if status == 'draft' else None))
mutations = []


def route_request(route):
    path = route.request.url.split('socialboss.test', 1)[1].split('?', 1)[0]
    if path == '/api/state':
        return route.fulfill(json=dict(token='fixture', timezone='Asia/Kolkata', posts=posts,
            accounts=[dict(id='linkedin', name='LinkedIn', login=True, publishing=True,
                session='saved')], features={}, worker=None, storageRoot='fixture', scheduler='disabled'))
    if path == '/fixture.png':
        return route.fulfill(body=image, content_type='image/png')
    if route.request.method == 'PATCH':
        body = route.request.post_data_json
        mutations.append(body)
        posts[0].update(text=body['text'], mode=body['mode'], status='queued')
        return route.fulfill(json=dict(post=posts[0]))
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
    page.goto('https://socialboss.test/#posts')
    for index, delivery in [(1, 'now'), (2, 'now'), (3, 'schedule'), (4, 'draft')]:
        page.locator(f'#all-posts [data-details="fixture{index}"]').click()
        page.get_by_role('button', name='Edit post', exact=True).click()
        expect(page.locator(f'input[name="delivery"][value="{delivery}"]')).to_be_checked()
        page.get_by_role('button', name='Close composer', exact=True).click()
    page.locator('#all-posts [data-details="fixture0"]').click()
    expect(page.locator('#details-content')).to_contain_text('Saved as a draft.')
    expect(page.locator('#details-content')).to_contain_text('Previous <script>failure</script>')
    assert page.locator('#details-content script').count() == 0
    page.get_by_role('button', name='Review & publish', exact=True).click()
    expect(page.locator('input[name="delivery"][value="now"]')).to_be_checked()
    expect(page.get_by_label('Your message')).to_have_value('Caption 0')
    expect(page.locator('#media-thumbnails img')).to_have_count(1)
    assert mutations == []  # Opening the review never queues a publication.
    page.get_by_role('button', name='Publish on LinkedIn', exact=True).click()
    expect(page.locator('#composer-dialog')).not_to_be_visible()
    assert len(mutations) == 1
    assert mutations[0]['mode'] == 'now'
    assert mutations[0]['retainedMedia'] == ['image-01.png']
    assert mutations[0]['images'] == []
    assert not errors, errors
    browser.close()
print('PASS: editing retains delivery mode, draft review requires explicit publish, caption/image preserved, previous errors escaped.')
