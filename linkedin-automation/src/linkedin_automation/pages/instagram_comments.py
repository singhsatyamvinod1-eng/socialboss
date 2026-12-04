"""Comment identity helpers shared by sending, monitoring and deletion."""

import re
from urllib.parse import urlparse

from linkedin_automation.pages.instagram_links import own_profile_url


def own_username(page):
    profile = own_profile_url(page)
    return urlparse(profile).path.strip("/") if profile else None


def normalized(value):
    return " ".join((value or "").split())


def matches_body(text, body, parent=None):
    value = normalized(text)
    username = urlparse((parent or {}).get("authorUrl") or "").path.strip("/")
    if username and value.lower().startswith("@" + username.lower()):
        value = value[len(username) + 1:].strip()
    return value == normalized(body)


def sent_reference(adapter, text, parent):
    username = own_username(adapter.page)
    result = {"submittedText": text, "author": username, "platformCommentId": None}
    if not username:
        return result
    body = text
    prefix = urlparse((parent or {}).get("authorUrl") or "").path.strip("/")
    if prefix and normalized(text).lower().startswith("@" + prefix.lower()):
        body = normalized(text)[len(prefix) + 1:].strip()
    matches = [comment for comment in adapter.scan()["comments"]
               if comment["author"].lower() == username.lower()
               and matches_body(comment["text"], body, parent)]
    if len(matches) == 1:
        result.update(matches[0])
        result["submittedText"] = text
    return result


def count_value(value):
    match = re.fullmatch(r"([\d,]+(?:\.\d+)?)\s*([km]?)", value.strip(), re.I)
    if not match:
        return None
    number = float(match[1].replace(",", ""))
    return int(number * {"": 1, "k": 1000, "m": 1000000}[match[2].lower()])
