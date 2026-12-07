"""Manual X login with verified, reusable browser storage state."""

import logging
import re
import time
from urllib.parse import urlparse

from playwright.sync_api import Page

from linkedin_automation.config import Settings
from linkedin_automation.errors import WorkflowError

X_URL = "https://x.com/home"
logger = logging.getLogger(__name__)


class XLoginPage:
    def __init__(self, page: Page, settings: Settings) -> None:
        self.page = page
        self.settings = settings

    def open(self) -> None:
        # The public entry point supports the current interactive sign-in flow.
        # Read-only headless checks still require the authenticated home route.
        self.page.goto(X_URL if self.settings.headless else "https://x.com/",
                       wait_until="domcontentloaded")

    def authenticated(self) -> bool:
        url = urlparse(self.page.url)
        if url.scheme != "https" or url.hostname not in {"x.com", "www.x.com"}:
            return False
        if url.path != "/home":
            return False
        if self.page.locator('input[type="password"]').filter(visible=True).count():
            return False
        cookies = self.page.context.cookies(X_URL)
        valid_cookie = any(
            cookie["name"] == "auth_token"
            and cookie["value"]
            and (cookie["expires"] == -1 or cookie["expires"] > time.time())
            for cookie in cookies
        )
        account_control = self.page.locator(
            '[data-testid="SideNav_AccountSwitcher_Button"]'
        ).or_(self.page.get_by_role("button", name="Account menu", exact=True)).filter(visible=True)
        return bool(valid_cookie and account_control.count())

    def wait_until_ready(self) -> None:
        timeout = (
            self.settings.action_timeout_ms
            if self.settings.headless
            else self.settings.login_timeout_ms
        )
        deadline = time.monotonic() + timeout / 1000
        logger.info("Sign in to X in the browser and complete any verification.")
        while time.monotonic() < deadline:
            if self.page.is_closed():
                raise WorkflowError("The X login window was closed before verification.")
            if self.page.get_by_text(re.compile(r"temporarily limited your login", re.I)).filter(visible=True).count():
                raise WorkflowError("X temporarily limited this login. Wait until X allows another sign-in; no new X session was saved.")
            if self.page.get_by_role("heading", name="Your account is suspended", exact=True).filter(visible=True).count():
                raise WorkflowError("X reports that this account is suspended. No new X session was saved.")
            if self.authenticated():
                return
            self.page.wait_for_timeout(500)
        raise WorkflowError(
            "X login was not verified. Reconnect and complete sign-in in the browser. "
            "No new X session was saved."
        )
