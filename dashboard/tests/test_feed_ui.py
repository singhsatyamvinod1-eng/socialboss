"""Feed UI tests with fixtures; never accesses Instagram or submits real replies."""
from pathlib import Path

from playwright.sync_api import expect, sync_playwright

PUBLIC = Path(__file__).resolve().parents[1] / 'public'
requests = []
settings_requests = []
run = None
feed_settings = None
offline = False


def route_request(route):
    global run, feed_settings
    path = route.request.url.split('socialboss.test', 1)[1].split('?', 1)[0]
    if path == '/api/state':
        return route.fulfill(json=dict(token='fixture', posts=[],
            offline=offline,
            accounts=[dict(id='instagram', name='Instagram', session='saved', login=True, publishing=True)],
            worker=dict(type='feed-replies', platform='instagram') if run and run['status']=='running' else None,
            feedReplies=run, feedSettings=feed_settings, features=dict(feedReplies=True), storageRoot='fixture', scheduler='disabled'))
    if path == '/api/ai/status':
        return route.fulfill(json=dict(model='gemma3:4b', ready=True))
    if path == '/api/feed-replies/settings':
        body = route.request.post_data_json
        settings_requests.append(body)
        feed_settings = dict(feed_settings or {}, **{key: value for key, value in body.items()
            if key not in ('hashtags', 'resumeAuto')})
        feed_settings.update(hashtags=body['hashtags'].replace('#', '').replace(',', ' ').split(),
            updatedAt=f'saved-fixture-{len(settings_requests)}',
            autoNextAt='2099-12-04T12:30:00.000Z' if body['autoEnabled'] else None)
        if body.get('resumeAuto'):
            feed_settings['autoPaused'] = False
        return route.fulfill(json=feed_settings)
    if path == '/api/feed-replies/start':
        body = route.request.post_data_json
        requests.append(body)
        run = dict(status='completed', startedAt='2026-12-04T09:00:00.000Z',
            finishedAt='2026-12-04T09:02:00.000Z',
            message='Finished: 1 reply previews. Nothing sent.', items=[dict(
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
    browser = playwright.chromium.launch(headless=True)
    page = browser.new_page(viewport=dict(width=1440, height=1000), timezone_id='Asia/Kolkata')
    errors = []
    page.on('pageerror', lambda error: errors.append(str(error)))
    page.route('http://socialboss.test/**', route_request)
    page.goto('http://socialboss.test/#feed')
    page.get_by_text('English comments only.', exact=True).wait_for()
    page.locator('.feed-setup .reply-preferences summary').click()
    page.get_by_role('button', name='Check model', exact=True).click()
    expect(page.locator('#feed-model-status')).to_contain_text('gemma3:4b is ready on this device.')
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
    expect(page.locator('#feed-run-times')).to_contain_text('Started')
    expect(page.locator('#feed-run-times')).to_contain_text('Finished')
    expect(page.locator('#feed-run-times time').first).to_have_attribute('datetime', run['startedAt'])
    expect(page.locator('#feed-results .activity-times')).to_contain_text('Run started')
    expect(page.locator('#feed-results .activity-times')).to_contain_text('2026')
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

    # The schedule has its own editable count/interval and survives a reload.
    expect(page.locator('#feed-auto-count')).to_have_value('3')
    expect(page.locator('#feed-auto-interval')).to_have_value('20')
    page.locator('#feed-auto-count').fill('5')
    page.locator('#feed-auto-interval').fill('45')
    page.locator('#feed-auto-enabled').check()
    page.locator('#save-feed-schedule').click()
    expect(page.locator('#feed-schedule-note')).not_to_contain_text('Unsaved')
    assert settings_requests[-1]['autoRepliesPerCycle'] == 5
    assert settings_requests[-1]['autoIntervalMinutes'] == 45
    assert settings_requests[-1]['autoEnabled'] is True
    page.reload()
    expect(page.locator('#feed-auto-count')).to_have_value('5')
    expect(page.locator('#feed-auto-interval')).to_have_value('45')
    expect(page.locator('#feed-next-run time')).to_have_attribute('datetime', '2099-12-04T12:30:00.000Z')

    # Invalid schedules are blocked in the form without a settings request.
    saved_requests = len(settings_requests)
    page.locator('#feed-auto-count').fill('11')
    page.locator('#save-feed-schedule').click()
    assert not page.locator('#feed-auto-count').evaluate('(element) => element.checkValidity()')
    assert len(settings_requests) == saved_requests
    page.locator('#feed-auto-count').fill('4')
    page.locator('#feed-auto-interval').fill('0')
    page.locator('#save-feed-schedule').click()
    assert not page.locator('#feed-auto-interval').evaluate('(element) => element.checkValidity()')
    assert len(settings_requests) == saved_requests

    # A normal five-second state refresh must not erase unfinished edits.
    page.locator('#feed-auto-interval').fill('25')
    with page.expect_response(lambda response: response.url.endswith('/api/state')):
        page.wait_for_timeout(5200)
    expect(page.locator('#feed-auto-count')).to_have_value('4')
    expect(page.locator('#feed-auto-interval')).to_have_value('25')
    expect(page.locator('#feed-schedule-note')).to_contain_text('Unsaved changes')
    page.reload()
    expect(page.locator('#feed-auto-count')).to_have_value('5')

    # Explicit resume keeps the successful count and uses the resume API flag.
    feed_settings.update(autoPaused=True, autoBatchConfirmed=2, autoCompletedCycles=4,
        autoLastCompletedAt='2026-12-04T08:20:00.000Z', updatedAt='paused-fixture')
    run.update(status='needs_attention', autoBatch=True, message='A reply needs review.')
    run['items'][0].update(status='confirmed', confirmedAt='2026-12-04T09:01:00.000Z')
    run['items'].append(dict(status='skipped', message='No loaded comment.',
        createdAt='2026-12-04T09:01:30.000Z', post=dict(postUrl='https://www.instagram.com/p/skipped/', text='No comments #dance')))
    page.reload()
    expect(page.locator('#feed-cycle-count')).to_have_text('2 / 5')
    expect(page.locator('#feed-cycle-progress')).to_have_attribute('value', '2')
    expect(page.locator('#feed-completed-cycles')).to_have_text('4')
    expect(page.locator('#feed-last-completed time')).to_have_attribute('datetime', '2026-12-04T08:20:00.000Z')
    expect(page.locator('#feed-results .activity-times').first).to_contain_text('Reply confirmed')
    expect(page.locator('#feed-results .activity-times').nth(1)).to_contain_text('Checked')
    expect(page.locator('#resume-feed-schedule')).to_be_visible()
    expect(page.locator('#resume-feed-schedule')).to_have_text('Resume after review')
    page.locator('#resume-feed-schedule').click()
    expect(page.locator('#resume-feed-schedule')).to_be_hidden()
    assert settings_requests[-1]['resumeAuto'] is True
    expect(page.locator('#feed-cycle-count')).to_have_text('2 / 5')

    # An intentional stop has a plain pause action, not an unconfirmed-reply warning.
    feed_settings.update(autoPaused=True, autoPauseReason='stopped', updatedAt='stopped-fixture')
    page.reload()
    expect(page.locator('#feed-schedule-state')).to_have_text('Paused')
    expect(page.locator('#resume-feed-schedule')).to_have_text('Resume schedule')
    expect(page.locator('#review-feed-schedule')).to_be_hidden()
    expect(page.locator('#feed-next-run')).to_have_text('When resumed')
    page.locator('#resume-feed-schedule').click()
    expect(page.locator('#resume-feed-schedule')).to_be_hidden()
    expect(page.locator('#feed-cycle-count')).to_have_text('2 / 5')

    # Offline state pauses sending and preserves the cycle progress.
    offline = True
    page.reload()
    expect(page.locator('#feed-schedule-state')).to_have_text('Offline')
    expect(page.locator('#feed-next-run')).to_have_text('When back online')
    expect(page.locator('#feed-cycle-count')).to_have_text('2 / 5')
    expect(page.locator('#preview-feed')).to_be_disabled()
    expect(page.locator('#start-feed')).to_be_disabled()
    for width in (390, 320):
        page.set_viewport_size(dict(width=width, height=844))
        assert page.evaluate('document.documentElement.scrollWidth <= innerWidth'), f'Overflow at {width}px'
    offline = False
    # A saved server target list must replace stale browser-local targets after reload.
    feed_settings = dict(hashtags=[f'bank{i}' for i in range(19)], updatedAt='fixture-version')
    page.reload()
    assert page.locator('#feed-hashtags').input_value() == ', '.join(f'#bank{i}' for i in range(19))
    assert page.locator('html').get_attribute('data-theme') == 'dark'
    # An expired access gateway may return an HTML sign-in page for an API call.
    # Show a useful connection message instead of a raw JSON parser exception.
    def html_gateway(route):
        route.fulfill(status=200, content_type='text/html', body='<!DOCTYPE html><title>Sign in</title>')
    page.route('**/api/feed-replies/settings', html_gateway)
    page.locator('#save-feed-settings').click()
    expect(page.locator('#toast')).to_contain_text('returned a web page instead of data')
    assert 'Unexpected token' not in page.locator('#toast').inner_text()
    page.unroute('**/api/feed-replies/settings', html_gateway)
    def bad_gateway(route):
        route.fulfill(status=502, content_type='text/html', body='<!DOCTYPE html><title>Bad gateway</title>')
    page.route('**/api/feed-replies/settings', bad_gateway)
    page.locator('#save-feed-settings').click()
    expect(page.locator('#toast')).to_contain_text('AI service is running')
    page.unroute('**/api/feed-replies/settings', bad_gateway)
    assert not errors, errors
    browser.close()
print('PASS: model check, preview/send/stop, custom schedule persistence and validation, unsaved edits, resume progress, offline pause, timestamps, mobile and dark mode.')
