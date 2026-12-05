"""Browser lifecycle with explicitly restored and saved authentication state."""

import logging
import shutil
import sys
from collections.abc import Iterator
from contextlib import contextmanager

from playwright.sync_api import Error as PlaywrightError
from playwright.sync_api import Page, sync_playwright

from linkedin_automation.config import Settings
from linkedin_automation.session import SessionStore

logger = logging.getLogger(__name__)


@contextmanager
def browser_page(settings: Settings, *, save_session: bool = True) -> Iterator[Page]:
    """Restore cookies before navigation; preserve server-issued expiry dates."""
    store = SessionStore(settings.profile_dir)
    state = None if settings.fresh_login else store.load()
    with sync_playwright() as playwright:
        # Headless Linux hosts may have Playwright's Chromium but no branded Chrome.
        # Both browsers accept the same portable storage_state cookies.
        channel = settings.channel
        if sys.platform.startswith("linux") and channel == "chrome" and not shutil.which("google-chrome"):
            channel = None
        browser = playwright.chromium.launch(
            channel=channel,
            headless=settings.headless,
        )
        try:
            # X's login dialog locks page scrolling. A fixed viewport can put
            # its controls below the visible window, so use the actual window
            # size for interactive X login and allow normal resize behavior.
            viewport_options = (
                {"no_viewport": True}
                if settings.platform in {"x", "facebook"} and not settings.headless
                else {"viewport": {"width": 1440, "height": 1000}}
            )
            context = browser.new_context(storage_state=state, **viewport_options)
            context.set_default_timeout(settings.action_timeout_ms)
            context.set_default_navigation_timeout(settings.navigation_timeout_ms)
            page = context.new_page()
            try:
                yield page
            finally:
                # Workflows checkpoint immediately after verified login. If the
                # browser is still running, also save refreshed cookies on exit.
                # Instagram checkpoints only after verification; a challenge or
                # unsuccessful login must not overwrite a previously saved session.
                if (save_session and settings.platform == "linkedin" and not settings.fresh_login
                        and browser.is_connected() and not page.is_closed()):
                    try:
                        store.save(context)
                    except (PlaywrightError, OSError):
                        logger.warning(
                            "Could not refresh session; the previous checkpoint remains."
                        )
                context.close()
        finally:
            browser.close()


def keep_open(page: Page) -> None:
    """Keep processing browser events until the user closes the active tab."""
    if page.is_closed():
        return
    try:
        page.wait_for_event("close", timeout=0)
    except PlaywrightError:
        if not page.is_closed():
            raise
