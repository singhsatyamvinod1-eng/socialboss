"""Real browser tests against local HTML; no LinkedIn account or live posting."""

import pytest

from linkedin_automation.config import FEED_URL, Settings
from linkedin_automation.errors import WorkflowError
from linkedin_automation.pages.feed import FeedPage
from linkedin_automation.workflows import run_workflow

DIV_TRIGGER = """
<div class="generated-class" aria-label="Start a post" onclick="openComposer()">
  <div id="draft-text-replaceable-component"><p>Start a post</p></div>
</div>
"""
BUTTON_TRIGGER = '<button onclick="openComposer()"><span>Start a post</span></button>'
NESTED_TRIGGER = """
<div role="button" tabindex="0" onclick="openComposer()">
  <div aria-label="Start a post"><p>Start a post</p></div>
</div>
"""


def feed_html(trigger: str) -> str:
    return f"""
    <!doctype html><html><body>
      <div aria-label="Start a post" hidden>Hidden responsive copy</div>
      {trigger}
      <div role="dialog" hidden id="composer">
        <div role="textbox" contenteditable="true"></div>
        <button onclick="window.published = true">Post</button>
      </div>
      <script>
        window.published = false;
        window.clicks = 0;
        function openComposer() {{
          window.clicks += 1;
          document.getElementById('composer').hidden = false;
        }}
      </script>
    </body></html>
    """


@pytest.mark.parametrize("trigger", [DIV_TRIGGER, BUTTON_TRIGGER, NESTED_TRIGGER])
def test_start_post_opens_empty_editor_without_publishing(page, tmp_path, trigger):
    page.route(
        FEED_URL, lambda route: route.fulfill(body=feed_html(trigger), content_type="text/html")
    )
    run_workflow("start-post", page, Settings(tmp_path, headless=True))

    assert page.url == FEED_URL
    assert page.get_by_role("textbox").is_visible()
    assert page.get_by_role("textbox").inner_text() == ""
    assert page.evaluate("window.clicks") == 1
    assert page.evaluate("window.published") is False


def test_login_waits_for_manual_sign_in_before_clicking(page, tmp_path):
    page.route(
        FEED_URL, lambda route: route.fulfill(body=feed_html(DIV_TRIGGER), content_type="text/html")
    )
    feed = FeedPage(page, Settings(tmp_path, action_timeout_ms=100, login_timeout_ms=3000))
    feed.open()
    page.locator(".generated-class").evaluate("el => { el.hidden = true; }")
    page.evaluate(
        "setTimeout(() => document.querySelector('.generated-class').hidden = false, 500)"
    )
    feed.wait_until_ready()
    feed.open_post_composer()

    assert page.get_by_role("textbox").is_visible()


def test_login_workflow_does_not_open_composer(page, tmp_path):
    page.route(
        FEED_URL, lambda route: route.fulfill(body=feed_html(DIV_TRIGGER), content_type="text/html")
    )
    run_workflow("login", page, Settings(tmp_path, headless=True))
    assert page.evaluate("window.clicks") == 0


def test_headless_missing_login_has_actionable_error(page, tmp_path):
    page.set_content('<input aria-label="Email"><input aria-label="Password" type="password">')
    feed = FeedPage(page, Settings(tmp_path, headless=True, action_timeout_ms=100))
    with pytest.raises(WorkflowError, match="without --headless"):
        feed.wait_until_ready()


def test_a_click_without_a_composer_is_not_reported_as_success(page, tmp_path):
    page.set_content('<div aria-label="Start a post">Start a post</div>')
    feed = FeedPage(page, Settings(tmp_path, action_timeout_ms=1000))
    with pytest.raises(WorkflowError, match="composer editor did not appear"):
        feed.open_post_composer()


def test_missed_share_box_click_recovers_without_clicking_publish(page, tmp_path):
    html = feed_html(BUTTON_TRIGGER).replace('window.clicks += 1;', 'if (++window.clicks === 1) return;')
    page.route(FEED_URL, lambda route: route.fulfill(body=html, content_type='text/html'))
    feed = FeedPage(page, Settings(tmp_path, action_timeout_ms=400))
    feed.open()
    assert feed.open_post_composer().editor.is_visible()
    assert page.evaluate('window.clicks') == 2
    assert not page.evaluate('window.published')


def test_unrelated_editor_dialog_cannot_be_used_for_the_post(page, tmp_path):
    html = feed_html(BUTTON_TRIGGER).replace('<div role="textbox" contenteditable="true"></div>',
        '<textarea aria-label="Feedback"></textarea>').replace('>Post</button>', '>Send feedback</button>')
    page.route(FEED_URL, lambda route: route.fulfill(body=html, content_type='text/html'))
    feed = FeedPage(page, Settings(tmp_path, action_timeout_ms=300))
    feed.open()
    with pytest.raises(WorkflowError, match='composer editor did not appear'):
        feed.open_post_composer()
    assert page.evaluate('window.clicks') == 1
