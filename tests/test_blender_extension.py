import sys

sys.dont_write_bytecode = True

import hashlib
import http.server
import importlib.util
import json
import os
import tempfile
import threading
import types
import unittest
from pathlib import Path

EXT_DIR = Path(__file__).resolve().parent.parent / "packages" / "sidequest-blender-extension"


def load_blender_extension_modules():
    """Load extension modules with an explicit mock `bpy` module so unit tests execute real module code without Blender binary."""
    pkg_name = "sidequest_blender_ext"
    if pkg_name not in sys.modules:
        pkg = types.ModuleType(pkg_name)
        pkg.__path__ = [str(EXT_DIR)]
        sys.modules[pkg_name] = pkg

    # Construct minimal bpy mock for bpy.data / bpy.context / bpy.path / bpy.utils / bpy.app
    bpy_mock = types.ModuleType("bpy")

    class VecScale:
        def __init__(self, vals):
            self._v = vals

        def __iter__(self):
            return iter(self._v)

    mesh_obj = types.SimpleNamespace(
        name="TestMesh",
        type="MESH",
        scale=VecScale((1.0, 1.0, 2.0)),  # intentional unapplied scale warning
        rotation_euler=(0.0, 0.0, 0.0),
        data=types.SimpleNamespace(
            vertices=[0, 1, 2, 3],
            polygons=[types.SimpleNamespace(vertices=[0, 1, 2, 3, 4])],  # intentional ngon
            uv_layers=[],  # intentional missing UV layer error
        ),
    )
    img_missing = types.SimpleNamespace(
        name="missing_tex",
        source="FILE",
        size=(1500, 1000),  # intentional non-POT warning
        packed_file=None,
        filepath="/nonexistent/missing_tex.png",
    )

    bpy_mock.data = types.SimpleNamespace(
        objects=[mesh_obj],
        images=[img_missing],
        libraries=[],
        materials=[object()],
        filepath="",
    )
    bpy_mock.context = types.SimpleNamespace(
        scene=types.SimpleNamespace(
            unit_settings=types.SimpleNamespace(system="METRIC"),
            render=types.SimpleNamespace(fps=60),
        )
    )
    bpy_mock.path = types.SimpleNamespace(abspath=lambda p: p)
    bpy_mock.app = types.SimpleNamespace(version_string="4.2.0")
    tmp_cfg = tempfile.mkdtemp(prefix="sq_blender_cfg_")
    bpy_mock.utils = types.SimpleNamespace(user_resource=lambda *_args, **_kw: tmp_cfg)
    sys.modules["bpy"] = bpy_mock

    loaded = {}
    for mod in ("api_client", "auth_pkce", "qa_inspector"):
        spec = importlib.util.spec_from_file_location(f"{pkg_name}.{mod}", EXT_DIR / f"{mod}.py")
        module = importlib.util.module_from_spec(spec)
        sys.modules[f"{pkg_name}.{mod}"] = module
        spec.loader.exec_module(module)
        loaded[mod] = module

    return loaded, tmp_cfg


class BlenderExtensionTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.mods, cls.tmp_cfg = load_blender_extension_modules()

    def test_pkce_s256_pair_matches_rfc7636(self):
        auth_pkce = self.mods["auth_pkce"]
        verifier, challenge = auth_pkce.generate_pkce_pair()
        self.assertGreaterEqual(len(verifier), 43)
        expected = hashlib.sha256(verifier.encode("ascii")).digest()
        import base64

        expected_b64 = base64.urlsafe_b64encode(expected).rstrip(b"=").decode("ascii")
        self.assertEqual(challenge, expected_b64)

    def test_validate_sidequest_url_policy(self):
        api_client = self.mods["api_client"]
        self.assertEqual(
            api_client.validate_sidequest_url("https://networkofgta.ai.studio"),
            "https://networkofgta.ai.studio",
        )
        self.assertEqual(
            api_client.validate_sidequest_url("http://127.0.0.1:3000"),
            "http://127.0.0.1:3000",
        )
        with self.assertRaises(RuntimeError):
            api_client.validate_sidequest_url("http://evil.example.com")
        with self.assertRaises(RuntimeError):
            api_client.validate_sidequest_url("https://user:pass@networkofgta.ai.studio")

    def test_static_blender_qa_counts_errors_warnings_and_fixes(self):
        qa = self.mods["qa_inspector"].run_static_blender_qa()
        self.assertEqual(qa["inspectionKind"], "static_blender_bpy")
        self.assertEqual(qa["meshCount"], 1)
        self.assertEqual(qa["totalVertices"], 4)
        self.assertEqual(qa["totalFaces"], 1)
        self.assertEqual(qa["totalTriangles"], 3)
        self.assertEqual(qa["maxTextureResolution"], 1500)
        self.assertEqual(qa["missingImagesCount"], 1)
        self.assertEqual(qa["unappliedScaleCount"], 1)
        self.assertEqual(qa["meshesMissingUvCount"], 1)
        self.assertEqual(qa["ngonFaceCount"], 1)
        self.assertFalse(qa["passedQa"])
        self.assertTrue(any("missing external texture" in e for e in qa["errors"]))
        self.assertTrue(any("without a UV map" in e for e in qa["errors"]))
        self.assertTrue(any("unapplied scale" in w for w in qa["warnings"]))
        self.assertTrue(any("Non-power-of-two" in w for w in qa["warnings"]))
        self.assertTrue(len(qa["fixes"]) >= 3)

    def test_multipart_upload_and_download_sanitization_against_local_http(self):
        api_client = self.mods["api_client"]
        received = {}

        class MockHandler(http.server.BaseHTTPRequestHandler):
            def log_message(self, format, *args):
                return

            def do_POST(self):
                length = int(self.headers.get("Content-Length", "0"))
                body = self.rfile.read(length)
                received["content_type"] = self.headers.get("Content-Type", "")
                received["body"] = body
                self.send_response(201)
                self.send_header("Content-Type", "application/json")
                self.end_headers()
                if received["content_type"].startswith("application/json"):
                    parsed = json.loads(body.decode("utf-8"))
                    received["json_action"] = parsed.get("action")
                    self.wfile.write(json.dumps({"ok": True, "project": {"id": 42, "name": parsed.get("name", "")}}).encode())
                    return
                self.wfile.write(json.dumps({"ok": True, "sha256": hashlib.sha256(b"BLEND_DATA").hexdigest()}).encode())

            def do_GET(self):
                received["auth"] = self.headers.get("Authorization")
                self.send_response(200)
                self.send_header("Content-Type", "application/octet-stream")
                self.end_headers()
                self.wfile.write(b"BLEND_DATA_DOWNLOADED")

        server = http.server.HTTPServer(("127.0.0.1", 0), MockHandler)
        port = server.server_address[1]
        t = threading.Thread(target=server.serve_forever, daemon=True)
        t.start()
        try:
            created = api_client.create_asset_project(
                f"http://127.0.0.1:{port}",
                "sq_bld_test",
                "Test MLO Project",
                "MLO",
                "Interior test",
                "MIT",
                1200,
                2.5,
            )
            self.assertEqual(created["project"]["id"], 42)
            self.assertEqual(received["json_action"], "create_project")

            review_res = api_client.submit_asset_for_review(
                f"http://127.0.0.1:{port}",
                "sq_bld_test",
                42,
                comment="QA verified",
            )
            self.assertTrue(review_res["ok"])
            self.assertEqual(received["json_action"], "submit_for_review")

            with tempfile.TemporaryDirectory() as tmpdir:
                blend_file = Path(tmpdir) / "vinewood_mlo.blend"
                blend_file.write_bytes(b"BLEND_DATA")
                upload_res = api_client.upload_asset_multipart(
                    f"http://127.0.0.1:{port}/api/integrations/blender/upload",
                    str(blend_file),
                    "1.0.0",
                    "Test release",
                    {"meshCount": 1},
                )
                self.assertTrue(upload_res["ok"])
                self.assertIn(b'filename="vinewood_mlo.blend"', received["body"])
                self.assertIn(b"BLEND_DATA", received["body"])

                dl_path = api_client.download_asset_file(
                    f"http://127.0.0.1:{port}/api/integrations/blender/download/1",
                    "sq_blnd_test",
                    tmpdir,
                    "../../etc/passwd",
                )
                self.assertEqual(Path(dl_path).parent.resolve(), Path(tmpdir).resolve())
                self.assertEqual(Path(dl_path).name, "passwd")
                self.assertEqual(Path(dl_path).read_bytes(), b"BLEND_DATA_DOWNLOADED")
                self.assertEqual(received["auth"], "Bearer sq_blnd_test")
        finally:
            server.shutdown()
            server.server_close()

    def test_supported_asset_formats_match_server_allowlist(self):
        api_client = self.mods["api_client"]
        expected = {".blend", ".glb", ".gltf", ".fbx", ".obj", ".zip", ".ydr", ".yft", ".ytd"}
        self.assertEqual(set(api_client.ALLOWED_ASSET_EXTENSIONS), expected)

        with tempfile.TemporaryDirectory() as tmpdir:
            for ext in expected:
                p = Path(tmpdir) / f"sample{ext}"
                p.write_bytes(b"TEST")
                self.assertEqual(api_client.validate_asset_file(str(p)), p)

            bad = Path(tmpdir) / "payload.exe"
            bad.write_bytes(b"MZ")
            with self.assertRaises(RuntimeError):
                api_client.validate_asset_file(str(bad))


if __name__ == "__main__":
    unittest.main(verbosity=2)
