"""Instagram sign-in adapter. Save only a verified session, never a password."""

import logging
import re
import time
from dataclasses import dataclass
from urllib.parse import urlparse

from playwright.sync_api import Error as PlaywrightError
from playwright.sync_api import Page

from linkedin_automation.config import Settings
from linkedin_automation.errors import WorkflowError

INSTAGRAM_URL = "https://www.instagram.com/"
logger = logging.getLogger(__name__)


@dataclass(repr=False, slots=True)
class InstagramCredentials:
    username: str
    password: str


class InstagramLoginPage:
    def __init__(self, page: Page, settings: Settings) -> None:
        self.page = page
        self.settings = settings
        self.username = (
            page.locator('input[name="email"], input[name="username"]').filter(visible=True).first
        )
        self.password = (
            page.locator('input[name="pass"], input[name="password"]').filter(visible=True).first
        )
        self.navigation = page.locator(
            'a[href^="/direct/"], a[href^="/explore/"], a[href^="/reels/"]'
        ).filter(visible=True)

    def open(self) -> None:
        logger.info("Opening Instagram.")
        self.page.goto(INSTAGRAM_URL, wait_until="domcontentloaded")

    def is_instagram(self) -> bool:
        url = urlparse(self.page.url)
        host = url.hostname or ""
        return url.scheme == "https" and (
            host == "instagram.com" or host.endswith(".instagram.com")
        )

    def needs_verification(self) -> bool:
        return any(
            part in urlparse(self.page.url).path
            for part in (
                "/challenge",
                "/checkpoint",
                "/two_factor",
                "/suspended",
                "/confirm_email",
            )
        )

    def authenticated(self) -> bool:
        if not self.is_instagram() or self.needs_verification() or self.password.is_visible():
            return False
        cookies = self.page.context.cookies(INSTAGRAM_URL)
        valid_cookie = any(
            cookie["name"] == "sessionid"
            and cookie["value"]
            and (cookie["expires"] == -1 or cookie["expires"] > time.time())
            for cookie in cookies
        )
        return valid_cookie and self.navigation.count() > 0

    def submit(self, credentials: InstagramCredentials) -> None:
        if not self.is_instagram() or self.needs_verification():
            raise WorkflowError("Complete the Instagram verification in the browser.")
        stage = "username field"
        try:
            self.username.fill(credentials.username, timeout=self.settings.action_timeout_ms)
            stage = "password field"
            self.password.fill(credentials.password, timeout=self.settings.action_timeout_ms)
            stage = "Log in button"
            self.page.get_by_role("button", name=re.compile(r"^log in$", re.I)).click(
                timeout=self.settings.action_timeout_ms
            )
        except PlaywrightError:
            # Playwright action logs may contain fill arguments; never log them.
            raise WorkflowError(
                f"Could not use the Instagram {stage}. Sign in in the browser."
            ) from None
        finally:
            credentials.username = ""
            credentials.password = ""

    def wait_until_ready(self, credentials: InstagramCredentials | None = None) -> None:
        timeout = (
            self.settings.action_timeout_ms
            if self.settings.headless
            else self.settings.login_timeout_ms
        )
        deadline = time.monotonic() + timeout / 1000
        submitted = False
        verification_reported = False
        logger.info("Waiting for Instagram sign-in. Complete any verification in the browser.")
        while time.monotonic() < deadline:
            if self.page.is_closed():
                raise WorkflowError("The Instagram login window was closed before verification.")
            if self.authenticated():
                return
            if self.needs_verification() and not verification_reported:
                logger.warning("Instagram needs verification. Complete it in the open browser.")
                verification_reported = True
            # These optional prompts do not change credentials or account permissions.
            if self.is_instagram() and not self.needs_verification():
                for label in (
                    "Decline optional cookies",
                    "Only allow essential cookies",
                    "Not now",
                ):
                    button = self.page.get_by_role(
                        "button", name=re.compile(f"^{re.escape(label)}$", re.I)
                    )
                    if button.count() == 1 and button.is_visible():
                        button.click(timeout=self.settings.action_timeout_ms)
                if credentials is not None and not submitted and self.password.is_visible():
                    self.submit(credentials)
                    credentials = None
                    submitted = True
                if (
                    submitted
                    and self.page.get_by_text(
                        re.compile(
                            r"incorrect password|password was incorrect|sorry, your password|"
                            r"couldn't find (?:an|your) account|invalid username|"
                            r"try again later|there was a problem logging you",
                            re.I,
                        )
                    )
                    .filter(visible=True)
                    .count()
                ):
                    raise WorkflowError(
                        "Instagram did not accept the login. Check it in the browser."
                    )
            self.page.wait_for_timeout(500)
        raise WorkflowError(
            "Instagram login was not verified. Reconnect without --headless and complete "
            "any verification in the browser. No new Instagram session was saved."
        )
