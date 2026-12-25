import base64
import hashlib
import http.server
import json
import os
import platform
import secrets
import threading
import time
import urllib.parse
import urllib.request
import webbrowser
from pathlib import Path

import bpy

from .api_client import validate_sidequest_url


def _get_token_file() -> Path:
    try:
        cfg_dir = Path(bpy.utils.user_resource("CONFIG", path="sidequest_connect", create=True))
    except Exception:
        cfg_dir = Path.home() / ".config" / "sidequest_connect"
    cfg_dir.mkdir(parents=True, exist_ok=True)
    return cfg_dir / "session.json"


def load_saved_session() -> dict:
    fp = _get_token_file()
    if not fp.exists():
        return {}
    try:
        return json.loads(fp.read_text(encoding="utf-8"))
    except Exception:
        return {}


def save_session(data: dict) -> None:
    fp = _get_token_file()
    fp.write_text(json.dumps(data, indent=2), encoding="utf-8")
    try:
        os.chmod(fp, 0o600)
    except Exception:
        pass


def clear_saved_session() -> None:
    fp = _get_token_file()
    if fp.exists():
        try:
            fp.unlink()
        except Exception:
            pass


def generate_pkce_pair() -> tuple[str, str]:
    raw = secrets.token_bytes(48)
    verifier = base64.urlsafe_b64encode(raw).rstrip(b"=").decode("ascii")
    digest = hashlib.sha256(verifier.encode("ascii")).digest()
    challenge = base64.urlsafe_b64encode(digest).rstrip(b"=").decode("ascii")
    return verifier, challenge


def start_pkce_browser_login(
    base_url: str,
    on_complete,
) -> None:
    """Starts an ephemeral loopback HTTP listener on 127.0.0.1 and launches browser PKCE sign-in."""
    clean_base = validate_sidequest_url(base_url).rstrip("/")
    verifier, challenge = generate_pkce_pair()
    state = secrets.token_urlsafe(24)
    result_holder: dict = {"done": False}

    class LoopbackHandler(http.server.BaseHTTPRequestHandler):
        def log_message(self, format, *args):
            return

        def do_GET(self):
            parsed = urllib.parse.urlparse(self.path)
            if parsed.path != "/callback":
                self.send_response(404)
                self.end_headers()
                return
            qs = urllib.parse.parse_qs(parsed.query)
            err = qs.get("error", [None])[0]
            code = qs.get("code", [None])[0]
            ret_state = qs.get("state", [None])[0]

            if err:
                result_holder["error"] = f"Authorization denied: {err}"
                body = "<h2>Authorization cancelled</h2><p>You may close this tab and return to Blender.</p>"
                self.send_response(400)
            elif not code or ret_state != state:
                result_holder["error"] = "Invalid OAuth state or missing code."
                body = "<h2>Invalid OAuth state</h2><p>Please retry from Blender.</p>"
                self.send_response(400)
            else:
                result_holder["code"] = code
                body = "<h2>SIDEQUEST Connected!</h2><p>Return to Blender — your 3D Studio session is now active.</p>"
                self.send_response(200)

            self.send_header("Content-Type", "text/html; charset=utf-8")
            self.end_headers()
            self.wfile.write(body.encode("utf-8"))
            result_holder["done"] = True

    server = http.server.HTTPServer(("127.0.0.1", 0), LoopbackHandler)
    port = server.server_address[1]
    redirect_uri = f"http://127.0.0.1:{port}/callback"
    server.timeout = 180

    auth_params = urllib.parse.urlencode({
        "client_id": "sidequest-blender",
        "redirect_uri": redirect_uri,
        "code_challenge": challenge,
        "code_challenge_method": "S256",
        "state": state,
        "scope": "projects:read assets:write qa:write",
    })
    authorize_url = f"{clean_base}/auth/blender/authorize?{auth_params}"

    def worker():
        try:
            webbrowser.open(authorize_url)
            deadline = time.monotonic() + 180
            while not result_holder["done"]:
                remaining = deadline - time.monotonic()
                if remaining <= 0:
                    result_holder["error"] = "Timed out waiting for browser authorization."
                    break
                server.timeout = min(remaining, 15.0)
                server.handle_request()
            server.server_close()

            if result_holder.get("error"):
                on_complete(False, result_holder["error"], None)
                return

            token_url = f"{clean_base}/api/integrations/blender/oauth/token"
            payload = json.dumps({
                "code": result_holder["code"],
                "code_verifier": verifier,
                "redirect_uri": redirect_uri,
                "blender_version": bpy.app.version_string,
                "machine_label": platform.node() or "Blender Workstation",
            }).encode("utf-8")

            req = urllib.request.Request(
                token_url,
                data=payload,
                headers={"Content-Type": "application/json"},
                method="POST",
            )
            with urllib.request.urlopen(req, timeout=20) as resp:
                token_data = json.loads(resp.read().decode("utf-8"))

            if not token_data.get("access_token"):
                on_complete(False, token_data.get("error", "Missing access_token"), None)
                return

            session = {
                "base_url": clean_base,
                "access_token": token_data["access_token"],
                "user": token_data.get("user") or {},
                "scope": token_data.get("scope", ""),
            }
            save_session(session)
            on_complete(True, None, session)
        except Exception as exc:
            try:
                server.server_close()
            except Exception:
                pass
            on_complete(False, str(exc), None)

    threading.Thread(target=worker, daemon=True).start()


def revoke_remote_session(base_url: str, access_token: str) -> None:
    try:
        safe_base = validate_sidequest_url(base_url).rstrip("/")
        url = f"{safe_base}/api/integrations/blender/oauth/token"
        req = urllib.request.Request(
            url,
            headers={"Authorization": f"Bearer {access_token}"},
            method="DELETE",
        )
        urllib.request.urlopen(req, timeout=10)
    except Exception:
        pass
    finally:
        clear_saved_session()
