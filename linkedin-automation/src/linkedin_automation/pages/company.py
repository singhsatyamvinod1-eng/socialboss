"""Verify the intended LinkedIn Company Page before opening its composer."""

import re
import time
from urllib.parse import quote, urlparse

from playwright.sync_api import Error as PlaywrightError, Page

from linkedin_automation.config import Settings
from linkedin_automation.errors import WorkflowError
from linkedin_automation.pages.composer import PostComposer


COMPANY_ID = "112565186"
COMPANY_NAME = "IDSSPL Technologies Pvt. Ltd"
COMPANY_SLUG = "idsspl-technology-pvt-ltd"
ADMIN_URL = f"https://www.linkedin.com/company/{COMPANY_ID}/admin/dashboard/"
COMPANY_HEADING = re.compile(r"^IDSSPL Technologies Pvt\. Ltd\.?$", re.I)


class CompanyPage:
    def __init__(self, page: Page, settings: Settings) -> None:
        self.page = page
        self.settings = settings

    def open(self, target: str) -> None:
        url = urlparse(target)
        if (url.scheme != "https" or url.hostname != "www.linkedin.com"
                or url.path.rstrip("/") not in {
                    f"/company/{COMPANY_SLUG}",
                    f"/company/{COMPANY_ID}/admin/dashboard",
                }
                or url.query or url.fragment or url.username or url.password):
            raise WorkflowError("The configured LinkedIn Company Page URL is invalid.")
        destination = ("https://www.linkedin.com/login/?session_redirect="
                       + quote(ADMIN_URL, safe="")) if self.settings.fresh_login else ADMIN_URL
        self.page.goto(destination, wait_until="domcontentloaded")

    def _create_control(self):
        return (self.page.get_by_role("link", name="Create", exact=True)
                .or_(self.page.get_by_role("button", name="Create", exact=True))
                .filter(visible=True))

    def wait_until_ready(self) -> None:
        timeout_ms = (self.settings.navigation_timeout_ms if self.settings.headless
                      else self.settings.login_timeout_ms)
        deadline = time.monotonic() + timeout_ms / 1000
        while time.monotonic() < deadline:
            if self.page.is_closed():
                raise WorkflowError(
                    "The LinkedIn sign-in window closed before Socialboss verified IDSSPL Page access. "
                    "Choose Connect account and finish sign-in in the separate Chrome window."
                )
            if any(urlparse(open_page.url).hostname == "accounts.google.com"
                   and urlparse(open_page.url).path.startswith("/v3/signin/rejected")
                   for open_page in self.page.context.pages if not open_page.is_closed()):
                raise WorkflowError(
                    "Google blocked sign-in in Socialboss's Chrome window. "
                    "Use LinkedIn's Email or phone and Password fields instead. "
                    "If needed, use Forgot password? on LinkedIn's sign-in page."
                )
            url = urlparse(self.page.url)
            if (url.hostname == "www.linkedin.com"
                    and url.path.rstrip("/") == "/company/no-access"):
                raise WorkflowError(
                    "This LinkedIn account cannot manage the IDSSPL Company Page. "
                    "In Socialboss Accounts, choose Switch account and sign in as Satyam Singh "
                    "in the separate Chrome window."
                )
            if (url.scheme == "https" and url.hostname == "www.linkedin.com"
                    and re.fullmatch(rf"/company/{COMPANY_ID}/admin(?:/.*)?", url.path)
                    and self.page.get_by_role("heading", name=COMPANY_HEADING).filter(visible=True).count()
                    and (self.page.get_by_role("link", name="Page posts", exact=True)
                         .or_(self.page.locator(f'a[href^="/company/{COMPANY_ID}/admin/page-posts/"]'))
                         .filter(visible=True).count())
                    and self._create_control().count() == 1):
                return
            try:
                self.page.wait_for_timeout(500)
            except PlaywrightError:
                if self.page.is_closed():
                    raise WorkflowError(
                        "The LinkedIn sign-in window closed before Socialboss verified IDSSPL Page access. "
                        "Choose Connect account and finish sign-in in the separate Chrome window."
                    ) from None
                raise
        current = urlparse(self.page.url)
        if (current.hostname == "www.linkedin.com"
                and re.fullmatch(rf"/company/{COMPANY_ID}/admin(?:/.*)?", current.path)):
            raise WorkflowError(
                "LinkedIn opened the IDSSPL admin page but Socialboss could not verify its "
                "publishing controls. Check the Page posts and Create controls. No LinkedIn post was submitted."
            )
        raise WorkflowError(
            "The saved LinkedIn login cannot manage the IDSSPL Company Page. "
            "In Socialboss Accounts, reconnect LinkedIn and sign in with a Page admin account "
            "in the browser that opens. No LinkedIn post was submitted."
        )

    def open_post_composer(self) -> PostComposer:
        self.wait_until_ready()
        self._create_control().click(
            timeout=self.settings.action_timeout_ms
        )
        current_post_action = self.page.get_by_role("dialog", name="Create").get_by_role(
            "link", name=re.compile(r"^Start a post\b")
        )
        post_action = (
            current_post_action
            .or_(
                self.page.get_by_role("menuitem", name="Post", exact=True)
                .or_(self.page.get_by_role("link", name="Post", exact=True))
                .or_(self.page.get_by_role("button", name="Post", exact=True))
            )
            .filter(visible=True)
            .first
        )
        post_action.click(timeout=self.settings.action_timeout_ms)
        composer = PostComposer(self.page)
        composer.wait_until_open(self.settings.action_timeout_ms)
        # A personal-feed composer can also appear if LinkedIn changes the menu.
        # Require the company identity in the dialog before any caption is entered.
        if COMPANY_NAME not in composer.dialog.inner_text():
            raise WorkflowError(
                "The LinkedIn composer did not show the IDSSPL Company Page as author. "
                "No LinkedIn post was submitted."
            )
        return composer
