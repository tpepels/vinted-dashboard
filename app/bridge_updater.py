#!/usr/bin/env python3
"""User-installed Chrome native messaging updater (stdlib only, macOS/Linux).

Run this downloaded file once with python3, keeping the already loaded extension
directory. Native messages never contain dashboard credentials or arbitrary URLs.
"""
from __future__ import annotations

import argparse
import contextlib
import fcntl
import hashlib
import io
import ipaddress
import json
import os
from pathlib import Path, PurePosixPath
import re
import shutil
import shlex
import stat
import struct
import subprocess
import sys
import tempfile
import time
from urllib.parse import urlsplit
from urllib.request import HTTPRedirectHandler, ProxyHandler, Request, build_opener
from zipfile import ZipFile

HOST = "com.reseller_dashboard.bridge_updater"
NAME = "Reseller Dashboard Chrome Bridge"
LIMIT = 25 * 1024 * 1024
REQUIRED = {"manifest.json", "background.js", "content.js", "popup.html", "popup.js"}
ID_PATTERN = re.compile(r"[a-p]{32}\Z")
ROOT = Path.home() / ".config" / "reseller-bridge-updater"


def version(value):
    if not isinstance(value, str) or not re.fullmatch(r"\d{1,5}(?:\.\d{1,5}){0,3}", value):
        raise ValueError("Invalid bridge version")
    parts = tuple(map(int, value.split(".")))
    if any(n > 65535 for n in parts) or any(len(p) > 1 and p.startswith("0") for p in value.split(".")):
        raise ValueError("Invalid bridge version")
    return parts + (0,) * (4 - len(parts))


LAN_NETWORKS = tuple(ipaddress.ip_network(block) for block in (
    "10.0.0.0/8", "172.16.0.0/12", "192.168.0.0/16",
))


def private_lan_http(value):
    """Only literal RFC1918 IPv4 addresses; no DNS names or public HTTP hosts."""
    u = urlsplit(value)
    if u.scheme != "http":
        return False
    try:
        address = ipaddress.IPv4Address(u.hostname or "")
    except ValueError:
        return False
    return any(address in network for network in LAN_NETWORKS)


def origin(value, *, trusted_http_origin=None):
    if not isinstance(value, str) or value != value.strip() or any(ord(c) < 33 for c in value):
        raise ValueError("Invalid dashboard origin")
    u = urlsplit(value)
    # Accessing port also rejects malformed or out-of-range ports.
    port = u.port
    if not u.hostname or u.username is not None or u.password is not None or port == 0:
        raise ValueError("Invalid dashboard origin")
    if u.path not in ("", "/") or u.query or u.fragment:
        raise ValueError("Expected the dashboard origin")
    normalized = value.rstrip("/")
    if u.scheme == "https" or (u.scheme == "http" and u.hostname in
            {"localhost", "127.0.0.1", "::1"}):
        return normalized
    if private_lan_http(normalized):
        if trusted_http_origin == normalized:
            return normalized
        raise ValueError("Private-network HTTP updates require one-time trust of this exact dashboard origin")
    raise ValueError("Automatic updates require HTTPS, loopback HTTP or an explicitly trusted private IPv4 dashboard")


def manifest(data):
    m = json.loads(data)
    if not isinstance(m, dict) or m.get("name") != NAME or m.get("manifest_version") != 3:
        raise ValueError("Not the Reseller Dashboard Chrome Bridge")
    version(m["version"])
    return m


def extension_id(folder, m):
    # Chrome's unpacked ID is derived from its absolute path unless a key is set.
    import base64
    source = base64.b64decode(m["key"], validate=True) if m.get("key") else os.fsencode(folder)
    return "".join(chr(ord("a") + int(c, 16)) for c in hashlib.sha256(source).hexdigest()[:32])


def private_dir(path):
    path.mkdir(mode=0o700, parents=True, exist_ok=True)
    if path.is_symlink() or not path.is_dir() or path.stat().st_uid != os.getuid():
        raise ValueError("Unsafe updater directory")
    path.chmod(0o700)


def atomic_json(path, data):
    with tempfile.NamedTemporaryFile(mode="w", dir=path.parent, delete=False) as out:
        temporary = Path(out.name)
        json.dump(data, out)
        out.flush()
        os.fsync(out.fileno())
    try:
        temporary.chmod(0o600)
        os.replace(temporary, path)
    finally:
        temporary.unlink(missing_ok=True)


def state_dir(identifier):
    if not ID_PATTERN.fullmatch(identifier):
        raise ValueError("Invalid Chrome extension ID")
    private_dir(ROOT)
    result = ROOT / identifier
    private_dir(result)
    return result


@contextlib.contextmanager
def locked(identifier):
    state = state_dir(identifier)
    with (state / "lock").open("a") as lock:
        fcntl.flock(lock, fcntl.LOCK_EX)
        yield state


class NoRedirect(HTTPRedirectHandler):
    def redirect_request(self, *args, **kwargs):
        raise ValueError("Update download redirected; refusing")


def get(url, maximum):
    # A configured LAN address must be reached directly, not via a proxy.
    u = urlsplit(url)
    direct = private_lan_http(url) or u.hostname in {"localhost", "127.0.0.1", "::1"}
    handlers = [NoRedirect()]
    if direct:
        handlers.insert(0, ProxyHandler({}))
    with build_opener(*handlers).open(Request(url, headers={"Cache-Control": "no-cache"}), timeout=20) as response:
        body = response.read(maximum + 1)
        if len(body) > maximum:
            raise ValueError("Update response too large")
        return body, response.headers


def download(dashboard, target=None):
    if target is not None:
        version(target)
    suffix = "-" + "v" + target if target else ""
    payload, headers = get(dashboard + "/downloads/reseller-chrome-bridge" + suffix + ".zip", LIMIT)
    actual = headers.get("X-Bridge-Version")
    if target is not None and actual != target:
        raise ValueError("Release version mismatch")
    version(actual)
    digest = headers.get("X-Bridge-SHA256")
    if not digest or hashlib.sha256(payload).hexdigest() != digest:
        raise ValueError("Release checksum mismatch")
    return payload, actual


def archive_files(payload):
    contents = {}
    seen = set()
    with ZipFile(io.BytesIO(payload)) as archive:
        entries = archive.infolist()
        if len(entries) > 100 or sum(e.file_size for e in entries) > LIMIT:
            raise ValueError("Unexpected bridge archive size")
        for entry in entries:
            raw = entry.filename
            p = PurePosixPath(raw)
            if raw.startswith("/") or "\\" in raw or ":" in raw or not p.parts or ".." in p.parts:
                raise ValueError("Unsafe file path in extension ZIP")
            if stat.S_ISLNK(entry.external_attr >> 16):
                raise ValueError("Symlink in bridge archive")
            if entry.is_dir():
                continue
            name = p.as_posix()
            if name.casefold() in seen:
                raise ValueError("Duplicate archive path")
            seen.add(name.casefold())
            contents[name] = archive.read(entry)
    if not REQUIRED.issubset(contents):
        raise ValueError("Incomplete bridge archive")
    return contents


def validate_package(contents, old, dashboard, target, bootstrap=False):
    new = manifest(contents["manifest.json"])
    if new.get("homepage_url") != dashboard or new["version"] != target:
        raise ValueError("Release does not match the paired dashboard")
    if version(target) <= version(old["version"]):
        raise ValueError("Only newer bridge versions may be installed")
    if new.get("key") != old.get("key"):
        raise ValueError("Extension identity changed")
    for field in ("permissions", "host_permissions", "optional_permissions", "optional_host_permissions"):
        previous = set(old.get(field, []))
        allowed = previous | ({"nativeMessaging"} if bootstrap and field == "permissions" else set())
        if not set(new.get(field, [])).issubset(allowed):
            raise ValueError("New Chrome permissions require manual installation")
    if new.get("externally_connectable") != old.get("externally_connectable"):
        raise ValueError("External messaging permissions changed")
    def matches(m):
        return {p for script in m.get("content_scripts", []) for p in script.get("matches", [])}
    allowed = matches(old) | (set(old.get("host_permissions", [])) if bootstrap else set())
    if not matches(new).issubset(allowed):
        raise ValueError("New content-script origins require manual installation")
    return new


def load_config(state):
    config = json.loads((state / "config.json").read_text())
    folder = Path(config["folder"])
    if folder.is_symlink() or not folder.is_absolute():
        raise ValueError("Invalid installed extension directory")
    return folder, origin(config["origin"], trusted_http_origin=config.get("trusted_http_origin"))


def transaction_paths(folder, identifier):
    base = folder.parent / (".reseller-bridge-update-" + identifier)
    private_dir(base)
    return base / "stage", base / "backup", base / "transaction.json"


def clean_tree(path):
    if path.is_symlink():
        raise ValueError("Unexpected symlink in updater transaction")
    if path.exists():
        shutil.rmtree(path)


def recover(folder, identifier, *, force=False):
    stage, backup, journal = transaction_paths(folder, identifier)
    if not journal.exists():
        # A committed transaction may have been interrupted while deleting its
        # private backup; the current folder remains authoritative.
        if folder.is_dir():
            clean_tree(stage)
            clean_tree(backup)
        elif backup.is_dir():
            os.replace(backup, folder)
            clean_tree(stage)
        return None
    pending = json.loads(journal.read_text())
    if force or not folder.is_dir() or time.time() >= pending["deadline"]:
        if backup.is_dir():
            clean_tree(folder)
            os.replace(backup, folder)
        clean_tree(stage)
        journal.unlink(missing_ok=True)
        return {"rolled_back": pending["target"]}
    return pending


def stage_update(folder, identifier, dashboard, payload, target, *, bootstrap=False):
    stage, backup, journal = transaction_paths(folder, identifier)
    if journal.exists() or backup.exists():
        raise ValueError("An update transaction is already pending")
    old = manifest((folder / "manifest.json").read_bytes())
    if old.get("homepage_url") != dashboard:
        raise ValueError("Installed bridge dashboard changed")
    contents = archive_files(payload)
    validate_package(contents, old, dashboard, target, bootstrap)
    total = 0
    for p in folder.rglob("*"):
        if p.is_symlink() or not (p.is_dir() or p.is_file()):
            raise ValueError("Unexpected non-regular file in installed bridge")
        if p.is_file():
            total += p.stat().st_size
    if total > LIMIT * 2:
        raise ValueError("Choose only the installed extension folder, not a parent directory")
    clean_tree(stage)
    try:
        shutil.copytree(folder, stage)
        for name, blob in contents.items():
            dest = stage / name
            dest.parent.mkdir(parents=True, exist_ok=True)
            dest.write_bytes(blob)
        pending = {"target": target, "previous": old["version"],
                   "deadline": time.time() + (600 if bootstrap else 180)}
        atomic_json(journal, pending)
        os.replace(folder, backup)
        os.replace(stage, folder)
        # Separate session and no inherited Chrome messaging pipes. If the
        # replacement worker cannot boot, restore the original files on disk.
        subprocess.Popen([sys.executable, str(Path(__file__).resolve()), "--watchdog", identifier],
                         stdin=subprocess.DEVNULL, stdout=subprocess.DEVNULL,
                         stderr=subprocess.DEVNULL, start_new_session=True, close_fds=True)
        return pending
    except BaseException:
        recover(folder, identifier, force=True)
        clean_tree(stage)
        raise


def watchdog(identifier):
    with locked(identifier) as state:
        folder, _ = load_config(state)
        _, _, journal = transaction_paths(folder, identifier)
        if not journal.exists():
            return
        transaction = json.loads(journal.read_text())
    time.sleep(max(0, transaction["deadline"] - time.time() + 1))
    with locked(identifier) as state:
        folder, _ = load_config(state)
        _, _, journal = transaction_paths(folder, identifier)
        if journal.exists() and json.loads(journal.read_text()) == transaction:
            result = recover(folder, identifier)
            if result and result.get("rolled_back"):
                atomic_json(state / "failure.json", result)


def command(identifier, request):
    if not isinstance(request, dict):
        raise ValueError("Invalid native request")
    op = request.get("op")
    with locked(identifier) as state:
        folder, dashboard = load_config(state)
        pending = recover(folder, identifier)
        if pending and pending.get("rolled_back"):
            atomic_json(state / "failure.json", pending)
            pending = None
        failure_file = state / "failure.json"
        failure = json.loads(failure_file.read_text()) if failure_file.exists() else {}
        disk = manifest((folder / "manifest.json").read_bytes())["version"]
        if op == "status":
            return {"ok": True, "disk_version": disk, "pending": pending, **failure}
        if op == "install":
            target = request.get("version")
            version(target)
            if pending:
                raise ValueError("Previous update has not been verified")
            if failure.get("rolled_back") == target and request.get("manual") is not True:
                raise ValueError("This release was rolled back; automatic retry disabled")
            with (state / "sync.lock").open("a") as lease:
                try:
                    fcntl.flock(lease, fcntl.LOCK_EX | fcntl.LOCK_NB)
                except BlockingIOError:
                    return {"ok": False, "busy": True, "error": "A Chrome profile is syncing"}
                payload, actual = download(dashboard, target)
                pending = stage_update(folder, identifier, dashboard, payload, actual)
            failure_file.unlink(missing_ok=True)
            return {"ok": True, "disk_version": actual, "pending": pending}
        if op == "confirm":
            if not pending or request.get("version") != pending["target"] or disk != pending["target"]:
                raise ValueError("Unexpected update confirmation")
            stage, backup, journal = transaction_paths(folder, identifier)
            journal.unlink()
            clean_tree(backup)
            clean_tree(stage)
            return {"ok": True, "disk_version": disk}
        if op == "rollback":
            if not pending or request.get("version") != pending["target"]:
                raise ValueError("No matching update to roll back")
            result = recover(folder, identifier, force=True)
            atomic_json(failure_file, result)
            return {"ok": True, **result}
        raise ValueError("Unknown updater operation")


def write_reply(result):
    encoded = json.dumps(result).encode()
    sys.stdout.buffer.write(struct.pack("=I", len(encoded)) + encoded)
    sys.stdout.buffer.flush()


def sync_lease(identifier, request):
    # A shared native process lease protects the same directory even when
    # multiple Chrome profiles have it loaded. Chrome closes the pipe when
    # the worker or browser exits, so abandoned leases cannot persist.
    lease = None
    try:
        with locked(identifier) as state:
            folder, _ = load_config(state)
            pending = recover(folder, identifier)
            disk = manifest((folder / "manifest.json").read_bytes())["version"]
            if pending and not pending.get("rolled_back") or request.get("version") != disk:
                write_reply({"ok": False, "busy": True, "error": "Bridge update or reload pending"})
                return
            lease = (state / "sync.lock").open("a")
            try:
                fcntl.flock(lease, fcntl.LOCK_SH | fcntl.LOCK_NB)
            except BlockingIOError:
                write_reply({"ok": False, "busy": True, "error": "Bridge update in progress"})
                return
        write_reply({"ok": True})
        # No additional commands are accepted on a sync lease connection.
        sys.stdin.buffer.read(1)
    finally:
        if lease is not None:
            lease.close()


def native(identifier):
    try:
        head = sys.stdin.buffer.read(4)
        if len(head) != 4:
            return
        size = struct.unpack("=I", head)[0]
        if not 0 < size <= 8192:
            raise ValueError("Invalid native message size")
        raw = sys.stdin.buffer.read(size)
        if len(raw) != size:
            raise ValueError("Incomplete native message")
        request = json.loads(raw)
        if isinstance(request, dict) and request.get("op") == "sync-begin":
            sync_lease(identifier, request)
            return
        result = command(identifier, request)
    except Exception as exc:
        result = {"ok": False, "error": str(exc)[:400]}
    write_reply(result)


def chrome_host_dir():
    if sys.platform == "darwin":
        return Path.home() / "Library/Application Support/Google/Chrome/NativeMessagingHosts"
    if sys.platform.startswith("linux"):
        return Path(os.environ.get("XDG_CONFIG_HOME") or Path.home() / ".config") / "google-chrome/NativeMessagingHosts"
    raise ValueError("The updater supports Google Chrome on macOS and Linux")


def install(folder, identifier, *, trusted_http_origin=None):
    folder = folder.expanduser().absolute()
    if folder.is_symlink() or not folder.is_dir() or folder == Path.home() or folder == folder.parent:
        raise ValueError("Choose the existing unpacked extension folder")
    m = manifest((folder / "manifest.json").read_bytes())
    dashboard = origin(m["homepage_url"], trusted_http_origin=trusted_http_origin)
    if identifier != extension_id(folder, m):
        raise ValueError("Chrome extension ID does not match the selected directory")
    with locked(identifier) as state:
        config = state / "config.json"
        if config.exists() and load_config(state) != (folder, dashboard):
            raise ValueError("This extension ID is already registered for a different directory")
        registration = {"folder": str(folder), "origin": dashboard}
        if private_lan_http(dashboard):
            registration["trusted_http_origin"] = dashboard
        atomic_json(config, registration)
        helper = ROOT / "bridge_updater.py"
        source = Path(__file__).resolve()
        if source != helper:
            with tempfile.NamedTemporaryFile(dir=ROOT, delete=False) as out:
                out.write(source.read_bytes())
                tmp = Path(out.name)
            tmp.chmod(0o700)
            os.replace(tmp, helper)
        # Use the exact interpreter chosen at installation. No shell expansion.
        launcher = ROOT / "native-host"
        launcher.write_text("#!/bin/sh\nexec " + shlex.quote(sys.executable) + " "
                            + shlex.quote(str(helper)) + ' "$@"\n')
        launcher.chmod(0o700)
        host_dir = chrome_host_dir()
        host_dir.mkdir(parents=True, exist_ok=True)
        host_manifest = host_dir / (HOST + ".json")
        ids = sorted(p.name for p in ROOT.iterdir() if ID_PATTERN.fullmatch(p.name)
                     and (p / "config.json").is_file())
        atomic_json(host_manifest, {"name": HOST, "description": "Reseller Bridge updater",
            "path": str(launcher), "type": "stdio",
            "allowed_origins": ["chrome-extension://" + i + "/" for i in ids]})
        pending = recover(folder, identifier)
        if pending and not pending.get("rolled_back"):
            print("An update is already pending. Reload the existing extension.")
            return
        m = manifest((folder / "manifest.json").read_bytes())
        payload, target = download(dashboard)
        if "nativeMessaging" not in manifest(archive_files(payload)["manifest.json"]).get("permissions", []):
            raise ValueError("This dashboard has not yet deployed the automatic updater release")
        with (state / "sync.lock").open("a") as lease:
            try:
                fcntl.flock(lease, fcntl.LOCK_EX | fcntl.LOCK_NB)
            except BlockingIOError as exc:
                raise ValueError("Finish the current Vinted sync before installing") from exc
            if version(target) > version(m["version"]):
                stage_update(folder, identifier, dashboard, payload, target, bootstrap=True)
            elif "nativeMessaging" not in m.get("permissions", []):
                raise ValueError("Install the current bridge manually before registering the updater")
    print("Updater installed. In chrome://extensions click Reload on the EXISTING bridge once.")
    print("Do not remove the extension. Pairing and settings remain in Chrome.")


def main():
    if len(sys.argv) > 1 and sys.argv[1].startswith("chrome-extension://"):
        identifier = sys.argv[1].removeprefix("chrome-extension://").rstrip("/")
        native(identifier)
        return
    if len(sys.argv) == 3 and sys.argv[1] == "--watchdog":
        watchdog(sys.argv[2])
        return
    parser = argparse.ArgumentParser(description="Install the Chrome bridge updater once")
    parser.add_argument("--extension-dir", type=Path)
    parser.add_argument("--extension-id")
    parser.add_argument("--trust-http-origin", help="Explicitly trust this exact private IPv4 HTTP dashboard, including its port")
    args = parser.parse_args()
    folder = args.extension_dir
    if folder is None:
        raw = input("Existing unpacked extension folder (drag it here or paste its path): ").strip()
        folder = Path(raw.strip("'\"")).expanduser()
        if not folder.is_dir():
            try:
                parts = shlex.split(raw)
                if len(parts) == 1:
                    folder = Path(parts[0]).expanduser()
            except ValueError:
                pass
    identifier = args.extension_id or input("Extension ID from chrome://extensions: ").strip()
    trusted = args.trust_http_origin
    dashboard = manifest((folder / "manifest.json").read_bytes()).get("homepage_url")
    if isinstance(dashboard, str) and private_lan_http(dashboard):
        expected = dashboard.rstrip("/")
        if trusted is None:
            print("This dashboard uses plain HTTP: " + expected)
            print("Automatic executable updates cannot authenticate the server over HTTP.")
            print("Only continue on a private network you trust. A checksum does not prevent network tampering.")
            trusted = input("To trust this exact origin, type " + expected + ": ").strip()
        if trusted != expected:
            parser.error("The trusted HTTP origin must exactly match the installed dashboard, including its port.")
    install(folder, identifier, trusted_http_origin=trusted)


if __name__ == "__main__":
    main()
