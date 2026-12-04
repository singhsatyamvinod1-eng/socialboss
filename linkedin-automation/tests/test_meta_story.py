import json

import pytest

from linkedin_automation.errors import WorkflowError
from linkedin_automation.pages.meta_story_composer import MetaStoryComposer
from linkedin_automation.post import ImagePost


def test_story_file_and_receipt_identity_are_separate_from_feed_posts(tmp_path):
    image = tmp_path / "story.jpg"
    image.write_bytes(b"example media")
    paths = []
    for target in ("facebook", "instagram"):
        file = tmp_path / f"{target}.json"
        file.write_text(json.dumps({"placement": "story", "platform": target,
                                    "text": "", "images": [image.name]}))
        post = ImagePost.from_file(file)
        MetaStoryComposer.validate(post)
        paths.append(post.fingerprint)
    assert len(set(paths)) == 2
    assert ImagePost(image, "").fingerprint not in paths
    with pytest.raises(WorkflowError, match="exactly one"):
        MetaStoryComposer.validate(ImagePost(None, "", placement="story", platform="facebook"))


@pytest.mark.parametrize("target,other", [("instagram", "facebook"), ("facebook", "instagram")])
def test_story_preparation_selects_only_requested_destination(page, target, other):
    html = """<script>
    function show(id) { document.getElementById(id).hidden=false }
    function toggle(el) {
      el.setAttribute('aria-selected', el.getAttribute('aria-selected')==='true'?'false':'true')
    }
    </script><button role='button'>Create post</button>
    <button role='button' onclick="show('menu')">Create post</button>
    <div id='menu' hidden><div role='menuitem' onclick="show('story')">
    Create story</div></div>
    <section id='story' hidden><h1>Create story</h1>
      <div role='combobox' aria-expanded='false' tabindex='0'
        onclick="show('options');this.setAttribute('aria-expanded','true')">
        Share to</div>
      <div id='options' hidden>
        <div role='option' aria-selected='true' onclick='toggle(this)'>
          Idsspl Technologies Pvt. Ltd.</div>
        <div role='option' aria-selected='true' onclick='toggle(this)'>idsspl_official</div>
      </div>
      <button>Add photo/video</button><button>Share</button>
    </section>"""
    page.route(
        "https://business.facebook.com/latest/posts/",
        lambda route: route.fulfill(body=html),
    )
    composer = MetaStoryComposer(page, 1000)
    composer.open(target)
    names = {"facebook": "Idsspl Technologies Pvt. Ltd.", "instagram": "idsspl_official"}
    assert page.get_by_role("option", name=names[target]).get_attribute("aria-selected") == "true"
    assert page.get_by_role("option", name=names[other]).get_attribute("aria-selected") == "false"
