# ruff: noqa: E501
import pytest

from linkedin_automation.engagement_cli import EngagementPage, validate_url
from linkedin_automation.errors import WorkflowError


@pytest.mark.parametrize(
    "platform,url",
    [
        ("facebook", "https://www.facebook.com/person/posts/123"),
        ("instagram", "https://www.instagram.com/p/abc/"),
        ("linkedin", "https://www.linkedin.com/feed/update/urn:li:activity:123/"),
        ("x", "https://x.com/user/status/123"),
    ],
)
def test_urls_reject_cross_platform_and_non_post(platform, url):
    validate_url(platform, url)
    with pytest.raises(WorkflowError):
        validate_url(platform, "https://example.org/")
    with pytest.raises(WorkflowError):
        validate_url(platform, "javascript:alert(1)")


def adapter(page, platform="facebook"):
    item = EngagementPage(page, {"platform": platform, "text": "Post"})
    item.root = page.locator("#root")
    return item


def test_sync_comments_and_duplicate_target_rejection(page):
    comment = '<div><a href="/alice">Alice</a><p>Hello</p><button>Like</button><button>Reply</button></div>'
    page.set_content('<div id="root"><button>Like</button>' + comment + "</div>")
    item = adapter(page)
    snapshot = item.scan()
    assert len(snapshot["comments"]) == 1
    target = snapshot["comments"][0]
    assert target["author"] == "Alice" and target["text"] == "Hello"
    assert target["actionable"]
    page.locator("#root").evaluate('(e, html)=>e.insertAdjacentHTML("beforeend",html)', comment)
    with pytest.raises(WorkflowError, match="ambiguous"):
        item.target_root(target)


@pytest.mark.parametrize("platform", ["facebook", "instagram", "linkedin", "x"])
def test_like_is_idempotent(page, platform):
    if platform == "x":
        button = '<button data-testid="like" onclick="this.dataset.testid=\'unlike\';window.clicks++">Like</button>'
    elif platform == "linkedin":
        button = "<button aria-label=\"Reaction button state: no reaction\" onclick=\"this.setAttribute('aria-label','Reaction button state: Like');window.clicks++\">Like</button>"
    else:
        button = "<button onclick=\"this.innerText='Unlike';window.clicks++\">Like</button>"
    page.set_content('<div id="root">' + button + "</div><script>window.clicks=0</script>")
    item = adapter(page, platform)
    item.post_root = lambda: item.root
    item.like(None)
    item.like(None)
    assert page.evaluate("window.clicks") == 1


@pytest.mark.parametrize(
    "platform,label,tag",
    [
        ("facebook", "Write a comment…", "div"),
        ("instagram", "Add a comment…", "textarea"),
        ("linkedin", "Text editor for creating comment", "div"),
        ("x", "Post text", "div"),
    ],
)
def test_comment_single_submit_confirmed(page, platform, label, tag):
    submit = "Reply" if platform == "x" else "Comment" if platform == "linkedin" else "Post"
    page.set_content(f'''<div id="root"><{tag} role="textbox" contenteditable="true"
    aria-label="{label}" onkeydown="if(event.key==='Enter')send()"></{tag}>
    <button onclick="send()">{submit}</button></div>
    <script>window.sent=0;function send(){{window.sent++;
    const e=document.querySelector('[role=textbox]');const text=e.value||e.innerText;
    e.value='';e.innerText='';const p=document.createElement('p');p.innerText=text;
    document.querySelector('#root').append(p);}}</script>''')
    item = adapter(page, platform)
    item.post_root = lambda: item.root
    item.comment("A fixture reply", None)
    assert page.evaluate("window.sent") == 1


@pytest.mark.parametrize(
    "platform,label,tag",
    [
        ("facebook", "Write a reply…", "div"),
        ("instagram", "Add a comment…", "textarea"),
        ("linkedin", "Text editor for creating reply", "div"),
        ("x", "Post text", "div"),
    ],
)
def test_reply_targets_synced_comment_once(page, platform, label, tag):
    submit = "Reply" if platform in {"x", "linkedin"} else "Post"
    controls = f'<{tag} role="textbox" contenteditable="true" aria-label="{label}" onkeydown="if(event.key===\'Enter\')send()"></{tag}><button onclick="send()">{submit}</button>'
    # Keep Instagram's shared reply editor inside the root; X opens a reply dialog.
    wrapper = 'role="dialog"' if platform == "x" else ""
    row = '<div id="comment"><a href="/alice">Alice</a><p>Hello</p><button data-testid="reply" onclick="openReply()">Reply</button></div>'
    if platform == "x":
        row = '<article data-testid="tweet">Original post</article><article id="comment" data-testid="tweet"><a data-testid="User-Name" href="/alice">Alice</a><div data-testid="tweetText">Hello</div><button data-testid="reply" onclick="openReply()">Reply</button></article>'
    page.set_content('<div id="root">' + row + "</div><script>window.sent=0;</script>")
    page.evaluate(
        """([controls,wrapper])=>{
      window.openReply=()=>{const box=document.createElement('div');
        box.innerHTML=controls;if(wrapper)box.setAttribute('role','dialog');
        if(controls.includes('Add a comment'))box.querySelector('textarea').value='@alice ';
        document.querySelector('#comment').append(box);};
      window.send=()=>{window.sent++;const e=document.querySelector('[role=textbox]');
        const text=e.value||e.innerText;e.value='';e.innerText='';
        const p=document.createElement('p');p.innerText=text;document.querySelector('#root').append(p);};
    }""",
        [controls, wrapper],
    )
    item = adapter(page, platform)
    item.post_root = lambda: item.root
    target = item.scan()["comments"][0]
    item.comment("Thanks", target)
    assert page.evaluate("window.sent") == 1
