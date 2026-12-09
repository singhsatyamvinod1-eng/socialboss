"""Facebook login verification and session reuse without a real account."""

import pytest

from linkedin_automation.config import Settings, default_profile_dir
from linkedin_automation.errors import WorkflowError
from linkedin_automation.pages.facebook import FACEBOOK_URL, FacebookLoginPage
from linkedin_automation.session import SessionStore
from linkedin_automation.workflows import run_workflow

NAVIGATION = '<div role="banner"><button aria-label="Account">Account</button></div>'


def test_facebook_session_saved_and_reused(browser, page, tmp_path):
    settings = Settings(tmp_path, platform="facebook", headless=True, action_timeout_ms=500)
    page.route(FACEBOOK_URL, lambda route: route.fulfill(body=NAVIGATION))
    page.context.add_cookies(
        [{"name": name, "value": "fixture", "url": FACEBOOK_URL} for name in ("c_user", "xs")]
    )
    run_workflow("login", page, settings)
    state = SessionStore(tmp_path).load()
    assert any(cookie["name"] == "c_user" for cookie in state["cookies"])
    context = browser.new_context(storage_state=state)
    try:
        restored = context.new_page()
        restored.route(FACEBOOK_URL, lambda route: route.fulfill(body=NAVIGATION))
        run_workflow("login", restored, settings)
        assert FacebookLoginPage(restored, settings).authenticated()
    finally:
        context.close()


@pytest.mark.parametrize(
    "url,body,cookie",
    [
        (FACEBOOK_URL, NAVIGATION, False),
        (FACEBOOK_URL, '<input type="password">' + NAVIGATION, True),
        ("https://www.facebook.com/checkpoint/", NAVIGATION, True),
        ("https://www.facebook.com/login/", NAVIGATION, True),
        ("https://example.org/home", NAVIGATION, True),
        (FACEBOOK_URL, "Sign in", True),
    ],
)
def test_facebook_unverified_session_not_saved(page, tmp_path, url, body, cookie):
    settings = Settings(tmp_path, platform="facebook", headless=True, navigation_timeout_ms=100)
    page.route("**/*", lambda route: route.fulfill(content_type="text/html", body=body))
    if cookie:
        page.context.add_cookies(
            [{"name": name, "value": "fixture", "url": FACEBOOK_URL} for name in ("c_user", "xs")]
        )
    page.goto(url)
    with pytest.raises(WorkflowError, match="No new Facebook session was saved") as failure:
        FacebookLoginPage(page, settings).wait_until_ready()
    if "checkpoint" in url:
        assert "account check" in str(failure.value)
    elif not cookie:
        assert "missing or expired" in str(failure.value)
    elif body == "Sign in":
        assert "account menu did not load" in str(failure.value)
    elif "login" in url or "password" in body:
        assert "sign in again" in str(failure.value)
    assert not SessionStore(tmp_path).path.exists()


def test_slow_facebook_account_menu_uses_navigation_timeout(page, tmp_path):
    settings = Settings(tmp_path, platform="facebook", headless=True,
                        action_timeout_ms=100, navigation_timeout_ms=2500)
    page.route(FACEBOOK_URL, lambda route: route.fulfill(
        content_type="text/html", body='<div role="banner" hidden>'
        '<button aria-label="Account, your profile">Menu</button></div>'
        '<script>setTimeout(() => document.querySelector("div").hidden = false, 650)</script>'))
    page.context.add_cookies(
        [{"name": name, "value": "fixture", "url": FACEBOOK_URL} for name in ("c_user", "xs")]
    )
    login = FacebookLoginPage(page, settings)
    login.open()
    login.wait_until_ready()
    assert login.authenticated()


def test_facebook_has_isolated_storage_and_rejects_publishing(page, tmp_path):
    assert default_profile_dir("facebook") not in {
        default_profile_dir("linkedin"),
        default_profile_dir("instagram"),
    }
    with pytest.raises(ValueError, match="Facebook requires"):
        run_workflow("start-post", page, Settings(tmp_path, platform="facebook"))
