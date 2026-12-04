"""Command-line entry point. Passwords are never saved or passed as arguments."""

import argparse
import getpass
import logging
from pathlib import Path

from playwright.sync_api import Error as PlaywrightError

from linkedin_automation.browser import browser_page, keep_open
from linkedin_automation.config import Settings, default_profile_dir
from linkedin_automation.errors import WorkflowError
from linkedin_automation.pages.instagram import InstagramCredentials
from linkedin_automation.post import ImagePost
from linkedin_automation.session import SessionStore
from linkedin_automation.workflows import run_workflow

logger = logging.getLogger(__name__)


def positive_seconds(value: str) -> int:
    try:
        seconds = int(value)
    except ValueError as exc:
        raise argparse.ArgumentTypeError("Enter a positive whole number of seconds.") from exc
    if seconds <= 0:
        raise argparse.ArgumentTypeError("Timeout must be greater than zero.")
    return seconds


def build_parser() -> argparse.ArgumentParser:
    parser = argparse.ArgumentParser(
        description="Open a social account using a reusable Playwright browser session."
    )
    parser.add_argument("command", choices=("login", "start-post"))
    parser.add_argument(
        "--platform", choices=("linkedin", "instagram", "x", "facebook"), default="linkedin"
    )
    parser.add_argument(
        "--prompt-credentials",
        action="store_true",
        help="Prompt privately for Instagram credentials for this run only.",
    )
    parser.add_argument(
        "--post-file",
        type=Path,
        help="JSON file containing caption_file and optional images paths.",
    )
    parser.add_argument("--publish", action="store_true", help="Publish the prepared post.")
    parser.add_argument("--facebook-page-url", help="Exact managed Facebook Page to use.")
    parser.add_argument("--linkedin-company-url", help="Exact LinkedIn Company Page to use.")
    parser.add_argument("--x-expected-handle", help="Exact X account handle Socialboss may use.")
    parser.add_argument("--fresh-login", action="store_true", help="Sign in without the saved account; replace it only after verification.")
    parser.add_argument(
        "--profile-dir",
        type=Path,
        default=None,
        help="Saved session directory (default: a fixed directory in your user app data).",
    )
    parser.add_argument(
        "--browser",
        choices=("chromium", "chrome", "msedge"),
        default="chromium",
        help="Bundled Chromium, or an already installed Chrome/Edge browser.",
    )
    parser.add_argument("--headless", action="store_true", help="Requires a saved login session.")
    parser.add_argument(
        "--login-timeout",
        type=positive_seconds,
        default=600,
        metavar="SECONDS",
        help="Time allowed for manual sign-in after the initial page wait (default: 600).",
    )
    parser.add_argument(
        "--timeout",
        type=positive_seconds,
        default=15,
        metavar="SECONDS",
        help="Timeout for individual page actions (default: 15).",
    )
    parser.add_argument(
        "--close-on-success",
        action="store_true",
        help="Close after verification; otherwise leave the browser open for inspection.",
    )
    parser.add_argument("--verbose", action="store_true", help="Show detailed failure information.")
    parser.add_argument(
        "--no-keep-open-on-error",
        action="store_true",
        help="Exit on failure instead of leaving a headed browser open for inspection.",
    )
    return parser


def main(argv: list[str] | None = None) -> int:
    parser = build_parser()
    args = parser.parse_args(argv)
    if args.publish and not args.post_file:
        parser.error("--publish requires --post-file")
    if args.platform == "facebook" and args.command == "start-post" and not args.post_file:
        parser.error("Facebook requires --post-file")
    if args.platform == "x" and args.command == "start-post" and not args.post_file:
        parser.error("X requires --post-file")
    if args.command == "login" and (args.post_file or args.publish):
        parser.error("Prepared posts require the start-post command")
    if args.platform == "instagram" and args.command == "start-post" and not args.post_file:
        parser.error("Instagram start-post requires --post-file with at least one photo")
    if args.prompt_credentials and (args.platform != "instagram" or args.command != "login"):
        parser.error("--prompt-credentials is available for Instagram login only")
    if args.facebook_page_url and args.platform != "facebook":
        parser.error("--facebook-page-url is available for Facebook only")
    if args.linkedin_company_url and args.platform != "linkedin":
        parser.error("--linkedin-company-url is available for LinkedIn only")
    if args.x_expected_handle and args.platform != "x":
        parser.error("--x-expected-handle is available for X only")
    if args.fresh_login and args.command != "login":
        parser.error("--fresh-login is available for login only")
    logging.basicConfig(
        level=logging.DEBUG if args.verbose else logging.INFO,
        format="%(asctime)s %(levelname)s %(message)s",
        datefmt="%H:%M:%S",
    )
    settings = Settings(
        profile_dir=(args.profile_dir or default_profile_dir(args.platform)).expanduser().resolve(),
        headless=args.headless,
        channel=None if args.browser == "chromium" else args.browser,
        action_timeout_ms=args.timeout * 1000,
        login_timeout_ms=args.login_timeout * 1000,
        platform=args.platform,
        fresh_login=args.fresh_login,
    )
    try:
        credentials = None
        if args.prompt_credentials:
            credentials = InstagramCredentials(
                getpass.getpass("Instagram username or email (hidden): "),
                getpass.getpass("Instagram password (hidden): "),
            )
        post = ImagePost.from_file(args.post_file) if args.post_file else None
        logger.info("Session directory: %s", settings.profile_dir)
        with browser_page(settings) as page:
            try:
                if post:
                    run_workflow(args.command, page, settings, post=post, publish=args.publish,
                                 facebook_page_url=args.facebook_page_url,
                                 linkedin_company_url=args.linkedin_company_url,
                                 x_expected_handle=args.x_expected_handle)
                elif credentials is not None:
                    run_workflow(args.command, page, settings, credentials=credentials,
                                 facebook_page_url=args.facebook_page_url,
                                 linkedin_company_url=args.linkedin_company_url,
                                 x_expected_handle=args.x_expected_handle)
                    credentials = None
                else:
                    run_workflow(args.command, page, settings,
                                 facebook_page_url=args.facebook_page_url,
                                 linkedin_company_url=args.linkedin_company_url,
                                 x_expected_handle=args.x_expected_handle)
            except (WorkflowError, PlaywrightError, AssertionError):
                # Preserve a completed manual login before waiting for the user
                # to close an error window, even if a later selector failed.
                if settings.platform == "linkedin" and not settings.fresh_login and not page.is_closed():
                    try:
                        SessionStore(settings.profile_dir).save(page.context)
                    except (PlaywrightError, OSError):
                        logger.warning("Could not checkpoint the browser session after the error.")
                if not settings.headless and not args.no_keep_open_on_error:
                    logger.error("Workflow failed; the browser is open for inspection.")
                    logger.info("Close the browser tab or press Ctrl+C to exit.")
                    # Log the cause before waiting so the user can act immediately.
                    logger.error("Failure details:", exc_info=True)
                    keep_open(page)
                raise
            if not args.close_on_success and not settings.headless:
                logger.info("Close the browser tab or press Ctrl+C to exit.")
                keep_open(page)
    except (WorkflowError, PlaywrightError, AssertionError, OSError) as exc:
        logger.error("%s", exc, exc_info=args.verbose)
        return 1
    except KeyboardInterrupt:
        logger.info("Stopped. The browser session will be reused next time.")
        return 130
    return 0
