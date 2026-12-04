"""Windows user-scoped encryption for local Socialboss secrets."""

import base64
import ctypes
import json
import os
import sys
import tempfile
from pathlib import Path


def dpapi(data: bytes, *, decrypt: bool = False) -> bytes:
    from ctypes import wintypes

    class Blob(ctypes.Structure):
        _fields_ = [("size", wintypes.DWORD), ("data", ctypes.c_void_p)]

    crypt = ctypes.WinDLL("crypt32", use_last_error=True)
    kernel = ctypes.WinDLL("kernel32", use_last_error=True)
    transform = crypt.CryptUnprotectData if decrypt else crypt.CryptProtectData
    transform.argtypes = [ctypes.POINTER(Blob), ctypes.c_void_p, ctypes.c_void_p,
                          ctypes.c_void_p, ctypes.c_void_p, wintypes.DWORD, ctypes.POINTER(Blob)]
    transform.restype = wintypes.BOOL
    kernel.LocalFree.argtypes = [ctypes.c_void_p]
    kernel.LocalFree.restype = ctypes.c_void_p
    buffer = ctypes.create_string_buffer(data)
    source = Blob(len(data), ctypes.cast(buffer, ctypes.c_void_p))
    output = Blob()
    if not transform(ctypes.byref(source), None, None, None, None, 1, ctypes.byref(output)):
        raise ctypes.WinError(ctypes.get_last_error())
    try:
        return ctypes.string_at(output.data, output.size)
    finally:
        kernel.LocalFree(output.data)


def read_json(file: Path):
    data = json.loads(file.read_text(encoding="utf-8-sig"))
    if isinstance(data, dict) and "windowsDpapi" in data:
        if sys.platform != "win32" or data.get("version") != 1:
            raise ValueError("Unsupported protected file")
        data = json.loads(dpapi(base64.b64decode(data["windowsDpapi"], validate=True), decrypt=True))
        return data, True
    return data, False


def write_json(file: Path, data):
    if sys.platform == "win32":
        protected = dpapi(json.dumps(data, ensure_ascii=True).encode("utf-8"))
        data = {"version": 1, "windowsDpapi": base64.b64encode(protected).decode("ascii")}
    file.parent.mkdir(parents=True, exist_ok=True)
    temporary = None
    try:
        with tempfile.NamedTemporaryFile(
            mode="w", encoding="utf-8", dir=file.parent, prefix=".session-", suffix=".tmp",
            delete=False,
        ) as handle:
            temporary = Path(handle.name)
            os.chmod(temporary, 0o600)
            json.dump(data, handle)
            handle.flush()
            os.fsync(handle.fileno())
        os.replace(temporary, file)
    finally:
        if temporary:
            temporary.unlink(missing_ok=True)


def main():
    operation, filename, *args = sys.argv[1:]
    file = Path(filename)
    try:
        if operation == "write":
            write_json(file, json.load(sys.stdin))
            return
        try:
            data, protected = read_json(file)
        except FileNotFoundError:
            print("null")
            return
        if operation == "account":
            name, domain = args
            if not isinstance(data.get("cookies"), list) or not isinstance(data.get("origins"), list):
                raise ValueError("Invalid browser session")
            if not protected and sys.platform == "win32":
                write_json(file, data)
            expiries = [
                cookie["expires"] for cookie in data["cookies"]
                if isinstance(cookie, dict) and cookie.get("name") == name and cookie.get("value")
                and isinstance(cookie.get("domain"), str)
                and (cookie["domain"] == domain or cookie["domain"].endswith("." + domain))
                and type(cookie.get("expires")) in (int, float)
            ]
            print(json.dumps(expiries, allow_nan=False))
        elif operation == "read":
            if not protected and sys.platform == "win32":
                write_json(file, data)
            print(json.dumps(data))
        else:
            raise ValueError("Unknown storage operation")
    except (OSError, ValueError, TypeError, AttributeError, KeyError):
        # Never print plaintext or a parser error that might contain secrets.
        sys.exit(1)


if __name__ == "__main__":
    main()
