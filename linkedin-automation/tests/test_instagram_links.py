from datetime import UTC, datetime

import pytest

from linkedin_automation.errors import WorkflowError
from linkedin_automation.pages.instagram_links import (
    own_profile_url,
    post_url,
    require_own_profile,
    resolve_post_url,
)


@pytest.mark.parametrize(
    "value,expected",
    [
        ("/satyam.singh911/p/Dd0_9sLjVpc/", "https://www.instagram.com/p/Dd0_9sLjVpc/"),
        ("/p/abc123/?utm_source=test", "https://www.instagram.com/p/abc123/"),
        ("https://instagram.com.evil.example/p/abc/", None),
        ("https://www.instagram.com/accounts/login/", None),
    ],
)
def test_post_url_validation(value, expected):
    assert post_url(value) == expected


def test_profile_lookup_uses_visible_navigation(page):
    page.route(
        "https://www.instagram.com/",
        lambda route: route.fulfill(
            content_type="text/html",
            body="""<a href='/my_account/'>
        <img alt="my_account's profile picture" width='30' height='30'></a>""",
        ),
    )
    page.goto("https://www.instagram.com/")
    assert own_profile_url(page) == "https://www.instagram.com/my_account/"


def test_feed_reply_requires_the_connected_instagram_account(page):
    page.route(
        "https://www.instagram.com/",
        lambda route: route.fulfill(
            content_type="text/html",
            body="""<a href='/idsspl_official/'>
        <img alt="idsspl_official's profile picture" width='30' height='30'></a>""",
        ),
    )
    page.goto("https://www.instagram.com/")
    require_own_profile(page, "@idsspl_official")
    with pytest.raises(WorkflowError, match="not verified as @old_account"):
        require_own_profile(page, "old_account")
    page.set_content("<main>No account navigation</main>")
    with pytest.raises(WorkflowError, match="not verified as @idsspl_official"):
        require_own_profile(page, "idsspl_official")


@pytest.mark.parametrize(
    "pinned_age,pinned_caption,expected",
    [
        (-86400, "Hello Instagram", "https://www.instagram.com/p/newpost/"),
        (1, "Hello Instagram", None),
        (1, "Different caption", "https://www.instagram.com/p/newpost/"),
        (86400, "Hello Instagram", "https://www.instagram.com/p/newpost/"),
    ],
)
def test_profile_lookup_rejects_old_pinned_posts_and_ambiguous_matches(
    page, pinned_age, pinned_caption, expected
):
    started = datetime.now(UTC).timestamp()

    def respond(route):
        url = route.request.url
        if url.endswith("/my_account/"):
            html = (
                "<main><a href='/my_account/p/oldpost/'>Pinned</a>"
                "<a href='/p/newpost/'>New</a></main>"
            )
        else:
            pinned = "oldpost" in url
            date = datetime.fromtimestamp(started + (pinned_age if pinned else 1), UTC).isoformat()
            path = "/my_account/p/oldpost/" if pinned else "/my_account/p/newpost/"
            caption = pinned_caption if pinned else "Hello Instagram"
            html = (
                f'<main><span dir="auto"><a href="/my_account/">my_account</a>'
                f'<span>{caption}</span><time datetime="{date}">Today</time></span>'
                f'<a href="{path}"><time datetime="{date}">Today</time></a>'
                '<p>Hello Instagram</p></main>'
            )
        route.fulfill(body=html, content_type="text/html")

    page.context.route("https://www.instagram.com/**", respond)
    assert (
        resolve_post_url(
            page,
            "https://www.instagram.com/my_account/",
            "Hello Instagram",
            started,
            timeout_ms=5000,
            published_before=started + 30,
        )
        == expected
    )
