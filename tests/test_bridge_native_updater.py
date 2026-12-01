"""Native updater transaction, trust and profile-concurrency regression tests."""
import fcntl
import hashlib
import io
import json
from pathlib import Path
import struct
import subprocess
import sys
import time
from zipfile import ZipFile

import pytest

from app import bridge_updater as updater


ORIGIN = "https://dashboard.example"
OLD = "3.4.24"
NEW = "3.4.25"


def extension_manifest(v=OLD, **overrides):
    return {
        "name": updater.NAME,
        "manifest_version": 3,
        "version": v,
        "homepage_url": ORIGIN,
        "permissions": ["storage", "alarms", "scripting", "nativeMessaging"],
        "host_permissions": [ORIGIN + "/*", "https://www.vinted.pt/*"],
        "content_scripts": [
            {"matches": ["https://www.vinted.pt/*"], "js": ["content.js"]},
            {"matches": [ORIGIN + "/*"], "js": ["dashboard_update.js"]},
        ],
        **overrides,
    }


def package(v=NEW, overrides=None, extra=()):
    manifest = extension_manifest(v, **(overrides or {}))
    output = io.BytesIO()
    with ZipFile(output, "w") as archive:
        archive.writestr("manifest.json", json.dumps(manifest))
        for name in sorted(updater.REQUIRED - {"manifest.json"}):
            archive.writestr(name, v.encode())
        archive.writestr("dashboard_update.js", b"dashboard")
        for name, value in extra:
            archive.writestr(name, value)
    return output.getvalue()


@pytest.fixture
def installed(tmp_path, monkeypatch):
    folder = tmp_path / "existing-extension"
    folder.mkdir()
    for name in updater.REQUIRED - {"manifest.json"}:
        (folder / name).write_bytes(b"old")
    (folder / "manifest.json").write_text(json.dumps(extension_manifest()))
    (folder / "local-note.txt").write_text("keep this")
    # Chrome-owned profile storage lives outside the unpacked extension.
    pairing = tmp_path / "Chrome profile storage"
    pairing.write_bytes(b"existing-workspace-token-and-settings")
    root = tmp_path / "updater"
    monkeypatch.setattr(updater, "ROOT", root)
    monkeypatch.setattr(updater.subprocess, "Popen", lambda *a, **k: None)
    identifier = updater.extension_id(folder, extension_manifest())
    state = updater.state_dir(identifier)
    updater.atomic_json(state / "config.json", {"folder": str(folder), "origin": ORIGIN})
    monkeypatch.setattr(updater, "download", lambda dashboard, target=None: (package(), NEW))
    return folder, identifier, state, pairing


def disk_version(folder):
    return json.loads((folder / "manifest.json").read_text())["version"]


def test_update_preserves_identity_pairing_and_files_until_verified(installed):
    folder, identifier, state, pairing = installed
    original = pairing.read_bytes()
    staged = updater.command(identifier, {"op": "install", "version": NEW})
    assert staged["ok"] and staged["pending"]["target"] == NEW
    assert disk_version(folder) == NEW
    assert updater.extension_id(folder, extension_manifest(NEW)) == identifier
    assert (folder / "background.js").read_bytes() == NEW.encode()
    assert (folder / "local-note.txt").read_text() == "keep this"
    assert pairing.read_bytes() == original
    _, backup, journal = updater.transaction_paths(folder, identifier)
    assert disk_version(backup) == OLD and journal.exists()
    with pytest.raises(ValueError, match="Unexpected update confirmation"):
        updater.command(identifier, {"op": "confirm", "version": OLD})
    assert updater.command(identifier, {"op": "confirm", "version": NEW})["ok"]
    assert not backup.exists() and not journal.exists()
    assert updater.command(identifier, {"op": "status"})["disk_version"] == NEW
    assert pairing.read_bytes() == original


def test_expired_verification_rolls_back_and_suppresses_automatic_retry(installed):
    folder, identifier, state, pairing = installed
    updater.command(identifier, {"op": "install", "version": NEW})
    _, backup, journal = updater.transaction_paths(folder, identifier)
    pending = json.loads(journal.read_text())
    pending["deadline"] = time.time() - 1
    updater.atomic_json(journal, pending)
    status = updater.command(identifier, {"op": "status"})
    assert status["disk_version"] == OLD and status["rolled_back"] == NEW
    assert (folder / "background.js").read_bytes() == b"old"
    assert not backup.exists() and not journal.exists()
    assert pairing.read_bytes() == b"existing-workspace-token-and-settings"
    with pytest.raises(ValueError, match="automatic retry disabled"):
        updater.command(identifier, {"op": "install", "version": NEW})
    assert updater.command(identifier, {"op": "install", "version": NEW, "manual": True})["ok"]
    assert updater.command(identifier, {"op": "rollback", "version": NEW})["rolled_back"] == NEW
    assert disk_version(folder) == OLD


def test_running_sync_in_another_profile_blocks_update(installed, monkeypatch):
    folder, identifier, state, _ = installed
    def forbidden(*args):
        pytest.fail("A busy update must not download or modify anything")
    monkeypatch.setattr(updater, "download", forbidden)
    with (state / "sync.lock").open("a") as lease:
        fcntl.flock(lease, fcntl.LOCK_SH)
        result = updater.command(identifier, {"op": "install", "version": NEW})
        assert result["busy"] and not result["ok"]
    assert disk_version(folder) == OLD


def test_crash_between_directory_renames_restores_existing_folder(installed):
    folder, identifier, _, pairing = installed
    updater.command(identifier, {"op": "install", "version": NEW})
    stage, backup, journal = updater.transaction_paths(folder, identifier)
    folder.rename(stage)
    status = updater.command(identifier, {"op": "status"})
    assert status["disk_version"] == OLD and status["rolled_back"] == NEW
    assert pairing.exists() and not stage.exists() and not backup.exists() and not journal.exists()


@pytest.mark.parametrize("extra", [
    [("../outside.js", b"bad")],
    [("/absolute.js", b"bad")],
    [("nested\\file.js", b"bad")],
    [("BACKGROUND.js", b"bad")],
])
def test_bad_archive_paths_are_rejected_before_writing(installed, extra):
    folder, identifier, _, _ = installed
    with pytest.raises(ValueError):
        updater.stage_update(folder, identifier, ORIGIN, package(extra=extra), NEW)
    assert disk_version(folder) == OLD
    assert (folder / "background.js").read_bytes() == b"old"


@pytest.mark.parametrize("overrides", [
    {"homepage_url": "https://different.example"},
    {"permissions": ["storage", "nativeMessaging", "tabs"]},
    {"host_permissions": ["<all_urls>"]},
    {"key": "other"},
    {"externally_connectable": {"matches": ["<all_urls>"]}},
    {"content_scripts": [{"matches": ["https://unrelated.example/*"]}]},
])
def test_origin_identity_and_permission_changes_require_manual_install(installed, overrides):
    folder, identifier, _, _ = installed
    with pytest.raises(ValueError):
        updater.stage_update(folder, identifier, ORIGIN, package(overrides=overrides), NEW)
    assert disk_version(folder) == OLD


def test_download_requires_exact_version_and_checksum(monkeypatch):
    payload = package()
    good = {"X-Bridge-Version": NEW, "X-Bridge-SHA256": hashlib.sha256(payload).hexdigest()}
    calls = []
    def get(url, maximum):
        calls.append(url)
        return payload, good
    monkeypatch.setattr(updater, "get", get)
    assert updater.download(ORIGIN, NEW) == (payload, NEW)
    assert calls == [ORIGIN + "/downloads/reseller-chrome-bridge-v" + NEW + ".zip"]
    good["X-Bridge-SHA256"] = "0" * 64
    with pytest.raises(ValueError, match="checksum"):
        updater.download(ORIGIN, NEW)
    good["X-Bridge-Version"] = OLD
    with pytest.raises(ValueError, match="version mismatch"):
        updater.download(ORIGIN, NEW)


def test_remote_plain_http_and_credential_origins_are_rejected():
    assert updater.origin("http://localhost:5050") == "http://localhost:5050"
    assert updater.origin(ORIGIN) == ORIGIN
    for url in ("http://192.168.1.1:5050", "https://user:pass@dashboard.example",
                ORIGIN + "/other", ORIGIN + "?x=y"):
        with pytest.raises(ValueError):
            updater.origin(url)


@pytest.mark.parametrize("dashboard", [
    "http://192.168.1.200",
    "http://192.168.1.200:5050",
    "http://10.1.2.3:8000",
    "http://172.16.0.1",
    "http://172.31.255.254",
])
def test_private_http_requires_exact_origin_consent(dashboard):
    with pytest.raises(ValueError, match="one-time trust"):
        updater.origin(dashboard)
    assert updater.origin(dashboard, trusted_http_origin=dashboard) == dashboard
    with pytest.raises(ValueError, match="one-time trust"):
        updater.origin(dashboard, trusted_http_origin=dashboard + ":9999")


@pytest.mark.parametrize("dashboard", [
    "http://8.8.8.8", "http://172.32.0.1", "http://172.15.0.1",
    "http://192.168.1.200.evil.test", "http://server.local",
    "http://169.254.1.2", "http://100.64.0.1", "http://user@192.168.1.200",
    "http://192.168.1.200:99999", "http://192.168.1.200/path",
])
def test_http_consent_cannot_enable_public_hosts_or_invalid_origins(dashboard):
    with pytest.raises(ValueError):
        updater.origin(dashboard, trusted_http_origin=dashboard)


def test_lan_consent_is_persisted_for_exact_registered_origin(installed, monkeypatch, tmp_path):
    folder, identifier, state, _ = installed
    dashboard = "http://192.168.1.200:5050"
    old = extension_manifest("3.4.23", homepage_url=dashboard,
        host_permissions=[dashboard.rsplit(":", 1)[0] + "/*", "https://www.vinted.pt/*"])
    old["permissions"].remove("nativeMessaging")
    old["content_scripts"].pop()
    (folder / "manifest.json").write_text(json.dumps(old))
    (state / "config.json").unlink()
    overrides = {"homepage_url": dashboard, "host_permissions": old["host_permissions"],
                 "content_scripts": [
                     {"matches": ["https://www.vinted.pt/*"], "js": ["content.js"]},
                     {"matches": ["http://192.168.1.200/*"], "js": ["dashboard_update.js"]},
                 ]}
    monkeypatch.setattr(updater, "download", lambda actual, target=None: (package(overrides=overrides), NEW))
    monkeypatch.setattr(updater, "chrome_host_dir", lambda: tmp_path / "NativeMessagingHosts")
    with pytest.raises(ValueError, match="one-time trust"):
        updater.install(folder, identifier)
    updater.install(folder, identifier, trusted_http_origin=dashboard)
    assert updater.load_config(state) == (folder, dashboard)
    config = json.loads((state / "config.json").read_text())
    assert config["trusted_http_origin"] == dashboard
    assert updater.command(identifier, {"op": "status"})["disk_version"] == NEW
    config["origin"] = "http://192.168.1.201:5050"
    updater.atomic_json(state / "config.json", config)
    with pytest.raises(ValueError, match="one-time trust"):
        updater.load_config(state)


def test_bootstrap_registration_uses_existing_id_and_native_host_allowlist(installed, tmp_path, monkeypatch):
    folder, identifier, _, pairing = installed
    old = extension_manifest("3.4.23")
    old["permissions"].remove("nativeMessaging")
    old["content_scripts"].pop()
    (folder / "manifest.json").write_text(json.dumps(old))
    host_dir = tmp_path / "Chrome/NativeMessagingHosts"
    monkeypatch.setattr(updater, "chrome_host_dir", lambda: host_dir)
    updater.install(folder, identifier)
    config = json.loads((host_dir / (updater.HOST + ".json")).read_text())
    assert config["allowed_origins"] == ["chrome-extension://" + identifier + "/"]
    assert Path(config["path"]).is_file()
    assert disk_version(folder) == NEW
    assert pairing.read_bytes() == b"existing-workspace-token-and-settings"
    with pytest.raises(ValueError, match="ID does not match"):
        updater.install(folder, "a" * 32)


def test_native_message_frame_and_live_shared_sync_lease(tmp_path):
    import os
    folder = tmp_path / "extension"
    folder.mkdir()
    (folder / "manifest.json").write_text(json.dumps(extension_manifest()))
    identifier = updater.extension_id(folder, extension_manifest())
    state = tmp_path / ".config/reseller-bridge-updater" / identifier
    state.mkdir(parents=True)
    (state / "config.json").write_text(json.dumps({"folder": str(folder), "origin": ORIGIN}))
    proc = subprocess.Popen(
        [sys.executable, str(Path(updater.__file__)), "chrome-extension://" + identifier + "/"],
        stdin=subprocess.PIPE, stdout=subprocess.PIPE, stderr=subprocess.PIPE,
        env={**os.environ, "HOME": str(tmp_path)},
    )
    try:
        request = json.dumps({"op": "sync-begin", "version": OLD}).encode()
        proc.stdin.write(struct.pack("=I", len(request)) + request)
        proc.stdin.flush()
        length = struct.unpack("=I", proc.stdout.read(4))[0]
        assert json.loads(proc.stdout.read(length))["ok"]
        with (state / "sync.lock").open("a") as lease:
            with pytest.raises(BlockingIOError):
                fcntl.flock(lease, fcntl.LOCK_EX | fcntl.LOCK_NB)
        proc.stdin.close()
        assert proc.wait(timeout=5) == 0
        with (state / "sync.lock").open("a") as lease:
            fcntl.flock(lease, fcntl.LOCK_EX | fcntl.LOCK_NB)
    finally:
        if proc.poll() is None:
            proc.kill()
            proc.wait(timeout=5)
