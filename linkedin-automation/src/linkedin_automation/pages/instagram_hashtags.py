"""Exact hashtag scope checks against a post's rendered caption."""

import re
import unicodedata

from linkedin_automation.errors import WorkflowError


def normalize_hashtags(value):
    if not isinstance(value, list) or not 1 <= len(value) <= 1000:
        raise WorkflowError(
            "Provide between 1 and 30 unique hashtags. Home-feed browsing is disabled."
        )
    tags = []
    parts = []
    for tag in value:
        if not isinstance(tag, str):
            raise WorkflowError("Invalid hashtag.")
        parts.extend(tag.strip().removeprefix("#").split("#"))
    for tag in parts:
        clean = unicodedata.normalize("NFC", tag).lower()
        if not 1 <= len(clean) <= 100 or any(
            not (character == "_" or unicodedata.category(character)[0] in "LMN")
            for character in clean
        ):
            raise WorkflowError("Hashtags may contain only letters, numbers and underscores.")
        if clean not in tags:
            tags.append(clean)
    if len(tags) > 30:
        raise WorkflowError("Provide no more than 30 unique hashtags.")
    return tags


def matching_hashtags(caption, allowed):
    # Preserve Unicode combining marks as part of the tag, matching the dashboard validator.
    text = unicodedata.normalize("NFC", caption or "")
    found = set()
    for match in re.finditer("#", text):
        start = match.start()
        end = start + 1
        while end < len(text) and (
            text[end] == "_" or unicodedata.category(text[end])[0] in "LMN"
        ):
            end += 1
        if end > start + 1:
            found.add(text[start + 1:end].lower())
    return [tag for tag in allowed if tag in found]


def read_caption(root):
    heading = root.locator("h1").filter(visible=True).first
    if heading.count():
        return heading.inner_text().strip()[:3000]
    return root.evaluate("""root=>{
      const row=[...root.querySelectorAll('span[dir="auto"]')].find(e=>
        e.querySelector('time') && e.querySelector('a[href]') &&
        !e.closest('[data-socialboss-comment]') && !e.querySelector('a[href*="/c/"]'));
      if(!row)return '';
      const clean=row.cloneNode(true);
      clean.querySelector('a[href]')?.remove();
      clean.querySelectorAll('time,button,[role=button]').forEach(e=>e.remove());
      return clean.textContent.trim().slice(0,3000);
    }""")


def require_hashtag_scope(adapter, allowed):
    tags = normalize_hashtags(allowed)
    if adapter.platform != "instagram" or not matching_hashtags(read_caption(adapter.root), tags):
        raise WorkflowError(
            "The post no longer matches the selected hashtags. Nothing was submitted."
        )
