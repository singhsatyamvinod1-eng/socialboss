"""Check the two configured IDSSPL editors without saving sessions or composing posts."""

import argparse
import os
from pathlib import Path

from playwright.sync_api import Error as BrowserError

from linkedin_automation.browser import browser_page
from linkedin_automation.config import Settings
from linkedin_automation.errors import WorkflowError
from linkedin_automation.pages.company import ADMIN_URL, CompanyPage
from linkedin_automation.pages.facebook import FacebookLoginPage
from linkedin_automation.pages.facebook_composer import FacebookComposer


def check(platform):
    state = Path(os.environ.get("XDG_STATE_HOME") or Path.home() / ".local/state")
    private = os.environ.get("SOCIALBOSS_PRIVATE_DIR")
    profile = (Path(private) / "sessions" / platform / "default" if private else
               state / "LinkedInAutomation/sessions/default" if platform == "linkedin" else
               state / "Socialboss/sessions/facebook/default")
    settings = Settings(profile, platform=platform, headless=True)
    with browser_page(settings, save_session=False) as page:
        if platform == "linkedin":
            company = CompanyPage(page, settings)
            company.open(ADMIN_URL)
            company.open_post_composer().ensure_empty()
        else:
            login = FacebookLoginPage(page, settings)
            login.open()
            login.wait_until_ready()
            login.open_managed_page("https://www.facebook.com/IDSSPLTechnology/")
            FacebookComposer(page).open_empty_editor()


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--platform", choices=("linkedin", "facebook"))
    selected = parser.parse_args().platform
    failed = False
    for platform in ([selected] if selected else ["linkedin", "facebook"]):
        try:
            check(platform)
        except WorkflowError as error:
            print(platform, "BLOCKED", str(error).splitlines()[0], flush=True)
            failed = True
        except (BrowserError, OSError, AssertionError, ValueError) as error:
            print(platform, "CHECK_FAILED", type(error).__name__, flush=True)
            failed = True
        else:
            print(platform, "EDITOR_READY", flush=True)
    raise SystemExit(int(failed))
