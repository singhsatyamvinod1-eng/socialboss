"""Comment history UI, daily check and deletion tests with intercepted fixtures only."""
from pathlib import Path

from playwright.sync_api import sync_playwright

PUBLIC = Path(__file__).resolve().parents[1] / 'public'
comment_id = 'a' * 64
entry = dict(id=comment_id, text='<script>Thanks for the lovely comment!</script>',
    createdAt='2026-10-07T10:00:00Z', status='confirmed', deletedAt=None, deleteStatus=None,
    reference=dict(author='me', platformCommentId='123', commentUrl='https://www.instagram.com/p/fixture/c/123/'),
    parent=dict(author='Alice', text='Lovely!'), post=dict(postUrl='https://www.instagram.com/p/fixture/'),
    hashtags=['dance'], latest=dict(likes=7, replyCount=None, partial=True,
        replies=[dict(id='r1', author='Bob', text='<script>@me Looks great!</script>', time='2026-10-08T00:00:00Z')]),
    lastCheckedAt='2026-10-08T01:00:00Z', checkStatus='found')
requests = []
worker = None
saved_reference = entry['reference'].copy()
followups = dict(enabled=False, paused=False, message='Off. No follow-up replies will be sent.', confirmed=0,
    lastAt=None, nextAt=None)
history = dict(timezone='Asia/Kolkata', lastAutoDate=None, check=None, entries=[entry],
    summary=dict(tracked=1, likes=7, likesKnown=1, replies=1, repliesKnown=1, repliesPartial=True))


def route_request(route):
    path = route.request.url.split('socialboss.test', 1)[1].split('?', 1)[0]
    if path == '/api/state':
        return route.fulfill(json=dict(token='fixture', posts=[],
            accounts=[dict(id='instagram', name='Instagram', session='saved', login=True, publishing=True)],
            worker=worker, features=dict(commentHistory=True, locateComment=True, followupReplies=True),
            commentHistory=history, followups=followups, storageRoot='fixture'))
    if path == '/api/comment-history/followups/settings':
        body = route.request.post_data_json
        requests.append(dict(path=path, body=body))
        followups.update(enabled=body['enabled'], paused=False if body['resume'] else followups['paused'],
            message='Watching for new replies.' if body['enabled'] else 'Off. No follow-up replies will be sent.',
            nextAt='2026-10-08T01:20:00Z' if body['enabled'] else None)
        return route.fulfill(json=followups)
    if path == '/api/comment-history/check':
        body = route.request.post_data_json
        requests.append(dict(path=path, body=body))
        history.update(lastAutoDate='2026-10-08', check=dict(status='completed', message='Checked 1 comment.'))
        return route.fulfill(json=dict(started=True))
    if path.endswith('/delete'):
        requests.append(dict(path=path, body=route.request.post_data_json))
        entry['deletedAt'] = '2026-10-08T01:00:00Z'
        return route.fulfill(json=dict(status='confirmed', message='Comment deleted. History retained.'))
    if path.endswith('/locate'):
        requests.append(dict(path=path, body=route.request.post_data_json))
        entry.update(reference=saved_reference, status='confirmed')
        return route.fulfill(json=dict(status='found', message='Comment verified. No deletion was requested.'))
    file = PUBLIC / ('index.html' if path == '/' else path.lstrip('/'))
    types = {'.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css', '.svg': 'image/svg+xml'}
    return route.fulfill(body=file.read_bytes(), content_type=types.get(file.suffix, 'text/plain'))


with sync_playwright() as playwright:
    browser = playwright.chromium.launch(channel='chrome')
    page = browser.new_page(viewport=dict(width=1440, height=1000))
    page.add_init_script("""const RealDate=Date;window.Date=class extends RealDate{
      constructor(...args){super(...(args.length?args:['2026-10-08T01:00:00Z']));}
      static now(){return new RealDate('2026-10-08T01:00:00Z').valueOf();}};""")
    errors = []
    page.on('pageerror', lambda error: errors.append(str(error)))
    page.route('http://socialboss.test/**', route_request)
    page.goto('http://socialboss.test/#history')
    page.get_by_text('Checked 1 comment.', exact=True).wait_for()
    assert len(requests) == 1 and requests[0]['body'] == dict(automatic=True)
    assert page.locator('#comment-history-list script').count() == 0
    page.get_by_text('View received replies (1 loaded)', exact=True).click()
    assert page.locator('#comment-history-list script').count() == 0
    assert '7' in page.locator('.history-metrics').inner_text()
    page.get_by_role('button', name='Delete comment', exact=True).click()
    page.get_by_role('button', name='Keep comment', exact=True).click()
    assert len(requests) == 1
    page.get_by_role('button', name='Check now', exact=True).click()
    page.wait_for_function('document.querySelector("#check-comment-history").disabled===false')
    assert requests[-1]['body'] == dict(automatic=False)
    page.reload()
    page.get_by_role('button', name='Delete comment', exact=True).wait_for()
    assert len([item for item in requests if item['body'].get('automatic')]) == 1
    entry.update(checkStatus='unavailable', checkMessage='The saved comment was not located.')
    page.evaluate("document.dispatchEvent(new Event('visibilitychange'))")
    page.get_by_text('Previously sent · visibility not verified', exact=True).wait_for()
    assert page.get_by_text('Posted comment', exact=True).count() == 0
    assert page.get_by_text('The saved comment was not located.', exact=True).is_visible()
    assert page.get_by_text('On Instagram, find the comment above', exact=False).is_visible()
    entry.update(checkStatus='found', checkMessage='Located on Instagram.')
    history['check'] = dict(status='running', message='Checking likes and replies…')
    page.evaluate("document.dispatchEvent(new Event('visibilitychange'))")
    page.get_by_text('Checking likes and replies…', exact=True).wait_for()
    assert page.get_by_role('button', name='Check now', exact=True).is_disabled()
    page.get_by_role('button', name='Delete comment', exact=True).click()
    assert page.get_by_role('button', name='Delete from Instagram', exact=True).is_enabled()
    assert page.get_by_text('Likes and replies are being checked in the background.', exact=False).is_visible()
    page.get_by_role('button', name='Keep comment', exact=True).click()
    history['check'] = dict(status='completed', message='Checked 1 comment.')
    artifacts = Path(__file__).resolve().parents[1] / 'test-artifacts'
    artifacts.mkdir(exist_ok=True)
    page.screenshot(path=str(artifacts / 'comment-history-desktop.png'), full_page=True)
    page.set_viewport_size(dict(width=390, height=844))
    assert page.evaluate('document.documentElement.scrollWidth <= innerWidth')
    page.screenshot(path=str(artifacts / 'comment-history-mobile.png'), full_page=True)
    worker = dict(type='feed-replies', platform='instagram')
    entry.update(reference=None, status='needs_attention')
    page.evaluate("document.dispatchEvent(new Event('visibilitychange'))")
    page.get_by_text('Submission needs review', exact=True).wait_for()
    page.get_by_role('button', name='Delete comment', exact=True).click()
    assert page.get_by_role('button', name='Delete from Instagram', exact=True).is_disabled()
    assert page.get_by_role('button', name='Verify on Instagram', exact=True).is_disabled()
    assert page.get_by_text('Feed replies is running.', exact=False).is_visible()
    worker = None
    page.evaluate("document.dispatchEvent(new Event('visibilitychange'))")
    page.get_by_role('button', name='Verify on Instagram', exact=True).click()
    page.get_by_text('Comment verified. You can now confirm deletion.', exact=True).wait_for()
    assert requests[-1]['path'] == f'/api/comment-history/{comment_id}/locate'
    assert not any(item['path'].endswith('/delete') for item in requests)
    page.get_by_role('button', name='Delete from Instagram', exact=True).click()
    page.get_by_text('Deleted comment', exact=True).wait_for()
    assert requests[-1]['body'] == dict(confirm=True)
    assert requests[-1]['path'] == f'/api/comment-history/{comment_id}/delete'
    assert '<script>Thanks for the lovely comment!</script>' in page.locator('#comment-history-list').inner_text()
    assert page.get_by_role('button', name='Delete comment', exact=True).count() == 0
    assert page.get_by_role('link', name='Export history', exact=True).get_attribute('href') == '/api/comment-history/export'
    # Explicit enable/disable and pause recovery only change the saved schedule.
    page.get_by_label('Reply to responses automatically', exact=True).check()
    page.evaluate("document.dispatchEvent(new Event('visibilitychange'))")
    assert page.get_by_label('Reply to responses automatically', exact=True).is_checked()
    page.locator('#save-followups').click()
    page.get_by_text('Watching for new replies.', exact=True).wait_for()
    assert requests[-1]['body'] == dict(enabled=True, resume=False)
    assert page.get_by_text('Next check', exact=False).is_visible()
    followups.update(paused=True, message='Paused. Check the uncertain follow-up on Instagram.')
    page.reload()
    page.get_by_role('button', name='Resume after checking', exact=True).click()
    page.get_by_text('Watching for new replies.', exact=True).wait_for()
    assert requests[-1]['body'] == dict(enabled=True, resume=True)
    page.get_by_label('Reply to responses automatically', exact=True).uncheck()
    page.locator('#save-followups').click()
    page.get_by_text('Off. No follow-up replies will be sent.', exact=True).wait_for()
    page.screenshot(path=str(artifacts / 'followup-controls-mobile.png'), full_page=True)
    assert page.evaluate('document.documentElement.scrollWidth <= innerWidth')
    assert not errors, errors
    browser.close()
print('PASS: morning check once, manual check, metrics, escaping, deletion confirmation, retained history and mobile UI.')
