"""Manual Facebook login with verified, reusable browser storage state."""

import logging
import re
import time
from urllib.parse import urlparse

from playwright.sync_api import Page

from linkedin_automation.config import Settings
from linkedin_automation.errors import WorkflowError

FACEBOOK_URL = "https://www.facebook.com/"
COMPOSER_PROMPT = re.compile(r"^(?:What['’]s on your mind|Share a thought)\b", re.I)
logger = logging.getLogger(__name__)


class FacebookLoginPage:
    def __init__(self, page: Page, settings: Settings) -> None:
        self.page = page
        self.settings = settings

    def open(self) -> None:
        self.page.goto(FACEBOOK_URL, wait_until="domcontentloaded")

    def authenticated(self) -> bool:
        return self._login_issue() is None

    def _login_issue(self) -> str | None:
        url = urlparse(self.page.url)
        if url.scheme != "https" or url.hostname not in {"facebook.com", "www.facebook.com"}:
            return "The Facebook site did not open. Check the server connection."
        if any(part in url.path for part in (
            "/checkpoint", "/recover", "/two_step_verification",
            "/confirmemail", "/disabled", "/authentication", "/consent",
        )):
            return "Facebook requires an account check. Complete it in the sign-in window."
        if "/login" in url.path or self.page.locator('input[type="password"]').filter(visible=True).count():
            return "Facebook is asking you to sign in again on the server."
        cookies = self.page.context.cookies(FACEBOOK_URL)
        valid_names = {
            cookie["name"] for cookie in cookies
            if cookie["value"]
            and (cookie["expires"] == -1 or cookie["expires"] > time.time())
        }
        if not {"c_user", "xs"}.issubset(valid_names):
            return "The Facebook session is missing or expired. Reconnect on the server."
        account_control = self.page.locator(
            '[role="banner"] [aria-label="Account, your profile"], '
            '[role="banner"] [aria-label="Your profile"], '
            '[role="banner"] [aria-label="Account"], '
            '[role="banner"] [aria-label="Your account"]'
        ).filter(visible=True)
        if not account_control.count():
            return "Facebook's account menu did not load. Check the connection and try again."
        return None

    def wait_until_ready(self) -> None:
        timeout = (
            self.settings.navigation_timeout_ms
            if self.settings.headless
            else self.settings.login_timeout_ms
        )
        deadline = time.monotonic() + timeout / 1000
        logger.info("Sign in to Facebook in the browser and complete any verification.")
        while True:
            if self.page.is_closed():
                raise WorkflowError("The Facebook login window was closed before verification.")
            issue = self._login_issue()
            if issue is None:
                return
            remaining = deadline - time.monotonic()
            if remaining <= 0:
                break
            self.page.wait_for_timeout(min(500, remaining * 1000))
        raise WorkflowError(
            f"Facebook login was not verified. {issue} "
            "No new Facebook session was saved."
        )

    def open_managed_page(self, target: str) -> None:
        url = urlparse(target)
        if (url.scheme != "https" or url.hostname != "www.facebook.com"
                or not re.fullmatch(r"/[A-Za-z0-9.]+/", url.path)
                or url.query or url.fragment or url.username or url.password):
            raise WorkflowError("The configured Facebook Page URL is invalid.")
        self.page.goto(target, wait_until="domcontentloaded")
        deadline = time.monotonic() + self.settings.navigation_timeout_ms / 1000
        switched = False
        while time.monotonic() < deadline:
            current = urlparse(self.page.url)
            if (current.hostname == url.hostname and current.path.rstrip("/") == url.path.rstrip("/")
                    and self.page.get_by_text("Manage Page", exact=True).filter(visible=True).count()
                    and self.page.get_by_role("link", name="Edit profile").filter(visible=True).count()
                    and self.page.get_by_role("button", name=COMPOSER_PROMPT).filter(visible=True).count()):
                logger.info("Verified management and composer access to the configured Facebook Page.")
                return
            if not switched and current.hostname == url.hostname and current.path.rstrip("/") == url.path.rstrip("/"):
                switch = self.page.get_by_role("button", name="Switch Now", exact=True).filter(visible=True)
                if switch.count() == 1:
                    switch.click(timeout=self.settings.action_timeout_ms)
                    switched = True
            self.page.wait_for_timeout(500)
        raise WorkflowError(
            "This Facebook login cannot manage the configured Page, or its composer did not load. "
            "No Facebook post was submitted."
        )
