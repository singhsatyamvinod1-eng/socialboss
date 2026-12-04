"""Verify saved authentication through independent browser launches."""

import time
from dataclasses import replace

import pytest

from linkedin_automation import cli
from linkedin_automation.browser import browser_page
from linkedin_automation.config import FEED_URL, Settings, default_profile_dir
from linkedin_automation.errors import WorkflowError
from linkedin_automation.session import SessionStore
from linkedin_automation.protected_storage import write_json
from linkedin_automation.workflows import run_workflow

FEED = '<div aria-label="Start a post">Start a post</div>'
LOGIN = '<input aria-label="Email"><input aria-label="Password" type="password">'


def serve_feed(page, *, reject_session=False):
    def respond(route):
        accepted = "test_auth=valid" in route.request.headers.get("cookie", "")
        route.fulfill(
            content_type="text/html", body=FEED if accepted and not reject_session else LOGIN
        )

    page.route(FEED_URL, respond)


def sign_in_locally(settings):
    with browser_page(settings) as page:
        serve_feed(page)
        page.context.add_cookies(
            [
                {
                    "name": "test_auth",
                    "value": "valid",
                    "url": FEED_URL,
                    "expires": time.time() + 3600,
                    "httpOnly": True,
                    "secure": True,
                },
                {"name": "session_cookie", "value": "retained", "url": FEED_URL},
            ]
        )
        run_workflow("login", page, settings)
        page.evaluate("localStorage.setItem('test_login_state', 'retained')")
    return SessionStore(settings.profile_dir)


def test_login_state_survives_a_complete_browser_restart(tmp_path):
    settings = Settings(tmp_path, headless=True, action_timeout_ms=500)
    store = sign_in_locally(settings)
    assert store.path.is_file()

    # New browser process and context: no manual login and no added cookies.
    with browser_page(settings) as page:
        serve_feed(page)
        run_workflow("login", page, settings)
        assert page.evaluate("localStorage.getItem('test_login_state')") == "retained"
        cookies = {cookie["name"]: cookie for cookie in page.context.cookies()}
        assert cookies["session_cookie"]["value"] == "retained"
        assert cookies["test_auth"]["httpOnly"] is True
        assert cookies["test_auth"]["secure"] is True


def test_fresh_login_keeps_previous_session_until_verified(tmp_path):
    settings = Settings(tmp_path, headless=True, action_timeout_ms=500)
    store = sign_in_locally(settings)
    previous = store.path.read_bytes()
    with browser_page(replace(settings, fresh_login=True)) as page:
        assert not page.context.cookies()
        page.context.add_cookies([{"name": "other_login", "value": "new", "url": FEED_URL}])
    assert store.path.read_bytes() == previous


def test_expired_cookie_requires_login_and_is_not_extended(tmp_path):
    settings = Settings(tmp_path, headless=True, action_timeout_ms=150)
    store = sign_in_locally(settings)
    state = store.load()
    for cookie in state["cookies"]:
        if cookie["name"] == "test_auth":
            cookie["expires"] = time.time() - 60
    write_json(store.path, state)

    with browser_page(settings) as page:
        serve_feed(page)
        with pytest.raises(WorkflowError, match="without --headless"):
            run_workflow("login", page, settings)
        assert not any(cookie["name"] == "test_auth" for cookie in page.context.cookies())


def test_server_revocation_requires_login_even_before_cookie_expiry(tmp_path):
    settings = Settings(tmp_path, headless=True, action_timeout_ms=150)
    sign_in_locally(settings)
    with browser_page(settings) as page:
        serve_feed(page, reject_session=True)
        with pytest.raises(WorkflowError, match="without --headless"):
            run_workflow("login", page, settings)


def test_corrupted_state_is_reported_and_preserved(tmp_path):
    store = SessionStore(tmp_path)
    store.path.write_text('{"cookies":', encoding="utf-8")
    with pytest.raises(WorkflowError, match="file was preserved"):
        store.load()
    assert store.path.read_text(encoding="utf-8") == '{"cookies":'


def test_default_session_location_does_not_depend_on_working_directory(tmp_path, monkeypatch):
    original = default_profile_dir()
    monkeypatch.chdir(tmp_path)
    assert default_profile_dir() == original
    assert original.is_absolute()


def test_page_failure_does_not_discard_first_login(tmp_path):
    settings = Settings(tmp_path, headless=True)
    with pytest.raises(RuntimeError, match="later page action failed"):
        with browser_page(settings) as page:
            page.context.add_cookies(
                [
                    {
                        "name": "test_auth",
                        "value": "valid",
                        "url": FEED_URL,
                        "expires": time.time() + 3600,
                    }
                ]
            )
            raise RuntimeError("later page action failed")

    with browser_page(settings) as page:
        serve_feed(page)
        run_workflow("login", page, settings)


def test_cli_saves_login_before_user_closes_an_error_window(tmp_path, monkeypatch):
    def fail_after_login(command, page, settings, **kwargs):
        page.context.add_cookies(
            [
                {
                    "name": "test_auth",
                    "value": "valid",
                    "url": FEED_URL,
                    "expires": time.time() + 3600,
                }
            ]
        )
        raise WorkflowError("A later selector failed")

    monkeypatch.setattr(
        cli, "browser_page", lambda settings: browser_page(replace(settings, headless=True))
    )
    monkeypatch.setattr(cli, "run_workflow", fail_after_login)
    monkeypatch.setattr(cli, "keep_open", lambda page: page.close())
    assert cli.main(["login", "--profile-dir", str(tmp_path)]) == 1

    with browser_page(Settings(tmp_path, headless=True)) as page:
        serve_feed(page)
        run_workflow("login", page, Settings(tmp_path, headless=True))
