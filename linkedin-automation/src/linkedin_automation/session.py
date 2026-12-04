"""Save and restore Playwright authentication state without storing passwords."""

import json
import logging
import os
import sys
from pathlib import Path
from typing import Any

from playwright.sync_api import BrowserContext

from linkedin_automation.errors import WorkflowError
from linkedin_automation.protected_storage import read_json, write_json

logger = logging.getLogger(__name__)


class SessionStore:
    def __init__(self, directory: Path) -> None:
        self.path = directory / "session.json"

    def load(self) -> dict[str, Any] | None:
        self._migrate_windows_session()
        if not self.path.exists():
            logger.info("No saved session yet. Sign in once in the browser.")
            return None
        try:
            state, protected = read_json(self.path)
            if (
                not isinstance(state, dict)
                or not isinstance(state.get("cookies"), list)
                or not isinstance(state.get("origins"), list)
            ):
                raise ValueError("Invalid storage-state structure")
            if not protected and sys.platform == "win32":
                write_json(self.path, state)
        except (OSError, ValueError, TypeError) as exc:
            raise WorkflowError(
                f"Cannot read saved session at {self.path}. The file was preserved. "
                "Restore a valid session file or use --profile-dir with a new directory."
            ) from exc
        logger.info("Restoring saved session; the platform will validate it.")
        # Chromium enforces cookie expiry. Never extend expiry or treat file
        # existence alone as proof that the platform still accepts the session.
        return state

    def _migrate_windows_session(self) -> None:
        """Recover this app's session when moving from a packaged Windows launcher.

        Windows can redirect LocalAppData for packaged desktop apps. Move a single
        known previous file into the ordinary launcher location, so clearing that
        file cannot later restore an old copy. Never search other browser profiles.
        """
        if sys.platform != "win32" or self.path.exists():
            return
        user_local = Path.home() / "AppData" / "Local"
        relative = Path("Socialboss/sessions/instagram/default/session.json")
        if self.path != user_local / relative:
            return
        marker = self.path.parent / ".session-location-migrated"
        if marker.exists():
            return
        candidates = [
            source
            for source in (user_local / "Packages").glob(
                f"OpenAI.Codex_*/LocalCache/Local/{relative.as_posix()}"
            )
            if source.is_file()
        ]
        if len(candidates) != 1:
            return
        source = candidates[0]
        try:
            state = json.loads(source.read_text(encoding="utf-8"))
            if not isinstance(state.get("cookies"), list) or not isinstance(
                state.get("origins"), list
            ):
                return
            self.path.parent.mkdir(parents=True, exist_ok=True)
            # rename (not replace) preserves a session concurrently created by another runner.
            source.rename(self.path)
            marker.write_text("Previous app-data location migrated.\n", encoding="utf-8")
            logger.info("Recovered the saved session from its previous Windows app-data location.")
        except FileExistsError:
            return
        except (OSError, ValueError, AttributeError):
            logger.warning("Could not recover the previous session. Sign in in this browser.")

    def save(self, context: BrowserContext) -> None:
        state = context.storage_state(indexed_db=True)
        write_json(self.path, state)
        logger.info("Session saved: %s", self.path)
