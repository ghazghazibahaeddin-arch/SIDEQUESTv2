import json
import mimetypes
import os
import uuid
import urllib.error
import urllib.parse
import urllib.request
from pathlib import Path

_LOOPBACK_HOSTS = {"127.0.0.1", "localhost", "::1"}
MAX_ASSET_BYTES = 100 * 1024 * 1024
ALLOWED_ASSET_EXTENSIONS = (
    ".blend",
    ".glb",
    ".gltf",
    ".fbx",
    ".obj",
    ".zip",
    ".ydr",
    ".yft",
    ".ytd",
)


def validate_asset_file(file_path: str) -> Path:
    fp = Path(file_path)
    if not fp.exists() or not fp.is_file():
        raise RuntimeError(f"File not found: {file_path}")
    ext = fp.suffix.lower()
    if ext not in ALLOWED_ASSET_EXTENSIONS:
        raise RuntimeError(
            f"Unsupported asset format '{ext or 'none'}'. Allowed: {', '.join(ALLOWED_ASSET_EXTENSIONS)}"
        )
    size = fp.stat().st_size
    if size <= 0 or size > MAX_ASSET_BYTES:
        raise RuntimeError("Asset file must be between 1 byte and 100 MB.")
    return fp


def validate_sidequest_url(url: str) -> str:
    clean = str(url or "").strip()
    parsed = urllib.parse.urlparse(clean)
    if parsed.username or parsed.password:
        raise RuntimeError("URL must not contain embedded credentials.")
    host = (parsed.hostname or "").lower()
    if parsed.scheme == "https" and host:
        return clean
    if parsed.scheme == "http" and host in _LOOPBACK_HOSTS:
        return clean
    raise RuntimeError(f"Unsupported URL scheme or host: {parsed.scheme}://{host}")


def _sanitize_header_token(value: str, fallback: str = "file") -> str:
    cleaned = str(value or "").replace("\r", "").replace("\n", "").replace('"', "").strip()
    return cleaned or fallback


def _sanitize_download_filename(fallback_name: str) -> str:
    raw = str(fallback_name or "").replace("\\", "/")
    base = os.path.basename(raw).strip()
    if not base or base in (".", ".."):
        return "asset.blend"
    safe = "".join(c if (c.isalnum() or c in "._-") else "_" for c in base)
    if not safe or safe in (".", ".."):
        return "asset.blend"
    return safe[:120]


def _json_request(url: str, access_token: str, method: str = "GET", payload: dict | None = None) -> dict:
    safe_url = validate_sidequest_url(url)
    headers = {
        "Authorization": f"Bearer {access_token}",
        "Accept": "application/json",
    }
    data = None
    if payload is not None:
        headers["Content-Type"] = "application/json"
        data = json.dumps(payload).encode("utf-8")

    req = urllib.request.Request(safe_url, data=data, headers=headers, method=method)
    try:
        with urllib.request.urlopen(req, timeout=25) as resp:
            return json.loads(resp.read().decode("utf-8"))
    except urllib.error.HTTPError as err:
        raw = err.read().decode("utf-8", errors="ignore")
        try:
            parsed = json.loads(raw)
            raise RuntimeError(parsed.get("error") or f"HTTP {err.code}")
        except json.JSONDecodeError:
            raise RuntimeError(f"HTTP {err.code}: {raw[:160]}")


def fetch_studio_state(base_url: str, access_token: str) -> dict:
    safe_base = validate_sidequest_url(base_url).rstrip("/")
    return _json_request(f"{safe_base}/api/integrations/blender", access_token, "GET")


def submit_qa_report(base_url: str, access_token: str, project_id: int, qa_summary: dict) -> dict:
    safe_base = validate_sidequest_url(base_url).rstrip("/")
    return _json_request(
        f"{safe_base}/api/integrations/blender",
        access_token,
        "POST",
        {"action": "submit_qa", "assetProjectId": project_id, "qaSummary": qa_summary},
    )


def create_asset_project(
    base_url: str,
    access_token: str,
    name: str,
    asset_type: str = "MLO",
    description: str = "",
    license_name: str = "Custom / Source-Available",
    poly_count: int = 0,
    file_size_mb: float = 0.0,
    organization_id: int | None = None,
) -> dict:
    safe_base = validate_sidequest_url(base_url).rstrip("/")
    payload: dict = {
        "action": "create_project",
        "name": name,
        "assetType": asset_type,
        "description": description,
        "license": license_name,
        "polyCount": poly_count,
        "fileSizeMb": file_size_mb,
    }
    if organization_id is not None and int(organization_id) > 0:
        payload["organizationId"] = int(organization_id)
    return _json_request(
        f"{safe_base}/api/integrations/blender",
        access_token,
        "POST",
        payload,
    )


def submit_asset_for_review(
    base_url: str,
    access_token: str,
    project_id: int,
    version_id: int | None = None,
    comment: str = "",
) -> dict:
    safe_base = validate_sidequest_url(base_url).rstrip("/")
    payload: dict = {
        "action": "submit_for_review",
        "assetProjectId": project_id,
        "comment": comment,
    }
    if version_id is not None:
        payload["versionId"] = version_id
    return _json_request(
        f"{safe_base}/api/integrations/blender",
        access_token,
        "POST",
        payload,
    )


def request_signed_upload_url(base_url: str, access_token: str, project_id: int, version: str) -> str:
    safe_base = validate_sidequest_url(base_url).rstrip("/")
    res = _json_request(
        f"{safe_base}/api/integrations/blender",
        access_token,
        "POST",
        {"action": "request_upload_url", "assetProjectId": project_id, "version": version},
    )
    upload_url = res.get("uploadUrl")
    if not upload_url:
        raise RuntimeError("Server did not return a signed uploadUrl.")
    return validate_sidequest_url(upload_url)


def upload_asset_multipart(
    upload_url: str,
    file_path: str,
    version: str,
    release_notes: str,
    qa_summary: dict,
    progress_cb=None,
) -> dict:
    safe_upload_url = validate_sidequest_url(upload_url)
    fp = validate_asset_file(file_path)

    boundary = f"----SidequestBoundary{uuid.uuid4().hex}"
    safe_filename = _sanitize_header_token(fp.name, "asset.blend")
    mime_type = mimetypes.guess_type(safe_filename)[0] or "application/octet-stream"
    file_bytes = fp.read_bytes()

    parts: list[bytes] = []

    def add_field(name: str, value: str):
        safe_name = _sanitize_header_token(name, "field")
        parts.append(
            (
                f"--{boundary}\r\n"
                f'Content-Disposition: form-data; name="{safe_name}"\r\n\r\n'
                f"{value}\r\n"
            ).encode("utf-8")
        )

    add_field("version", version)
    add_field("releaseNotes", release_notes)
    add_field("qaSummary", json.dumps(qa_summary))
    add_field("source", "blender_extension")

    parts.append(
        (
            f"--{boundary}\r\n"
            f'Content-Disposition: form-data; name="file"; filename="{safe_filename}"\r\n'
            f"Content-Type: {mime_type}\r\n\r\n"
        ).encode("utf-8")
    )
    parts.append(file_bytes)
    parts.append(f"\r\n--{boundary}--\r\n".encode("utf-8"))

    body = b"".join(parts)
    if progress_cb:
        progress_cb(0.35)

    req = urllib.request.Request(
        safe_upload_url,
        data=body,
        headers={
            "Content-Type": f"multipart/form-data; boundary={boundary}",
            "Content-Length": str(len(body)),
        },
        method="POST",
    )
    try:
        with urllib.request.urlopen(req, timeout=120) as resp:
            if progress_cb:
                progress_cb(1.0)
            return json.loads(resp.read().decode("utf-8"))
    except urllib.error.HTTPError as err:
        raw = err.read().decode("utf-8", errors="ignore")
        raise RuntimeError(f"Upload failed (HTTP {err.code}): {raw[:180]}")


def download_asset_file(download_url: str, access_token: str, dest_dir: str, fallback_name: str) -> str:
    safe_url = validate_sidequest_url(download_url)
    dest_root = Path(dest_dir).resolve()
    os.makedirs(dest_root, exist_ok=True)
    safe_name = _sanitize_download_filename(fallback_name)
    target = (dest_root / safe_name).resolve()
    if target.parent != dest_root:
        raise RuntimeError("Invalid download filename path.")

    req = urllib.request.Request(
        safe_url,
        headers={"Authorization": f"Bearer {access_token}"},
        method="GET",
    )
    with urllib.request.urlopen(req, timeout=60) as resp:
        with open(target, "wb") as out:
            while True:
                chunk = resp.read(65536)
                if not chunk:
                    break
                out.write(chunk)
    return str(target)


def create_build_story(
    base_url: str,
    access_token: str,
    project_id: int,
    version_id: int,
    title: str,
    youtube_video_id: str = "",
) -> dict:
    safe_base = validate_sidequest_url(base_url).rstrip("/")
    if int(project_id) <= 0 or int(version_id) <= 0:
        raise RuntimeError("A valid published project and version are required.")
    video_id = str(youtube_video_id or "").strip()
    if video_id and not __import__("re").fullmatch(r"[A-Za-z0-9_-]{11}", video_id):
        raise RuntimeError("Enter a valid 11-character YouTube video ID.")
    return _json_request(
        f"{safe_base}/api/build-stories",
        access_token,
        "POST",
        {
            "assetProjectId": int(project_id),
            "assetVersionId": int(version_id),
            "title": str(title or "").strip()[:140],
            "youtubeVideoId": video_id or None,
        },
    )
