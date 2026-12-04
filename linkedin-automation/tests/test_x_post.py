import pytest

from linkedin_automation.errors import WorkflowError
from linkedin_automation.pages.x_composer import XComposer
from linkedin_automation.pages.x_publication import check_profile
from linkedin_automation.post import ImagePost


@pytest.mark.parametrize("confirm", [True, False])
def test_x_single_click_and_link_confirmation(page, confirm):
    html = '''<div role="dialog"><div contenteditable="true" data-testid="tweetTextarea_0"></div>
    <button data-testid="tweetButton" onclick="window.clicks++; if(window.confirmPost)
    document.querySelector('#toast').innerHTML='<a href=/fixture/status/123456>View</a>'">Post
    </button>
    </div><div id="toast" data-testid="toast"></div>
    <script>window.clicks=0;</script>'''
    page.route('https://x.com/**', lambda route: route.fulfill(body=html))
    composer = XComposer(page, 500)
    composer.prepare(ImagePost(None, 'Hello, X!'))
    page.evaluate('(value) => window.confirmPost=value', confirm)
    if confirm:
        assert composer.publish() == 'https://x.com/fixture/status/123456'
    else:
        with pytest.raises(WorkflowError, match='will not be submitted again'):
            composer.publish()
    assert page.evaluate('window.clicks') == 1


def test_x_validates_caption_and_photo_count(tmp_path):
    with pytest.raises(WorkflowError, match='280'):
        XComposer.validate(ImagePost(None, 'a' * 281))
    image = tmp_path / 'photo.png'
    image.write_bytes(b'fixture')
    with pytest.raises(WorkflowError, match='four'):
        XComposer.validate(ImagePost(image, 'hello', (image,) * 4))


def test_x_video_upload_reports_suspension_before_submission(page, tmp_path):
    upload_url = "https://upload.x.com/i/media/upload.json"
    html = f"""<div role="dialog">
        <div contenteditable="true" data-testid="tweetTextarea_0"></div>
        <input type="file" data-testid="fileInput" onchange="upload(this.files[0].name)">
        <div id="attachment-slot"></div>
        <button data-testid="tweetButton" onclick="window.submitted = true">Post</button>
        </div><script>
        async function upload(name) {{
            await fetch('{upload_url}', {{method:'POST'}});
            const attachment = document.querySelector('#attachment-slot');
            attachment.dataset.testid = 'attachments';
            attachment.textContent = name + ': Something went wrong';
        }}
        </script>"""
    page.route("https://x.com/compose/post", lambda route: route.fulfill(body=html, content_type="text/html"))
    page.route(upload_url, lambda route: route.fulfill(
        status=403, headers={"Access-Control-Allow-Origin": "https://x.com"},
        json={"errors": [{"code": 64, "message": "Private platform response"}]},
    ))
    clip = tmp_path / "clip.mp4"
    clip.write_bytes(b"video fixture")
    with pytest.raises(WorkflowError, match="account is suspended"):
        XComposer(page, 3000).prepare(ImagePost(None, "Testing", video=clip))
    assert not page.evaluate("window.submitted")


def x_row(user, number, when, caption, photos=0):
    return f'''<article data-testid="tweet"><div data-testid="User-Name"><a href="/{user}">Author</a>
      <a href="/{user}/status/{number}"><time datetime="{when}">Date</time></a></div>
      <div data-testid="tweetText">{caption}</div>{'<div data-testid="tweetPhoto"></div>' * photos}</article>'''


def test_x_profile_verification_matches_owner_time_caption_and_photo_count(page, tmp_path):
    image = tmp_path / 'test.png'; image.write_bytes(b'test')
    profile = x_row('me', 1, '2026-11-10T14:29:15Z', 'testing', 1)
    profile += x_row('me', 2, '2026-11-10T14:29:10Z', 'testing')
    profile += x_row('other', 3, '2026-11-10T14:29:15Z', 'testing', 1)
    profile += x_row('me', 4, '2026-10-01T14:29:15Z', 'testing', 1)
    page.route('https://x.com/me', lambda route: route.fulfill(body=profile, content_type='text/html'))
    assert check_profile(page, ImagePost(image, 'testing'), '2026-11-10T14:29:00Z', handle='me') == {
        'status': 'published', 'post_url': 'https://x.com/me/status/1', 'published_at': '2026-11-10T14:29:15+00:00'}
    assert check_profile(page, ImagePost(image, 'missing'), '2026-11-10T14:29:00Z', handle='me') == {'status': 'not_found'}


def test_x_single_click_can_confirm_on_own_profile_without_a_toast(page):
    from datetime import UTC, datetime
    html = '''<a data-testid="AppTabBar_Profile_Link" href="/me">Profile</a>
    <div role="dialog"><div contenteditable="true" data-testid="tweetTextarea_0"></div>
    <button data-testid="tweetButton" onclick="localStorage.clicks = +(localStorage.clicks || 0) + 1">Post</button></div>'''
    now = datetime.now(UTC).isoformat()
    profile = x_row('me', 1, now, 'testing') + x_row('me', 2, '2020-01-01T00:00:00Z', 'older')
    page.route('https://x.com/compose/post', lambda route: route.fulfill(body=html, content_type='text/html'))
    page.route('https://x.com/me', lambda route: route.fulfill(body=profile, content_type='text/html'))
    composer = XComposer(page, 500)
    composer.prepare(ImagePost(None, 'testing'))
    assert composer.publish() == 'https://x.com/me/status/1'
    assert page.evaluate('localStorage.clicks') == '1'


@pytest.mark.parametrize('status,detail', [(403, 'HTTP 403'), (200, 'code 187')])
def test_x_reports_sanitized_submit_response_without_repeating_click(page, status, detail):
    html = '''<div role="dialog"><div contenteditable="true" data-testid="tweetTextarea_0"></div>
    <button data-testid="tweetButton" onclick="window.clicks++; fetch('/i/api/graphql/fixture/CreateTweet',{method:'POST'})">Post</button>
    </div><script>window.clicks=0</script>'''
    page.route('https://x.com/compose/post', lambda route: route.fulfill(body=html, content_type='text/html'))
    page.route('https://x.com/i/api/graphql/fixture/CreateTweet', lambda route: route.fulfill(
        status=status, json={'errors': [{'code': 187, 'message': 'Raw response should not reach logs'}], 'data': {'create_tweet': None}}))
    composer = XComposer(page, 600)
    composer.prepare(ImagePost(None, 'testing'))
    with pytest.raises(WorkflowError, match=detail) as error:
        composer.publish()
    assert 'Raw response' not in str(error.value)
    assert page.evaluate('window.clicks') == 1
