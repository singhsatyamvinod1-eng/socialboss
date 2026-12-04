"""Exercise photo preparation, confirmed publishing, and uncertain outcomes locally."""

import base64
import json

import pytest

from linkedin_automation.config import Settings
from linkedin_automation.errors import WorkflowError
from linkedin_automation.pages.instagram import INSTAGRAM_URL
from linkedin_automation.pages.instagram_composer import InstagramComposer
from linkedin_automation.post import ImagePost, PublicationRecord
from linkedin_automation.workflows import run_workflow

HTML = """<!doctype html><html><body>
<a href='/direct/inbox/'>Messages</a><a href='#' onclick='openPost()'>New post</a>
<div id='modal' role='dialog' hidden></div>
<script>
window.shared=0; window.files=[]; window.original=false;
const modal=document.getElementById('modal');
function openPost() {
 modal.hidden=false;
 modal.innerHTML=`<button onclick="document.getElementById('files').click()">
 Select from computer</button>
 <input id='files' type='file' multiple hidden onchange='crop(this)'>`;
}
function crop(input) {
 window.files=[...input.files].map(file=>file.name);
 modal.innerHTML=`<h1>Crop</h1><button onclick="window.original=true">
 Original Photo outline icon</button>
 <button>Select crop</button><button onclick='edit()'>Next</button>`;
}
function edit() { modal.innerHTML=`<h1>Edit</h1><button onclick='caption()'>Next</button>`; }
function caption() {
 modal.innerHTML=`<h1>Create new post</h1>
 <div role='textbox' aria-label='Add a caption...' contenteditable='true'></div>
 <img alt='Photo for tag placement' style='width:100px;height:100px'>
 <button onclick='share()'>Share</button>`;
}
async function share() {
 window.reserved = await window.hasReceipt(); window.shared++;
 if (window.confirmShare) modal.innerHTML=`<h2>Your post has been shared.</h2>
 <a href='/p/fixture123/'>View post</a>`;
}
</script></body></html>"""


@pytest.fixture
def post(tmp_path):
    image = tmp_path / "image.png"
    image.write_bytes(
        base64.b64decode(
            "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aWQAAAABJRU5ErkJggg=="
        )
    )
    return ImagePost(image, "Hello, Instagram!\n\nA new beginning. #HelloInstagram")


def prepare_fixture(page, directory, post, confirmed=True):
    html = HTML
    if post.video:
        html = html.replace(
            "<img alt='Photo for tag placement' style='width:100px;height:100px'>",
            "<video width='100' height='100'></video>",
        ).replace("Your post has been shared.", "Your reel has been shared.").replace(
            "/p/fixture123/", "/reel/fixture123/"
        )
    page.route(
        "https://www.instagram.com/**",
        lambda route: route.fulfill(body=html, content_type="text/html"),
    )
    page.context.add_cookies([{"name": "sessionid", "value": "fixture-only", "url": INSTAGRAM_URL}])
    page.add_init_script(f"window.confirmShare={str(confirmed).lower()};")
    record = PublicationRecord(directory, post)
    page.expose_function("hasReceipt", lambda: record.path.exists())
    return record


def test_instagram_preparation_uploads_all_photos_and_does_not_share(page, tmp_path, post):
    carousel = ImagePost(post.image, post.caption, (post.image,))
    record = prepare_fixture(page, tmp_path / "session", carousel)
    run_workflow(
        "start-post",
        page,
        Settings(tmp_path / "session", platform="instagram", headless=True),
        post=carousel,
    )
    assert page.evaluate("window.files") == ["image.png", "image.png"]
    assert page.evaluate("window.original") is True
    assert page.evaluate("window.shared") == 0
    assert not record.path.exists()


def test_instagram_compact_post_icon_opens_composer(page):
    html = HTML.replace(
        "<a href='#' onclick='openPost()'>New post</a>",
        "<a href='#' onclick='openPost()'><svg aria-label='Post'></svg></a>",
    )
    page.route("https://www.instagram.com/**", lambda route: route.fulfill(
        body=html, content_type="text/html"
    ))
    page.goto(INSTAGRAM_URL)
    InstagramComposer(page, timeout_ms=1000).open()
    assert page.get_by_role("button", name="Select from computer").is_visible()


def test_instagram_publish_reserves_before_share_and_confirms_once(page, tmp_path, post):
    directory = tmp_path / "session"
    record = prepare_fixture(page, directory, post)
    settings = Settings(directory, platform="instagram", headless=True)
    run_workflow("start-post", page, settings, post=post, publish=True)
    data = json.loads(record.path.read_text())
    assert data["status"] == "published"
    assert data["post_url"] == "https://www.instagram.com/p/fixture123/"
    assert page.evaluate("window.reserved") is True
    with pytest.raises(WorkflowError, match="already have a publication record"):
        run_workflow("start-post", page, settings, post=post, publish=True)
    assert page.evaluate("window.shared") == 1


def test_instagram_uncertain_share_stays_pending_and_is_not_retried(page, tmp_path, post):
    record = prepare_fixture(page, tmp_path / "session", post, confirmed=False)
    page.goto(INSTAGRAM_URL)
    composer = InstagramComposer(page, timeout_ms=1000)
    composer.prepare(post)
    record.begin()
    with pytest.raises(WorkflowError, match="did not confirm publication"):
        composer.publish()
    assert json.loads(record.path.read_text())["status"] == "pending"
    assert page.evaluate("window.shared") == 1
    with pytest.raises(WorkflowError):
        record.ensure_new()


def test_instagram_requires_supported_photo_and_caption(post):
    with pytest.raises(WorkflowError, match="1 to 10"):
        InstagramComposer.validate(ImagePost(None, post.caption))
    with pytest.raises(WorkflowError, match="2,200"):
        InstagramComposer.validate(ImagePost(post.image, "x" * 2201))
    with pytest.raises(WorkflowError, match="PNG or JPEG"):
        InstagramComposer.validate(ImagePost(post.image.with_suffix(".webp"), post.caption))


def test_instagram_video_only_post_confirms_as_reel(page, tmp_path):
    clip = tmp_path / "clip.mp4"
    clip.write_bytes(b"video fixture")
    post_file = tmp_path / "post.json"
    post_file.write_text(json.dumps({"text": "", "images": [], "video": clip.name}))
    post = ImagePost.from_file(post_file)
    directory = tmp_path / "session"
    record = prepare_fixture(page, directory, post)
    settings = Settings(directory, platform="instagram", headless=True)
    run_workflow("start-post", page, settings, post=post, publish=True)
    assert page.evaluate("window.files") == [clip.name]
    assert page.evaluate("window.shared") == 1
    assert page.evaluate("window.reserved") is True
    assert json.loads(record.path.read_text())["post_url"] == "https://www.instagram.com/reel/fixture123/"
