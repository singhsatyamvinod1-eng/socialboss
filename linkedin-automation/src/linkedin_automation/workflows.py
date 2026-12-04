"""Application workflows compose page actions and share one browser session."""

import json
import logging

from playwright.sync_api import Page, TimeoutError as PlaywrightTimeoutError

from linkedin_automation.config import Settings
from linkedin_automation.errors import WorkflowError
from linkedin_automation.pages.facebook import FacebookLoginPage
from linkedin_automation.pages.facebook_composer import FacebookComposer
from linkedin_automation.pages.company import CompanyPage
from linkedin_automation.pages.feed import FeedPage
from linkedin_automation.pages.instagram import InstagramCredentials, InstagramLoginPage
from linkedin_automation.pages.instagram_composer import InstagramComposer
from linkedin_automation.pages.meta_story_composer import MetaStoryComposer
from linkedin_automation.pages.x import XLoginPage
from linkedin_automation.pages.x_composer import XComposer
from linkedin_automation.pages.x_publication import profile_handle
from linkedin_automation.post import ImagePost, PublicationRecord
from linkedin_automation.session import SessionStore

logger = logging.getLogger(__name__)


def run_workflow(
    command: str,
    page: Page,
    settings: Settings,
    *,
    post: ImagePost | None = None,
    publish: bool = False,
    credentials: InstagramCredentials | None = None,
    facebook_page_url: str | None = None,
    linkedin_company_url: str | None = None,
    x_expected_handle: str | None = None,
) -> None:
    if command not in {"login", "start-post"}:
        raise ValueError(f"Unknown workflow: {command}")
    if publish and (command != "start-post" or post is None):
        raise ValueError("Publishing requires a prepared post.")
    if settings.platform == "facebook":
        if command == "start-post" and post is None:
            raise ValueError("Facebook requires a prepared post.")
        if post:
            (MetaStoryComposer if post.placement == "story" else FacebookComposer).validate(post)
        record = PublicationRecord(settings.profile_dir, post) if post and publish else None
        if record:
            record.ensure_new()
        login = FacebookLoginPage(page, settings)
        login.open()
        login.wait_until_ready()
        SessionStore(settings.profile_dir).save(page.context)
        if facebook_page_url and (not post or post.placement != "story"):
            login.open_managed_page(facebook_page_url)
            SessionStore(settings.profile_dir).save(page.context)
        logger.info("Facebook accepted the session. Future runs will reuse the saved login.")
        if command == "start-post":
            if post.placement == "story":
                composer = MetaStoryComposer(page)
                composer.prepare(post)
                if record:
                    record.begin()
                    url = composer.publish()
                    record.complete(url)
                    logger.info("Meta confirmed Story publication to %s.", post.platform)
                return
            preferences = settings.profile_dir / "preferences.json"
            audience = (
                json.loads(preferences.read_text()).get("audience")
                if preferences.exists()
                else None
            )
            composer = FacebookComposer(page, audience=audience, target_page_url=facebook_page_url)
            composer.prepare(post)
            if record:
                record.begin()
                url = composer.publish()
                record.complete(url)
                logger.info("Facebook confirmed publication: %s", url)
        return
    if settings.platform == "x":
        if command == "start-post" and post is None:
            raise ValueError("X requires a prepared post.")
        if post:
            XComposer.validate(post)
        record = PublicationRecord(settings.profile_dir, post) if post and publish else None
        if record:
            record.ensure_new()
        login = XLoginPage(page, settings)
        login.open()
        login.wait_until_ready()
        if x_expected_handle:
            try:
                actual_handle = profile_handle(page)
            except PlaywrightTimeoutError:
                actual_handle = None
            if not actual_handle or actual_handle.lower() != x_expected_handle.lower():
                raise WorkflowError(
                    f"X is not signed in as @{x_expected_handle}. Switch accounts before using Socialboss."
                )
        SessionStore(settings.profile_dir).save(page.context)
        logger.info("X accepted the session. Future runs will reuse the saved login.")
        if command == "start-post":
            composer = XComposer(page)
            composer.prepare(post)
            if record:
                record.begin()
                url = composer.publish()
                record.complete(url)
                logger.info("X confirmed publication: %s", url)
        return
    if settings.platform == "instagram":
        if command == "start-post" and post is None:
            raise ValueError("Instagram requires a prepared post.")
        if post:
            InstagramComposer.validate(post)
        record = PublicationRecord(settings.profile_dir, post) if post and publish else None
        if record:
            record.ensure_new()
        login = InstagramLoginPage(page, settings)
        login.open()
        login.wait_until_ready(credentials)
        SessionStore(settings.profile_dir).save(page.context)
        if command == "login":
            logger.info("Instagram accepted the session. Future runs will reuse the saved login.")
            return
        composer = InstagramComposer(page)
        composer.prepare(post)
        logger.info("Instagram post and %d attachment(s) are ready.", len(post.attachments))
        if record:
            record.begin()
            url = composer.publish()
            record.complete(url)
            logger.info("Instagram confirmed publication%s", f": {url}" if url else ".")
        return
    record = PublicationRecord(settings.profile_dir, post) if post and publish else None
    if record:
        record.ensure_new()

    company = None
    feed = None
    if linkedin_company_url:
        company = CompanyPage(page, settings)
        company.open(linkedin_company_url)
        company.wait_until_ready()
    else:
        feed = FeedPage(page, settings)
        feed.open()
        feed.wait_until_ready()
    SessionStore(settings.profile_dir).save(page.context)

    if command == "login":
        logger.info("LinkedIn accepted the session. Future runs will reuse the saved login.")
        return

    composer = company.open_post_composer() if company else feed.open_post_composer()
    if post:
        composer.ensure_empty()
        if post.video:
            composer.attach_video(post.video)
        elif post.images:
            composer.attach_images(post.images)
        # LinkedIn replaces the editor after its media step, clearing text entered earlier.
        composer.fill_caption(post.caption)
        composer.verify_caption(post.caption)
        logger.info("Caption and %d attachment(s) are ready in the composer.", len(post.attachments))
        if record:
            record.begin()
            url = composer.publish()
            record.complete(url)
            logger.info("Published successfully: %s", url)
            logger.info("Publication record: %s", record.path)
    SessionStore(settings.profile_dir).save(page.context)
    if not post:
        logger.info("Start a post clicked; the empty composer is open.")
