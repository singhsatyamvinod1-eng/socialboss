"""X login verification and session reuse without a real account."""

import pytest

from linkedin_automation.config import Settings, default_profile_dir
from linkedin_automation.errors import WorkflowError
from linkedin_automation.pages.x import X_URL, XLoginPage
from linkedin_automation.session import SessionStore
from linkedin_automation.workflows import run_workflow

NAVIGATION = '<button data-testid="SideNav_AccountSwitcher_Button">Account</button>'
CURRENT_NAVIGATION = '<button aria-label="Account menu">Account</button>'


def test_x_session_saved_and_reused(browser, page, tmp_path):
    settings = Settings(tmp_path, platform="x", headless=True, action_timeout_ms=500)
    page.route(X_URL, lambda route: route.fulfill(body=NAVIGATION))
    page.context.add_cookies([{"name": "auth_token", "value": "fixture", "url": X_URL}])
    run_workflow("login", page, settings)
    state = SessionStore(tmp_path).load()
    assert any(cookie["name"] == "auth_token" for cookie in state["cookies"])
    context = browser.new_context(storage_state=state)
    try:
        restored = context.new_page()
        restored.route(X_URL, lambda route: route.fulfill(body=NAVIGATION))
        run_workflow("login", restored, settings)
        assert XLoginPage(restored, settings).authenticated()
    finally:
        context.close()


@pytest.mark.parametrize("signed_in,accepted", [("Idsspl_pvt", True), ("DifferentUser", False)])
@pytest.mark.parametrize("current_layout", [False, True])
def test_x_expected_handle_controls_session_and_publishing_account(page, tmp_path, signed_in, accepted, current_layout):
    settings = Settings(tmp_path, platform="x", headless=True, action_timeout_ms=500)
    body = (CURRENT_NAVIGATION + f'<nav aria-label="Primary"><a aria-label="Profile" href="/{signed_in}">Profile</a></nav>'
            if current_layout else NAVIGATION + f'<a data-testid="AppTabBar_Profile_Link" href="/{signed_in}">Profile</a>')
    page.route(X_URL, lambda route: route.fulfill(body=body))
    page.context.add_cookies([{"name": "auth_token", "value": "fixture", "url": X_URL}])
    if accepted:
        run_workflow("login", page, settings, x_expected_handle="Idsspl_pvt")
        assert SessionStore(tmp_path).path.exists()
    else:
        with pytest.raises(WorkflowError, match="not signed in as @Idsspl_pvt"):
            run_workflow("login", page, settings, x_expected_handle="Idsspl_pvt")
        assert not SessionStore(tmp_path).path.exists()


@pytest.mark.parametrize("url,body,cookie", [
    (X_URL, NAVIGATION, False),
    (X_URL, '<input type="password">' + NAVIGATION, True),
    ("https://x.com/account/access", NAVIGATION, True),
    ("https://x.com/i/flow/login", NAVIGATION, True),
    ("https://example.org/home", NAVIGATION, True),
    (X_URL, "Sign in", True),
])
def test_x_unverified_session_not_saved(page, tmp_path, url, body, cookie):
    settings = Settings(tmp_path, platform="x", headless=True, action_timeout_ms=100)
    page.route("**/*", lambda route: route.fulfill(body=body))
    if cookie:
        page.context.add_cookies([{"name": "auth_token", "value": "fixture", "url": X_URL}])
    page.goto(url)
    with pytest.raises(WorkflowError, match="No new X session was saved"):
        XLoginPage(page, settings).wait_until_ready()
    assert not SessionStore(tmp_path).path.exists()


def test_x_temporary_login_limit_stops_without_saving_session(page, tmp_path):
    settings = Settings(tmp_path, platform="x", headless=True, action_timeout_ms=500)
    page.route(X_URL, lambda route: route.fulfill(body="<p>We’ve temporarily limited your login. Please try again later.</p>"))
    page.goto(X_URL)
    with pytest.raises(WorkflowError, match="temporarily limited this login"):
        XLoginPage(page, settings).wait_until_ready()
    assert not SessionStore(tmp_path).path.exists()


def test_current_x_layout_still_requires_a_valid_session_and_blocks_suspension(page, tmp_path):
    settings = Settings(tmp_path, platform='x', headless=True, action_timeout_ms=100)
    page.route(X_URL, lambda route: route.fulfill(body=CURRENT_NAVIGATION))
    page.goto(X_URL)
    assert not XLoginPage(page, settings).authenticated()
    page.unroute(X_URL)
    page.route(X_URL, lambda route: route.fulfill(
        body=CURRENT_NAVIGATION + '<h1>Your account is suspended</h1>'))
    page.context.add_cookies([{'name': 'auth_token', 'value': 'fixture', 'url': X_URL}])
    page.goto(X_URL)
    with pytest.raises(WorkflowError, match='account is suspended'):
        XLoginPage(page, settings).wait_until_ready()
    assert not SessionStore(tmp_path).path.exists()


def test_interactive_x_login_opens_public_sign_in_entry(page, tmp_path):
    settings = Settings(tmp_path, platform='x', headless=False)
    page.route('https://x.com/', lambda route: route.fulfill(body='<input aria-label="Email or username">'))
    XLoginPage(page, settings).open()
    assert page.url == 'https://x.com/'


def test_x_has_isolated_storage_and_rejects_publishing(page, tmp_path):
    assert default_profile_dir("x") not in {
        default_profile_dir("linkedin"), default_profile_dir("instagram")
    }
    with pytest.raises(ValueError, match="X requires"):
        run_workflow("start-post", page, Settings(tmp_path, platform="x"))
