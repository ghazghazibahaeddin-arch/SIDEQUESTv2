import json
import os
import tempfile
import webbrowser

import bpy
from bpy.props import StringProperty

from . import api_client, auth_pkce, qa_inspector

_RUNTIME_CACHE = {
    "projects": [],
    "versions": [],
    "last_qa": None,
    "status_message": "Ready",
    "upload_progress": 0.0,
}


def get_runtime_cache() -> dict:
    return _RUNTIME_CACHE


def _parse_project_id(raw_value: object) -> int:
    try:
        parsed = int(str(raw_value or "0"))
        return parsed if parsed > 0 else 0
    except (TypeError, ValueError):
        return 0


_ENUM_ITEMS_REF: list[tuple[str, str, str]] = []


def _refresh_enum_items(scene):
    global _ENUM_ITEMS_REF
    items = []
    for proj in _RUNTIME_CACHE["projects"]:
        items.append((str(proj["id"]), f"{proj['name']} (v{proj.get('currentVersion', '1.0.0')})", proj.get("assetType", "")))
    if not items:
        items.append(("0", "No Projects Loaded — Click Refresh", ""))
    _ENUM_ITEMS_REF = items
    return _ENUM_ITEMS_REF


class SIDEQUEST_OT_ConnectAccount(bpy.types.Operator):
    bl_idname = "sidequest.connect_account"
    bl_label = "Connect Account"
    bl_description = "Sign in to SIDEQUEST via browser PKCE (S256)"

    def execute(self, context):
        props = context.scene.sidequest_props
        _RUNTIME_CACHE["status_message"] = "Waiting for browser authorization..."

        def on_done(ok, err, session):
            if ok and session:
                _RUNTIME_CACHE["status_message"] = f"Connected as @{session.get('user', {}).get('handle', 'creator')}"
                try:
                    data = api_client.fetch_studio_state(session["base_url"], session["access_token"])
                    _RUNTIME_CACHE["projects"] = data.get("projects", [])
                    _RUNTIME_CACHE["versions"] = data.get("versions", [])
                except Exception as exc:
                    _RUNTIME_CACHE["status_message"] = f"Connected, sync error: {exc}"
            else:
                _RUNTIME_CACHE["status_message"] = f"Auth error: {err or 'cancelled'}"

        try:
            api_client.validate_sidequest_url(props.base_url)
            auth_pkce.start_pkce_browser_login(props.base_url, on_done)
        except Exception as exc:
            _RUNTIME_CACHE["status_message"] = f"Connect failed: {exc}"
            self.report({"ERROR"}, str(exc))
            return {"CANCELLED"}
        self.report({"INFO"}, "Opened SIDEQUEST PKCE login in your browser.")
        return {"FINISHED"}


class SIDEQUEST_OT_DisconnectAccount(bpy.types.Operator):
    bl_idname = "sidequest.disconnect_account"
    bl_label = "Disconnect Account"
    bl_description = "Revoke Blender session token and sign out"

    def execute(self, context):
        sess = auth_pkce.load_saved_session()
        if sess.get("access_token"):
            auth_pkce.revoke_remote_session(sess.get("base_url") or context.scene.sidequest_props.base_url, sess["access_token"])
        else:
            auth_pkce.clear_saved_session()
        _RUNTIME_CACHE["projects"] = []
        _RUNTIME_CACHE["versions"] = []
        _RUNTIME_CACHE["status_message"] = "Disconnected"
        self.report({"INFO"}, "Disconnected from SIDEQUEST.")
        return {"FINISHED"}


class SIDEQUEST_OT_RefreshProjects(bpy.types.Operator):
    bl_idname = "sidequest.refresh_projects"
    bl_label = "Refresh Projects & Assets"
    bl_description = "Fetch latest 3D Studio projects and uploaded asset versions"

    def execute(self, context):
        sess = auth_pkce.load_saved_session()
        if not sess.get("access_token"):
            self.report({"ERROR"}, "Connect your SIDEQUEST account first.")
            return {"CANCELLED"}
        try:
            data = api_client.fetch_studio_state(sess["base_url"], sess["access_token"])
            _RUNTIME_CACHE["projects"] = data.get("projects", [])
            _RUNTIME_CACHE["versions"] = data.get("versions", [])
            _RUNTIME_CACHE["status_message"] = f"Synced {len(_RUNTIME_CACHE['projects'])} project(s)"
            self.report({"INFO"}, _RUNTIME_CACHE["status_message"])
            return {"FINISHED"}
        except Exception as exc:
            _RUNTIME_CACHE["status_message"] = f"Sync error: {exc}"
            self.report({"ERROR"}, str(exc))
            return {"CANCELLED"}


class SIDEQUEST_OT_CreateProject(bpy.types.Operator):
    bl_idname = "sidequest.create_project"
    bl_label = "New Asset Project"
    bl_description = "Create a new private 3D asset project in your SIDEQUEST Studio"

    name: StringProperty(name="Project Name", default="")
    asset_type: bpy.props.EnumProperty(
        name="Asset Type",
        items=[
            ("MLO", "MLO Interior", "FiveM MLO / Interior"),
            ("Prop", "3D Prop / Pack", "Modular props and furniture"),
            ("Vehicle", "Vehicle", "FiveM / GTA V vehicle model"),
            ("Map", "Map / Environment", "Exterior map or world edit"),
            ("Texture", "Texture / YTD", "Material and YTD texture pack"),
        ],
        default="MLO",
    )
    description: StringProperty(name="Description", default="")
    license_name: StringProperty(name="License", default="Custom / Source-Available")

    def invoke(self, context, event):
        sess = auth_pkce.load_saved_session()
        if not sess.get("access_token"):
            self.report({"ERROR"}, "Connect your SIDEQUEST account first.")
            return {"CANCELLED"}
        return context.window_manager.invoke_props_dialog(self, width=420)

    def draw(self, context):
        layout = self.layout
        layout.prop(self, "name")
        layout.prop(self, "asset_type")
        layout.prop(self, "description")
        layout.prop(self, "license_name")

    def execute(self, context):
        sess = auth_pkce.load_saved_session()
        if not sess.get("access_token"):
            self.report({"ERROR"}, "Connect your SIDEQUEST account first.")
            return {"CANCELLED"}
        clean_name = (self.name or "").strip()
        if len(clean_name) < 2:
            self.report({"ERROR"}, "Project name must be at least 2 characters.")
            return {"CANCELLED"}
        try:
            qa = _RUNTIME_CACHE.get("last_qa") or {}
            res = api_client.create_asset_project(
                sess["base_url"],
                sess["access_token"],
                clean_name,
                self.asset_type,
                self.description,
                self.license_name,
                int(qa.get("totalTriangles", 0) or 0),
                float(qa.get("blendFileSizeMb", 0) or 0),
            )
            created = res.get("project")
            data = api_client.fetch_studio_state(sess["base_url"], sess["access_token"])
            _RUNTIME_CACHE["projects"] = data.get("projects", [])
            _RUNTIME_CACHE["versions"] = data.get("versions", [])
            if created and created.get("id"):
                new_id = str(created["id"])
                if any(str(p.get("id")) == new_id for p in _RUNTIME_CACHE["projects"]):
                    try:
                        context.scene.sidequest_props.selected_project_id = new_id
                    except TypeError:
                        pass
            _RUNTIME_CACHE["status_message"] = f"Created private project '{clean_name}'"
            self.report({"INFO"}, _RUNTIME_CACHE["status_message"])
            return {"FINISHED"}
        except Exception as exc:
            _RUNTIME_CACHE["status_message"] = f"Create failed: {exc}"
            self.report({"ERROR"}, str(exc))
            return {"CANCELLED"}


class SIDEQUEST_OT_RunAssetQA(bpy.types.Operator):
    bl_idname = "sidequest.run_asset_qa"
    bl_label = "Run Asset QA"
    bl_description = "Run real bmesh/UV/texture/size QA locally in Blender and sync report to SIDEQUEST"

    def execute(self, context):
        qa = qa_inspector.run_static_blender_qa()
        _RUNTIME_CACHE["last_qa"] = qa
        err_count = len(qa.get("errors", []))
        warn_count = len(qa.get("warnings", []))
        _RUNTIME_CACHE["status_message"] = (
            f"QA: {qa['totalTriangles']} tris · {err_count} error(s) · {warn_count} warning(s)"
        )

        sess = auth_pkce.load_saved_session()
        proj_id = _parse_project_id(context.scene.sidequest_props.selected_project_id)
        if sess.get("access_token") and proj_id > 0:
            try:
                api_client.submit_qa_report(sess["base_url"], sess["access_token"], proj_id, qa)
                self.report({"INFO"}, f"Blender QA synced ({err_count} errors, {warn_count} warnings).")
                return {"FINISHED"}
            except Exception as exc:
                self.report({"WARNING"}, f"QA ran locally; sync failed: {exc}")
                return {"FINISHED"}

        self.report({"INFO"}, _RUNTIME_CACHE["status_message"])
        return {"FINISHED"}


class SIDEQUEST_OT_SubmitForReview(bpy.types.Operator):
    bl_idname = "sidequest.submit_for_review"
    bl_label = "Submit For Review"
    bl_description = "Submit the selected project's uploaded version into Team Review before Public publishing"

    comment: StringProperty(name="Review Note", default="Ready for QA & asset team review")

    def invoke(self, context, event):
        sess = auth_pkce.load_saved_session()
        if not sess.get("access_token"):
            self.report({"ERROR"}, "Connect your SIDEQUEST account first.")
            return {"CANCELLED"}
        proj_id = _parse_project_id(context.scene.sidequest_props.selected_project_id)
        if proj_id <= 0:
            self.report({"ERROR"}, "Select a SIDEQUEST project first.")
            return {"CANCELLED"}
        return context.window_manager.invoke_props_dialog(self, width=420)

    def execute(self, context):
        sess = auth_pkce.load_saved_session()
        proj_id = _parse_project_id(context.scene.sidequest_props.selected_project_id)
        if not sess.get("access_token") or proj_id <= 0:
            self.report({"ERROR"}, "Missing session or project.")
            return {"CANCELLED"}
        try:
            api_client.submit_asset_for_review(
                sess["base_url"], sess["access_token"], proj_id, comment=self.comment
            )
            data = api_client.fetch_studio_state(sess["base_url"], sess["access_token"])
            _RUNTIME_CACHE["projects"] = data.get("projects", [])
            _RUNTIME_CACHE["versions"] = data.get("versions", [])
            _RUNTIME_CACHE["status_message"] = "Submitted asset project to Review queue"
            self.report({"INFO"}, _RUNTIME_CACHE["status_message"])
            return {"FINISHED"}
        except Exception as exc:
            _RUNTIME_CACHE["status_message"] = f"Submit failed: {exc}"
            self.report({"ERROR"}, str(exc))
            return {"CANCELLED"}


class SIDEQUEST_OT_UploadAsset(bpy.types.Operator):
    bl_idname = "sidequest.upload_asset"
    bl_label = "Upload Asset"
    bl_description = "Upload .blend, exported 3D mesh, or packaged FiveM asset to SIDEQUEST (Private until approved)"

    version: StringProperty(name="Version", default="1.0.0")
    release_notes: StringProperty(name="Release Notes", default="")
    export_format: bpy.props.EnumProperty(
        name="Upload Format",
        items=[
            ("BLEND", "Current Saved .blend File", "Save and upload the active .blend file"),
            ("GLB", "Export & Upload .glb", "Export scene to binary glTF (.glb) and upload"),
            ("GLTF", "Export & Upload .gltf", "Export scene to embedded glTF JSON (.gltf) and upload"),
            ("FBX", "Export & Upload .fbx", "Export scene to Kaydara FBX (.fbx) and upload"),
            ("OBJ", "Export & Upload .obj", "Export scene to Wavefront OBJ (.obj) and upload"),
            (
                "LOCAL_FILE",
                "Local File (.zip/.ydr/.yft/.ytd/etc.)",
                "Pick an existing .blend, .glb, .gltf, .fbx, .obj, .zip, .ydr, .yft, or .ytd file",
            ),
        ],
        default="BLEND",
    )
    filepath: StringProperty(
        name="Local Asset File",
        subtype="FILE_PATH",
        default="",
        description="Path to an existing .blend, .glb, .gltf, .fbx, .obj, .zip, .ydr, .yft, or .ytd asset",
    )

    def invoke(self, context, event):
        sess = auth_pkce.load_saved_session()
        if not sess.get("access_token"):
            self.report({"ERROR"}, "Connect your SIDEQUEST account first.")
            return {"CANCELLED"}
        proj_id = _parse_project_id(context.scene.sidequest_props.selected_project_id)
        if proj_id <= 0:
            self.report({"ERROR"}, "Select a SIDEQUEST project first (click Refresh).")
            return {"CANCELLED"}
        return context.window_manager.invoke_props_dialog(self, width=460)

    def draw(self, context):
        layout = self.layout
        layout.label(text="Explicit Upload Consent", icon="EXPORT")
        layout.label(text="Uploads remain PRIVATE until approved in SIDEQUEST 3D Studio.")
        layout.label(text="Supported: .blend .glb .gltf .fbx .obj .zip .ydr .yft .ytd")
        layout.prop(self, "export_format")
        if self.export_format == "LOCAL_FILE":
            layout.prop(self, "filepath")
        layout.prop(self, "version")
        layout.prop(self, "release_notes")

    def execute(self, context):
        sess = auth_pkce.load_saved_session()
        proj_id = _parse_project_id(context.scene.sidequest_props.selected_project_id)
        if not sess.get("access_token") or proj_id <= 0:
            self.report({"ERROR"}, "Missing session or project selection.")
            return {"CANCELLED"}

        upload_path = ""
        temp_created = False
        try:
            if self.export_format == "GLB":
                fd, tmp_path = tempfile.mkstemp(suffix=".glb", prefix="sidequest_")
                os.close(fd)
                bpy.ops.export_scene.gltf(filepath=tmp_path, export_format="GLB")
                upload_path = tmp_path
                temp_created = True
            elif self.export_format == "GLTF":
                fd, tmp_path = tempfile.mkstemp(suffix=".gltf", prefix="sidequest_")
                os.close(fd)
                bpy.ops.export_scene.gltf(filepath=tmp_path, export_format="GLTF_EMBEDDED")
                upload_path = tmp_path
                temp_created = True
            elif self.export_format == "FBX":
                fd, tmp_path = tempfile.mkstemp(suffix=".fbx", prefix="sidequest_")
                os.close(fd)
                bpy.ops.export_scene.fbx(filepath=tmp_path)
                upload_path = tmp_path
                temp_created = True
            elif self.export_format == "OBJ":
                fd, tmp_path = tempfile.mkstemp(suffix=".obj", prefix="sidequest_")
                os.close(fd)
                if hasattr(bpy.ops.wm, "obj_export"):
                    bpy.ops.wm.obj_export(filepath=tmp_path)
                else:
                    bpy.ops.export_scene.obj(filepath=tmp_path)
                upload_path = tmp_path
                temp_created = True
            elif self.export_format == "LOCAL_FILE":
                resolved_local = bpy.path.abspath(self.filepath or "").strip()
                if not resolved_local:
                    self.report({"ERROR"}, "Select a local asset file before uploading.")
                    return {"CANCELLED"}
                upload_path = str(api_client.validate_asset_file(resolved_local))
            else:
                if not bpy.data.filepath or not os.path.exists(bpy.data.filepath):
                    self.report({"ERROR"}, "Save your .blend file before uploading, or choose another export format.")
                    return {"CANCELLED"}
                bpy.ops.wm.save_mainfile()
                upload_path = bpy.data.filepath

            api_client.validate_asset_file(upload_path)
            qa = _RUNTIME_CACHE.get("last_qa") or qa_inspector.run_static_blender_qa()
            signed_url = api_client.request_signed_upload_url(
                sess["base_url"], sess["access_token"], proj_id, self.version
            )

            def on_prog(val):
                _RUNTIME_CACHE["upload_progress"] = val

            res = api_client.upload_asset_multipart(
                signed_url,
                upload_path,
                self.version,
                self.release_notes,
                qa,
                progress_cb=on_prog,
            )
            _RUNTIME_CACHE["status_message"] = f"Uploaded v{self.version} ({res.get('version', {}).get('fileName', '')})"
            data = api_client.fetch_studio_state(sess["base_url"], sess["access_token"])
            _RUNTIME_CACHE["projects"] = data.get("projects", [])
            _RUNTIME_CACHE["versions"] = data.get("versions", [])
            self.report({"INFO"}, _RUNTIME_CACHE["status_message"])
            return {"FINISHED"}
        except Exception as exc:
            _RUNTIME_CACHE["status_message"] = f"Upload failed: {exc}"
            self.report({"ERROR"}, str(exc))
            return {"CANCELLED"}
        finally:
            if temp_created and upload_path and os.path.exists(upload_path):
                try:
                    os.remove(upload_path)
                except Exception:
                    pass


class SIDEQUEST_OT_DownloadAsset(bpy.types.Operator):
    bl_idname = "sidequest.download_asset"
    bl_label = "Download Selected Asset"
    bl_description = "Download an uploaded asset version into a local folder"

    version_id: StringProperty(default="")
    file_name: StringProperty(default="asset.blend")
    download_url: StringProperty(default="")

    def execute(self, context):
        sess = auth_pkce.load_saved_session()
        if not sess.get("access_token") or not self.download_url:
            self.report({"ERROR"}, "Missing session or download URL.")
            return {"CANCELLED"}
        try:
            dest_dir = os.path.join(bpy.utils.user_resource("DATAFILES"), "sidequest_downloads")
            out_path = api_client.download_asset_file(
                self.download_url, sess["access_token"], dest_dir, self.file_name
            )
            _RUNTIME_CACHE["status_message"] = f"Saved to {out_path}"
            self.report({"INFO"}, f"Downloaded to {out_path}")
            return {"FINISHED"}
        except Exception as exc:
            self.report({"ERROR"}, str(exc))
            return {"CANCELLED"}


class SIDEQUEST_OT_ViewOnSidequest(bpy.types.Operator):
    bl_idname = "sidequest.view_on_sidequest"
    bl_label = "View on SIDEQUEST"
    bl_description = "Open your SIDEQUEST 3D Studio workspace in the browser"

    def execute(self, context):
        sess = auth_pkce.load_saved_session()
        try:
            base = api_client.validate_sidequest_url(
                sess.get("base_url") or context.scene.sidequest_props.base_url
            ).rstrip("/")
        except Exception as exc:
            self.report({"ERROR"}, str(exc))
            return {"CANCELLED"}
        webbrowser.open(f"{base}/?tab=workspace")
        return {"FINISHED"}


CLASSES = (
    SIDEQUEST_OT_ConnectAccount,
    SIDEQUEST_OT_DisconnectAccount,
    SIDEQUEST_OT_RefreshProjects,
    SIDEQUEST_OT_CreateProject,
    SIDEQUEST_OT_RunAssetQA,
    SIDEQUEST_OT_SubmitForReview,
    SIDEQUEST_OT_UploadAsset,
    SIDEQUEST_OT_DownloadAsset,
    SIDEQUEST_OT_ViewOnSidequest,
)
