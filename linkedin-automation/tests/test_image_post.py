"""Real-browser tests of caption, upload, submission, and duplicate protection."""

import base64
import hashlib
import json

import pytest

from linkedin_automation.config import FEED_URL, Settings
from linkedin_automation.errors import WorkflowError
from linkedin_automation.pages.composer import PostComposer
from linkedin_automation.post import ImagePost, PublicationRecord
from linkedin_automation.workflows import run_workflow

POST_URL = "https://www.linkedin.com/feed/update/urn:li:activity:1234567890123456789/"
HTML = """<!doctype html><html><body>
<button aria-label="Start a post" onclick="document.querySelector('#composer').showModal()">
Start a post</button>
<dialog id="composer">
  <div role="textbox" contenteditable="true"></div>
  <button onclick="document.querySelector('#upload').click()">Media</button>
  <input id="upload" type="file" accept="image/*" multiple hidden>
  <button id="post" disabled>Post</button>
</dialog>
<dialog id="media">
  <img alt="Image Preview" width="20" height="20">
  <button onclick="finishUpload()">Next</button>
</dialog>
<script>
window.submissions = 0;
document.querySelector('[role=textbox]').oninput = () => {
  document.querySelector('#post').disabled = false;
};
function finishUpload() {
  document.querySelector('#media').close();
  const preview = document.querySelector('img').cloneNode(true);
  const edit = document.createElement('button');
  edit.textContent = 'Edit';
  document.querySelector('#composer').append(preview, edit);
  document.querySelector('#post').disabled = false;
}
document.querySelector('#upload').onchange = event => {
  window.uploadedName = event.target.files[0].name;
  window.uploadedNames = [...event.target.files].map(file => file.name);
  document.querySelector('img').src = URL.createObjectURL(event.target.files[0]);
  document.querySelector('#media').showModal();
};
document.querySelector('#post').onclick = () => {
  window.submissions++;
  window.submittedCaption = document.querySelector('[role=textbox]').innerText;
  document.querySelector('#composer').close();
  const link = document.createElement('a');
  link.textContent = 'View post';
  link.href = 'https://www.linkedin.com/feed/update/urn:li:activity:1234567890123456789/';
  document.body.appendChild(link);
};
</script></body></html>"""


@pytest.fixture
def prepared_post(tmp_path):
    image = tmp_path / "welcome.png"
    image.write_bytes(
        base64.b64decode(
            "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aWQAAAABJRU5ErkJggg=="
        )
    )
    (tmp_path / "caption.txt").write_text("Hello, everyone.\n\nLet's connect!", encoding="utf-8")
    manifest = tmp_path / "post.json"
    manifest.write_text(json.dumps({"image": "welcome.png", "caption_file": "caption.txt"}))
    return ImagePost.from_file(manifest)


def test_image_caption_are_published_once_and_result_is_recorded(page, tmp_path, prepared_post):
    page.route(FEED_URL, lambda route: route.fulfill(body=HTML, content_type="text/html"))
    settings = Settings(tmp_path / "session", headless=True)
    run_workflow("start-post", page, settings, post=prepared_post, publish=True)
    assert page.evaluate("window.submissions") == 1
    assert page.evaluate("window.uploadedName") == "welcome.png"
    submitted = page.evaluate("window.submittedCaption")
    assert [line for line in submitted.splitlines() if line] == [
        line for line in prepared_post.caption.splitlines() if line
    ]
    assert "\n\n" in submitted
    record = PublicationRecord(settings.profile_dir, prepared_post)
    saved = json.loads(record.path.read_text())
    assert saved["status"] == "published"
    assert saved["post_url"] == POST_URL

    with pytest.raises(WorkflowError, match="already have a publication record"):
        run_workflow("start-post", page, settings, post=prepared_post, publish=True)
    assert page.evaluate("window.submissions") == 1


def test_preparing_without_publish_never_submits(page, tmp_path, prepared_post):
    page.route(FEED_URL, lambda route: route.fulfill(body=HTML, content_type="text/html"))
    settings = Settings(tmp_path / "session", headless=True)
    run_workflow("start-post", page, settings, post=prepared_post)
    assert page.evaluate("window.submissions") == 0
    assert page.get_by_role("button", name="Post", exact=True).is_enabled()
    assert not PublicationRecord(settings.profile_dir, prepared_post).path.exists()


def test_current_add_media_button_prepares_without_posting(page, prepared_post):
    page.set_content(HTML.replace('>Media</button>', '>Add media</button>').replace(
        'alt="Image Preview"', 'alt="Preview of welcome.png"'
    ).replace("edit.textContent = 'Edit';", "edit.textContent = 'Edit media preview';")
      .replace("document.querySelector('#composer').append(preview, edit);",
               "document.querySelector('#composer').append(preview, edit, Object.assign(document.createElement('button'),{textContent:'Remove media'}));"))
    page.get_by_role('button', name='Start a post').click()
    composer = PostComposer(page)
    composer.fill_caption(prepared_post.caption)
    composer.attach_image(prepared_post.image)
    assert page.evaluate('window.uploadedName') == 'welcome.png'
    assert page.evaluate('window.submissions') == 0


def test_linkedin_media_step_replaces_editor_before_caption_is_filled(page, tmp_path, prepared_post):
    html = HTML.replace(
        "document.querySelector('#composer').append(preview, edit);",
        "document.querySelector('#composer').append(preview, edit);"
        "document.querySelector('[role=textbox]').innerText = '';",
    )
    page.route(FEED_URL, lambda route: route.fulfill(body=html, content_type="text/html"))
    run_workflow("start-post", page, Settings(tmp_path / "session", headless=True), post=prepared_post)
    assert [line for line in page.get_by_role('textbox').inner_text().splitlines() if line] == [
        line for line in prepared_post.caption.splitlines() if line
    ]
    assert page.evaluate('window.submissions') == 0


def test_no_confirmation_leaves_pending_record_and_never_clicks_twice(
    page, tmp_path, prepared_post
):
    page.set_content(HTML)
    page.get_by_role("button", name="Start a post").click()
    composer = PostComposer(page)
    composer.fill_caption(prepared_post.caption)
    composer.attach_image(prepared_post.image)
    page.locator("#post").evaluate("el => el.onclick = () => { window.submissions++; }")
    record = PublicationRecord(tmp_path, prepared_post)
    record.begin()
    with pytest.raises(WorkflowError, match="publication could not be confirmed"):
        composer.publish(timeout_ms=200)
    assert page.evaluate("window.submissions") == 1
    assert json.loads(record.path.read_text())["status"] == "pending"
    with pytest.raises(WorkflowError, match="already have a publication record"):
        record.ensure_new()


def test_paragraph_editor_preserves_multiline_caption(page):
    page.set_content(
        '<dialog open><div role="textbox" contenteditable="true" '
        'style="min-height:30px;min-width:200px"></div><button>Post</button></dialog>'
    )
    editor = page.get_by_role("textbox")
    editor.evaluate("""el => el.addEventListener('input', () => {
        const lines = el.innerText.split('\\n');
        el.replaceChildren(...lines.map(line => {
            const p = document.createElement('p');
            p.textContent = line;
            return p;
        }));
    })""")
    PostComposer(page).fill_caption("Hello.\n\nA new paragraph.")
    assert "A new paragraph." in editor.inner_text()


def test_missing_image_is_reported_before_opening_browser(tmp_path):
    manifest = tmp_path / "post.json"
    manifest.write_text(json.dumps({"image": "missing.png", "caption_file": "caption.txt"}))
    with pytest.raises(WorkflowError, match="Cannot load prepared post"):
        ImagePost.from_file(manifest)


def test_existing_draft_is_preserved(page):
    page.set_content('<dialog open><div contenteditable="true">My existing draft</div><button>Post</button></dialog>')
    composer = PostComposer(page)
    with pytest.raises(WorkflowError, match="existing draft"):
        composer.ensure_empty()
    assert composer.editor.inner_text() == "My existing draft"


def test_text_only_manifest_can_publish(page, tmp_path):
    (tmp_path / "caption.txt").write_text("A text-only update.", encoding="utf-8")
    manifest = tmp_path / "post.json"
    manifest.write_text(json.dumps({"images": [], "caption_file": "caption.txt"}))
    post = ImagePost.from_file(manifest)
    assert post.images == ()
    page.route(FEED_URL, lambda route: route.fulfill(body=HTML, content_type="text/html"))
    run_workflow("start-post", page, Settings(tmp_path / "session", headless=True),
                 post=post, publish=True)
    assert page.evaluate("window.submissions") == 1
    assert page.evaluate("window.submittedCaption") == "A text-only update."
    assert page.evaluate("window.uploadedNames") is None


def test_multiple_images_are_uploaded_together(page, tmp_path, prepared_post):
    second = tmp_path / "second.png"
    second.write_bytes(prepared_post.image.read_bytes())
    manifest = tmp_path / "multiple.json"
    manifest.write_text(json.dumps({"images": ["welcome.png", "second.png"],
                                    "caption_file": "caption.txt"}))
    post = ImagePost.from_file(manifest)
    assert len(post.images) == 2
    page.route(FEED_URL, lambda route: route.fulfill(body=HTML, content_type="text/html"))
    run_workflow("start-post", page, Settings(tmp_path / "session", headless=True),
                 post=post, publish=True)
    assert page.evaluate("window.uploadedNames") == ["welcome.png", "second.png"]
    assert page.evaluate("window.submissions") == 1


def test_existing_single_image_fingerprint_stays_compatible(prepared_post):
    digest = hashlib.sha256(prepared_post.caption.encode("utf-8"))
    digest.update(b"\0")
    digest.update(prepared_post.image.read_bytes())
    assert prepared_post.fingerprint == digest.hexdigest()


def test_dashboard_json_is_the_caption_source_of_truth(tmp_path):
    (tmp_path / "caption.txt").write_text("Older readable copy", encoding="utf-8")
    manifest = tmp_path / "post.json"
    manifest.write_text(json.dumps({
        "text": "The current approved caption", "images": [], "caption_file": "caption.txt"
    }))
    assert ImagePost.from_file(manifest).caption == "The current approved caption"
