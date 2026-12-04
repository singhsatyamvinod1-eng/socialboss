"""LinkedIn feed navigation and the Start a post action."""

import logging
from urllib.parse import urlparse

from playwright.sync_api import Page
from playwright.sync_api import TimeoutError as PlaywrightTimeoutError

from linkedin_automation.config import FEED_URL, Settings
from linkedin_automation.errors import WorkflowError
from linkedin_automation.pages.composer import PostComposer

logger = logging.getLogger(__name__)


class FeedPage:
    def __init__(self, page: Page, settings: Settings) -> None:
        self.page = page
        self.settings = settings
        # The supplied div has an aria-label but no button role. Also support
        # LinkedIn's button variant, without relying on generated CSS classes.
        self.start_post = (
            page.locator('[aria-label="Start a post"]')
            .or_(page.get_by_role("button", name="Start a post", exact=True))
            .filter(visible=True)
            # LinkedIn can put the aria-labelled div inside a button wrapper.
            # Both describe the same action; select one visible entry point.
            .first
        )

    def open(self) -> None:
        logger.info("Opening %s", FEED_URL)
        self.page.goto(FEED_URL, wait_until="domcontentloaded")

    def wait_until_ready(self) -> None:
        try:
            self.start_post.wait_for(state="visible", timeout=self.settings.action_timeout_ms)
            return
        except PlaywrightTimeoutError:
            if self.settings.headless:
                raise WorkflowError(
                    "Start a post is unavailable. Run without --headless to sign in "
                    "or inspect the LinkedIn page."
                ) from None

        logger.info(
            "Waiting for LinkedIn. If prompted, sign in in the browser and complete "
            "any verification there. Waiting up to %s seconds for Start a post.",
            self.settings.login_timeout_ms // 1000,
        )
        try:
            self.start_post.wait_for(state="visible", timeout=self.settings.login_timeout_ms)
        except PlaywrightTimeoutError as exc:
            raise WorkflowError(
                "Start a post did not become available before the login timeout. "
                "Finish signing in and open the English LinkedIn feed, then rerun. "
                "If already signed in, inspect the page for a blocking dialog or "
                "changed selector."
            ) from exc

    def open_post_composer(self) -> PostComposer:
        composer = PostComposer(self.page)
        if composer.editor.is_visible():
            return composer
        self.start_post.click(timeout=self.settings.action_timeout_ms)
        try:
            composer.wait_until_open(min(6000, self.settings.action_timeout_ms))
        except WorkflowError:
            # The share box may be visible before its click handler is ready.
            # Never click through an open dialog, an existing editor, or a redirect.
            url = urlparse(self.page.url)
            if (not composer.editor.is_visible() and url.scheme == 'https'
                    and url.hostname in {'www.linkedin.com', 'linkedin.com'} and url.path.rstrip('/') == '/feed'
                    and not self.page.get_by_role('dialog').filter(visible=True).count()
                    and self.start_post.is_visible()):
                self.start_post.click(timeout=self.settings.action_timeout_ms)
            composer.wait_until_open(self.settings.action_timeout_ms)
        return composer
