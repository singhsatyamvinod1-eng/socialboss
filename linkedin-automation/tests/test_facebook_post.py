import json
from contextlib import nullcontext
from datetime import UTC, datetime

import pytest

from linkedin_automation import facebook_verify_cli
from linkedin_automation.errors import WorkflowError
from linkedin_automation.pages.facebook_composer import FacebookComposer, facebook_post_url
from linkedin_automation.pages.facebook_publication import matching_profile_posts
from linkedin_automation.post import ImagePost, PublicationRecord


@pytest.mark.parametrize("inactive", ["disabled", 'style="pointer-events:none"'])
def test_facebook_opens_only_actionable_prompt_once(page, inactive):
    page.set_content(f"""<button {inactive} onclick="window.bad=true">What's on your mind?</button>
      <button onclick="window.opens++;document.querySelector('[role=dialog]').hidden=false">
        What’s on your mind, IDSSPL?</button>
      <div role="dialog" hidden>
        <div role="textbox" contenteditable="true" hidden></div>
        <div role="textbox" contenteditable="true"></div><button onclick="window.bad=true">Post</button>
      </div><script>window.opens=0;window.bad=false</script>""")
    FacebookComposer(page, 4000).open_empty_editor()
    assert page.evaluate("[window.opens,window.bad]") == [1, False]
    assert page.get_by_role("textbox").inner_text() == ""


def test_blocked_facebook_prompt_never_bypasses_overlay(page):
    page.set_content("""<button onclick="window.bad=true">Share a thought</button>
        <div style="position:fixed;inset:0" role="dialog">Review your Page</div>
        <script>window.bad=false</script>""")
    with pytest.raises(WorkflowError, match="post button was blocked"):
        FacebookComposer(page, 600).open_empty_editor()
    assert not page.evaluate("window.bad")


def test_inline_facebook_toolbar_images_are_not_uploads(page):
    page.set_content("""<div role="dialog"><div role="textbox" contenteditable="true"></div>
      <button aria-label="Photo/video"><img width="24" height="24"
        src="data:image/svg+xml,<svg xmlns='http://www.w3.org/2000/svg'/>"></button>
      <img alt="Profile picture" width="40" height="40"
        src="data:image/svg+xml,<svg xmlns='http://www.w3.org/2000/svg'/>"></div>""")
    composer = FacebookComposer(page, 1000)
    assert composer.attachment_count([]) == 0
    assert composer.attachment_count(["missing.jpg"]) == 0


@pytest.mark.parametrize("text,media", [
    ("saved draft", ""), ('<img alt="emoji">', ""), ("", '<button>Remove photo</button>'),
    ("", "<video></video>"), ("", '<img width="120" height="120" alt="Profile picture" '
     'src="data:image/svg+xml,<svg xmlns=\'http://www.w3.org/2000/svg\'/>">'),
])
def test_facebook_preserves_existing_draft(page, text, media):
    page.set_content(f"""<button>What's on your mind?</button><div role="dialog">
      <div role="textbox" contenteditable="true">{text}</div>{media}<button>Post</button></div>""")
    with pytest.raises(WorkflowError, match="No post was submitted"):
        FacebookComposer(page, 1000).prepare(ImagePost(None, "New caption"))
    assert page.get_by_role("textbox").inner_html() == text


@pytest.mark.parametrize("confirmed", [True, False])
def test_facebook_single_submission_and_permalink(page, confirmed):
    html = """<button onclick="document.querySelector('[role=dialog]').hidden=false">
    What's on your mind?</button><div role="dialog" hidden>
    <div role="textbox" contenteditable="true"></div>
    <button onclick="window.clicks++; if(window.confirmed)
    document.querySelector('#result').innerHTML='<a href=/fixture/posts/123>View post</a>'">
    Post</button></div><div id="result"></div><script>window.clicks=0</script>"""
    page.route("https://www.facebook.com/", lambda route: route.fulfill(body=html))
    page.goto("https://www.facebook.com/")
    composer = FacebookComposer(page, 500)
    composer.prepare(ImagePost(None, "Hello, Facebook!"))
    page.evaluate("(value) => window.confirmed=value", confirmed)
    if confirmed:
        assert composer.publish() == "https://www.facebook.com/fixture/posts/123"
    else:
        with pytest.raises(WorkflowError, match="Check Facebook for post"):
            composer.publish()
    assert page.evaluate("window.clicks") == 1


def test_facebook_links_reject_other_sites_and_nonposts():
    assert facebook_post_url("https://evil.com/fixture/posts/123") is None
    assert facebook_post_url("/fixture") is None
    assert facebook_post_url("/permalink.php?story_fbid=123&id=456")


def test_facebook_reel_recovery_matches_caption_with_emoji_and_time(page, tmp_path, monkeypatch):
    def row(owner, reel, date):
        return f"""<div>
          <a href="/profile.php?id={owner}">Author</a>
          <a href="/profile.php?__tn__=%2CO"
            onmouseover="this.href='/reel/{reel}/?__tn__=%2CO';document.querySelector('[role=tooltip]').textContent='{date}'">
            Published</a>
          <div data-ad-preview="message"><div>Neo Helps Zuzu <img alt="🐰"> | A story</div>
          <div>Watch together. <img alt="🌙"></div></div>
        </div>"""

    html = "<main>" + row("123", 11, "Wednesday 11 November 2026 at 16:29")
    html += row("123", 22, "Tuesday 10 November 2026 at 16:29")
    html += row("999", 33, "Wednesday 11 November 2026 at 16:29")
    html += '<div role="tooltip"></div></main>'
    page.context.route("https://www.facebook.com/profile.php?id=123", lambda route: route.fulfill(
        body=html, content_type="text/html; charset=utf-8"
    ))
    page.context.add_cookies([{"name": "c_user", "value": "123", "url": "https://www.facebook.com/"}])
    monkeypatch.setattr(facebook_verify_cli, "browser_page", lambda *args, **kwargs: nullcontext(page))
    clip = tmp_path / "clip.mp4"
    clip.write_bytes(b"fixture video")
    post = ImagePost(None, "Neo Helps Zuzu 🐰 | A story\n\nWatch together. 🌙", video=clip)
    receipt = PublicationRecord(tmp_path, post)
    receipt.path.parent.mkdir()
    attempted = datetime(2026, 11, 11, 16, 29, 17).astimezone(UTC)
    receipt.path.write_text(json.dumps({"status": "pending", "attempted_at": attempted.isoformat()}))
    expected = {
        "status": "published", "post_url": "https://www.facebook.com/reel/11/",
        "published_at": attempted.replace(second=0).isoformat(),
    }
    assert facebook_verify_cli.verify(tmp_path, post) == expected
    assert json.loads(receipt.path.read_text()) == expected


def test_facebook_page_recovery_checks_managed_page_author(page, tmp_path, monkeypatch):
    html = '''<main><div>
      <a href="https://www.facebook.com/IDSSPLTechnology/?__tn__=-UC%2CP-R">IDSSPL</a>
      <a href="/?__tn__=%2CO%2CP-R" onmouseover="this.href='/IDSSPLTechnology/posts/123?__tn__=%2CO';
        document.querySelector('[role=tooltip]').textContent='Friday 4 December 2026 at 14:30'">Published</a>
      <div data-ad-preview="message">Pass the Case. Keep the Context.</div>
    </div><div>
      <a href="/OtherPage/">Other Page</a>
      <a href="/?__tn__=%2CO" onmouseover="this.href='/OtherPage/posts/456'">Published</a>
      <div data-ad-preview="message">Pass the Case. Keep the Context.</div>
    </div><div role="tooltip"></div></main>'''
    page.context.route("https://www.facebook.com/IDSSPLTechnology/", lambda route: route.fulfill(
        body=html, content_type="text/html; charset=utf-8"
    ))
    monkeypatch.setattr(facebook_verify_cli, "browser_page", lambda *args, **kwargs: nullcontext(page))
    post = ImagePost(None, "Pass the Case. Keep the Context.")
    receipt = PublicationRecord(tmp_path, post)
    receipt.path.parent.mkdir()
    attempted = datetime(2026, 12, 4, 14, 30, 17).astimezone(UTC)
    receipt.path.write_text(json.dumps({"status": "pending", "attempted_at": attempted.isoformat()}))
    assert matching_profile_posts(page, "https://www.facebook.com/IDSSPLTechnology/",
                                  post.caption, 1000) == {
        "https://www.facebook.com/IDSSPLTechnology/posts/123": None
    }
    result = facebook_verify_cli.verify(tmp_path, post, "https://www.facebook.com/IDSSPLTechnology/")
    assert result["status"] == "published"
    assert result["post_url"] == "https://www.facebook.com/IDSSPLTechnology/posts/123"


def test_facebook_accepts_generic_attachment_preview_and_never_clicks_post_during_preparation(page, tmp_path):
    image = tmp_path / 'news.jpg'; image.write_bytes(b'fixture')
    page.set_content('''<button onclick="document.querySelector('[role=dialog]').hidden=false">What's on your mind?</button>
    <div role="dialog" hidden><div role="textbox" contenteditable="true"></div>
      <button aria-label="Photo/video" onclick="this.nextElementSibling.hidden=false">Add</button>
      <input type="file" accept="image/*" hidden onchange="this.after(Object.assign(document.createElement('button'),{ariaLabel:'Remove photo'}))">
      <button onclick="window.postClicks++">Post</button>
    </div><script>window.postClicks=0</script>''')
    composer = FacebookComposer(page, 1000)
    composer.prepare(ImagePost(image, 'testing'))
    assert page.get_by_role('button', name='Remove photo').count() == 1
    assert page.evaluate('window.postClicks') == 0


def test_facebook_missing_attachment_stops_before_post(page, tmp_path):
    image = tmp_path / 'news.jpg'; image.write_bytes(b'fixture')
    page.set_content('''<button onclick="document.querySelector('[role=dialog]').hidden=false">What's on your mind?</button>
    <div role="dialog" hidden><div role="textbox" contenteditable="true"></div>
      <img alt="Profile picture" src="/avatar.jpg"><input type="file" accept="image/*">
      <button onclick="window.postClicks++">Post</button>
    </div><script>window.postClicks=0</script>''')
    with pytest.raises(WorkflowError, match='did not show all attached photos'):
        FacebookComposer(page, 500).prepare(ImagePost(image, 'testing'))
    assert page.evaluate('window.postClicks') == 0


def test_facebook_counts_multi_photo_overflow_tile(page):
    photos = ''.join(
        f'<img alt="Photo {index}" width="120" height="120" '
        'src="data:image/svg+xml,<svg xmlns=\'http://www.w3.org/2000/svg\'></svg>">'
        for index in range(5)
    )
    page.set_content(
        '<div role="dialog"><div role="textbox" contenteditable="true"></div>'
        + photos + '<span>+2</span><button aria-label="Photo/video, 6 added"></button></div>'
    )
    composer = FacebookComposer(page, 1000)
    assert composer.attachment_count([f'image-{index}.png' for index in range(6)]) == 6


def test_facebook_multi_photo_review_step_does_not_submit_during_preparation(page):
    page.set_content('''<button onclick="document.querySelector('[role=dialog]').hidden=false">What's on your mind?</button>
    <div role="dialog" hidden><div role="textbox" contenteditable="true"></div>
      <button onclick="const parent=this.parentElement;this.remove();const post=document.createElement('button');
      post.textContent='Post';post.onclick=()=>window.postClicks++;parent.append(post)">Next</button>
    </div><script>window.postClicks=0</script>''')
    composer = FacebookComposer(page, 1000)
    composer.prepare(ImagePost(None, 'Hello, Facebook!'))
    assert composer.submit_button.is_visible()
    assert page.evaluate('window.postClicks') == 0


@pytest.mark.parametrize("stuck", [True, False])
def test_audience_gate(page, stuck):
    page.set_content("""<div role="dialog">Review audience
    <button onclick="this.parentElement.innerHTML=window.next">Continue</button></div>""")
    html = (
        "Update settings"
        if stuck
        else """Who can see your future posts and reels?
    <button>Public</button><button onclick="this.parentElement.innerHTML=
    '&lt;div role=textbox contenteditable=true&gt;&lt;/div&gt;'">Save</button>"""
    )
    page.evaluate("(html) => window.next=html", html)
    composer = FacebookComposer(page, 1000, audience="Public")
    if stuck:
        with pytest.raises(WorkflowError, match="stuck loading"):
            composer.wait_for_composer()
    else:
        composer.wait_for_composer()
        assert composer.editor.is_visible()


@pytest.mark.parametrize(
    "links,success",
    [
        ({"https://www.facebook.com/fixture/posts/2"}, True),
        ({"https://www.facebook.com/fixture/posts/1"}, False),
        (
            {
                "https://www.facebook.com/fixture/posts/2",
                "https://www.facebook.com/fixture/posts/3",
            },
            False,
        ),
    ],
)
def test_profile_confirmation_requires_one_new_link(page, monkeypatch, links, success):
    page.set_content(
        '<div role="dialog"><div role="textbox" contenteditable="true"></div>'
        '<button onclick="window.clicks++">Post</button></div>'
    )
    page.evaluate("window.clicks=0")
    composer = FacebookComposer(page, 100)
    composer.profile_url = "https://www.facebook.com/profile.php?id=123"
    composer.previous_links = {"https://www.facebook.com/fixture/posts/1"}
    monkeypatch.setattr(composer, "matching_profile_links", lambda: links)
    if success:
        assert composer.publish().endswith("/posts/2")
    else:
        with pytest.raises(WorkflowError):
            composer.publish()
    assert page.evaluate("window.clicks") == 1
