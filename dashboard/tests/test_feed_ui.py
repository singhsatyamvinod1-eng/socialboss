"""Feed UI tests with fixtures; never accesses Instagram or submits real replies."""
from pathlib import Path

from playwright.sync_api import sync_playwright

PUBLIC = Path(__file__).resolve().parents[1] / 'public'
requests = []
run = None
feed_settings = None


def route_request(route):
    global run, feed_settings
    path = route.request.url.split('socialboss.test', 1)[1].split('?', 1)[0]
    if path == '/api/state':
        return route.fulfill(json=dict(token='fixture', posts=[],
            accounts=[dict(id='instagram', name='Instagram', session='saved', login=True, publishing=True)],
            worker=dict(type='feed-replies', platform='instagram') if run and run['status']=='running' else None,
            feedReplies=run, feedSettings=feed_settings, features=dict(feedReplies=True), storageRoot='fixture', scheduler='disabled'))
    if path == '/api/ai/status':
        return route.fulfill(json=dict(model='gemma3:4b', ready=True))
    if path == '/api/feed-replies/settings':
        body = route.request.post_data_json
        feed_settings = dict(hashtags=['dance', 'photography'], tone=body['tone'],
            profileContext=body['profileContext'], updatedAt='saved-fixture')
        return route.fulfill(json=feed_settings)
    if path == '/api/feed-replies/start':
        body = route.request.post_data_json
        requests.append(body)
        run = dict(status='completed', message='Finished: 1 reply previews. Nothing sent.', items=[dict(
            post=dict(postUrl='https://www.instagram.com/p/fixture/', text='A funny dance #dance'),
            matchedHashtags=['dance'],
            target=dict(author='Alice', text='<script>Off beat 😂</script>'),
            visualContext=dict(kind='photo', imageCount=1),
            text='Still fun 😂', status='draft', message='Preview only. Nothing sent.')])
        if body['mode'] == 'send':
            run.update(status='running', message='Replying to Alice…')
        return route.fulfill(json=run)
    if path == '/api/feed-replies/stop':
        run.update(status='stopped', message='Stopped.')
        return route.fulfill(json=run)
    file = PUBLIC / ('index.html' if path == '/' else path.lstrip('/'))
    types = {'.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css', '.svg': 'image/svg+xml'}
    return route.fulfill(body=file.read_bytes(), content_type=types.get(file.suffix, 'text/plain'))


with sync_playwright() as playwright:
    browser = playwright.chromium.launch(channel='chrome')
    page = browser.new_page(viewport=dict(width=1440, height=1000))
    errors = []
    page.on('pageerror', lambda error: errors.append(str(error)))
    page.route('http://socialboss.test/**', route_request)
    page.goto('http://socialboss.test/#feed')
    page.get_by_text('English comments only.', exact=True).wait_for()
    page.locator('.reply-preferences summary').click()
    page.get_by_role('button', name='Check model', exact=True).click()
    page.get_by_text('gemma3:4b is ready on this device.').wait_for()
    page.locator('#feed-max-posts').fill('2')
    page.locator('#feed-tone').fill('Playful and short')
    page.get_by_role('button', name='Preview replies', exact=True).click()
    page.get_by_text('Enter at least one hashtag before browsing.', exact=True).wait_for()
    assert requests == []
    page.locator('#feed-hashtags').fill('#dance, #photography')
    page.locator('#feed-profile-context').fill('Our page explains banking workflows.')
    page.get_by_role('button', name='Save settings', exact=True).click()
    page.get_by_text('Feed settings saved. Automatic replies are off.', exact=True).wait_for()
    page.get_by_role('button', name='Preview replies', exact=True).click()
    page.get_by_text('Gemma reply:', exact=True).wait_for()
    page.get_by_text('Context: caption + post image', exact=True).wait_for()
    expected = dict(maxPosts=2, tone='Playful and short', hashtags='#dance, #photography',
                    profileContext='Our page explains banking workflows.', ownHandle='idsspl_official',
                    minPostLikes=100, minPostComments=10)
    assert requests == [dict(mode='preview', **expected)]
    page.get_by_text('Matching hashtags: #dance', exact=True).wait_for()
    assert page.locator('#feed-results script').count() == 0
    assert page.locator('#feed-results').inner_text().find('<script>Off beat 😂</script>') >= 0
    artifacts = Path(__file__).resolve().parents[1] / 'test-artifacts'
    artifacts.mkdir(exist_ok=True)
    page.screenshot(path=str(artifacts / 'feed-replies-desktop.png'), full_page=True)
    page.set_viewport_size(dict(width=390, height=844))
    assert page.get_by_role('button', name='Scroll & reply', exact=True).is_visible()
    assert page.evaluate('document.documentElement.scrollWidth <= innerWidth')
    page.screenshot(path=str(artifacts / 'feed-replies-mobile.png'), full_page=True)
    page.get_by_role('button', name='Scroll & reply', exact=True).click()
    page.get_by_role('button', name='Stop', exact=True).wait_for()
    assert requests[-1] == dict(mode='send', **expected)
    assert page.locator('#feed-hashtags').is_disabled()
    assert page.locator('#feed-profile-context').is_disabled()
    assert page.get_by_role('button', name='Scroll & reply', exact=True).is_disabled()
    page.get_by_role('button', name='Stop', exact=True).click()
    page.get_by_text('Stopped.', exact=True).wait_for()
    page.reload()
    assert page.locator('#feed-hashtags').input_value() == '#dance, #photography'
    assert page.locator('#feed-tone').input_value() == 'Playful and short'
    assert page.locator('#feed-profile-context').input_value() == 'Our page explains banking workflows.'
    # A saved server target list must replace stale browser-local targets after reload.
    feed_settings = dict(hashtags=[f'bank{i}' for i in range(19)], updatedAt='fixture-version')
    page.reload()
    assert page.locator('#feed-hashtags').input_value() == ', '.join(f'#bank{i}' for i in range(19))
    assert page.locator('html').get_attribute('data-theme') == 'dark'
    assert not errors, errors
    browser.close()
print('PASS: model check, preview, send and stop controls, escaped comments, mobile and dark mode.')
