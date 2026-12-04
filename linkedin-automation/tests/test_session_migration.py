import json
import sys
from pathlib import Path

import pytest

from linkedin_automation.config import default_profile_dir
from linkedin_automation.session import SessionStore

pytestmark = pytest.mark.skipif(sys.platform != "win32", reason="Windows app-data migration")


def test_instagram_default_uses_the_same_location_across_windows_launchers(tmp_path, monkeypatch):
    monkeypatch.setattr(Path, "home", classmethod(lambda cls: tmp_path))
    monkeypatch.setenv("LOCALAPPDATA", str(tmp_path / "redirected-cache"))
    assert (
        default_profile_dir("instagram")
        == tmp_path / "AppData/Local/Socialboss/sessions/instagram/default"
    )


def test_windows_session_moves_once_and_cannot_return_after_clear(tmp_path, monkeypatch):
    monkeypatch.setattr(Path, "home", classmethod(lambda cls: tmp_path))
    relative = Path("Socialboss/sessions/instagram/default/session.json")
    local = tmp_path / "AppData/Local"
    previous = local / "Packages/OpenAI.Codex_fixture/LocalCache/Local" / relative
    previous.parent.mkdir(parents=True)
    state = {"cookies": [], "origins": []}
    previous.write_text(json.dumps(state))
    store = SessionStore((local / relative).parent)
    assert store.load() == state
    assert store.path.exists()
    protected = json.loads(store.path.read_text(encoding="utf-8"))
    assert "windowsDpapi" in protected and "cookies" not in protected
    assert store.load() == state
    assert not previous.exists()
    store.path.unlink()
    previous.write_text(json.dumps(state))
    assert store.load() is None


def test_migration_does_not_touch_a_custom_session_location(tmp_path, monkeypatch):
    monkeypatch.setattr(Path, "home", classmethod(lambda cls: tmp_path))
    store = SessionStore(tmp_path / "custom")
    assert store.load() is None
