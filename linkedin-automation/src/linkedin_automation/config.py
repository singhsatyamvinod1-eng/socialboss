"""Explicit settings shared by the CLI, browser, and workflows."""

import os
import sys
from dataclasses import dataclass
from pathlib import Path

FEED_URL = "https://www.linkedin.com/feed/"


def default_profile_dir(platform: str = "linkedin") -> Path:
    """Use one account session even when the command runs from another folder."""
    if private_directory := os.environ.get("SOCIALBOSS_PRIVATE_DIR"):
        return Path(private_directory) / "sessions" / platform / "default"
    if sys.platform == "win32":
        base = Path(os.environ.get("LOCALAPPDATA", Path.home() / "AppData/Local"))
        if platform != "linkedin":
            return Path.home() / "AppData/Local/Socialboss/sessions" / platform / "default"
        return base / "LinkedInAutomation/sessions/default"
    base = Path(os.environ.get("XDG_STATE_HOME", Path.home() / ".local/state"))
    if platform != "linkedin":
        return base / "Socialboss" / "sessions" / platform / "default"
    return base / "linkedin-automation/sessions/default"


@dataclass(frozen=True, slots=True)
class Settings:
    profile_dir: Path
    headless: bool = False
    channel: str | None = None
    action_timeout_ms: int = 15_000
    navigation_timeout_ms: int = 60_000
    login_timeout_ms: int = 600_000
    platform: str = "linkedin"
    fresh_login: bool = False

    def __post_init__(self) -> None:
        if self.platform not in ("linkedin", "instagram", "x", "facebook"):
            raise ValueError("Unsupported login platform.")
        if min(self.action_timeout_ms, self.navigation_timeout_ms, self.login_timeout_ms) <= 0:
            raise ValueError("Timeouts must be positive.")
        if self.channel not in (None, "chrome", "msedge"):
            raise ValueError("Browser channel must be chrome, msedge, or omitted.")
