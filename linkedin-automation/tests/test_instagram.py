"""Isolated browser fixtures; no real Instagram login or credentials."""

import json
from dataclasses import replace

import pytest

from linkedin_automation.config import Settings, default_profile_dir
from linkedin_automation.errors import WorkflowError
from linkedin_automation.pages.instagram import (
    INSTAGRAM_URL,
    InstagramCredentials,
    InstagramLoginPage,
)
from linkedin_automation.session import SessionStore
from linkedin_automation.workflows import run_workflow

NAVIGATION = '<a href="/direct/inbox/">Messages</a><a href="/explore/">Explore</a>'
LOGIN = """<input name="email"><input name="pass" type="password">
<button aria-label="Log In" onclick="document.cookie='sessionid=fixture-token;path=/;secure';
document.body.innerHTML='<a href=/direct/inbox/>Messages</a>'">Log in</button>"""


def settings(tmp_path):
    return Settings(tmp_path, platform="instagram", headless=True, action_timeout_ms=1500)


def test_instagram_login_saves_verified_state_without_password(page, tmp_path):
    page.route(INSTAGRAM_URL, lambda route: route.fulfill(body=LOGIN, content_type="text/html"))
    credentials = InstagramCredentials("test-account", "fixture-password")
    run_workflow("login", page, settings(tmp_path), credentials=credentials)
    state = SessionStore(tmp_path).load()
    assert any(cookie["name"] == "sessionid" for cookie in state["cookies"])
    assert "fixture-password" not in json.dumps(state)
    assert credentials.password == ""


def test_instagram_session_restores_in_another_browser_context(browser, tmp_path):
    state = {
        "cookies": [
            {
                "name": "sessionid",
                "value": "fixture-token",
                "domain": ".instagram.com",
                "path": "/",
                "expires": -1,
                "httpOnly": True,
                "secure": True,
                "sameSite": "Lax",
            }
        ],
        "origins": [],
    }
    SessionStore(tmp_path).path.write_text(json.dumps(state))
    context = browser.new_context(storage_state=SessionStore(tmp_path).load())
    try:
        page = context.new_page()
        page.route(INSTAGRAM_URL, lambda route: route.fulfill(body=NAVIGATION))
        run_workflow("login", page, settings(tmp_path))
        assert InstagramLoginPage(page, settings(tmp_path)).authenticated()
    finally:
        context.close()


@pytest.mark.parametrize(
    "url,body,with_cookie",
    [
        (INSTAGRAM_URL, NAVIGATION, False),
        (INSTAGRAM_URL, '<input name="pass" type="password">' + NAVIGATION, True),
        (INSTAGRAM_URL + "challenge/", NAVIGATION, True),
    ],
)
def test_instagram_incomplete_login_is_not_saved(page, tmp_path, url, body, with_cookie):
    page.route("https://www.instagram.com/**", lambda route: route.fulfill(body=body))
    if with_cookie:
        page.context.add_cookies(
            [{"name": "sessionid", "value": "fixture-token", "url": INSTAGRAM_URL}]
        )
    login = InstagramLoginPage(page, replace(settings(tmp_path), action_timeout_ms=100))
    page.goto(url)
    with pytest.raises(WorkflowError, match="No new Instagram session was saved"):
        login.wait_until_ready()
    assert not SessionStore(tmp_path).path.exists()


def test_instagram_password_is_not_sent_to_another_host(page, tmp_path):
    page.route(
        "https://example.org/", lambda route: route.fulfill(body=LOGIN, content_type="text/html")
    )
    page.goto("https://example.org/")
    login = InstagramLoginPage(page, settings(tmp_path))
    with pytest.raises(WorkflowError):
        login.submit(InstagramCredentials("fixture-user", "fixture-password"))
    assert page.locator('input[name="pass"]').input_value() == ""


def test_instagram_has_separate_default_storage():
    assert default_profile_dir("instagram") != default_profile_dir("linkedin")
    assert default_profile_dir("instagram").parts[-2:] == ("instagram", "default")
