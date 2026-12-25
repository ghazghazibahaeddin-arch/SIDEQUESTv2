import bpy

from . import auth_pkce
from .operators import get_runtime_cache


class SIDEQUEST_PT_MainPanel(bpy.types.Panel):
    bl_label = "SIDEQUEST CONNECT"
    bl_idname = "SIDEQUEST_PT_main_panel"
    bl_space_type = "VIEW_3D"
    bl_region_type = "UI"
    bl_category = "SIDEQUEST"

    def draw(self, context):
        layout = self.layout
        props = context.scene.sidequest_props
        sess = auth_pkce.load_saved_session()
        cache = get_runtime_cache()

        # 1. Account Connection Box
        box = layout.box()
        if sess.get("access_token"):
            user = sess.get("user") or {}
            box.label(text=f"Connected: @{user.get('handle', 'creator')}", icon="CHECKMARK")
            row = box.row(align=True)
            row.operator("sidequest.refresh_projects", icon="FILE_REFRESH")
            row.operator("sidequest.disconnect_account", text="", icon="UNLINKED")
        else:
            box.label(text="Not Connected", icon="USER")
            box.prop(props, "base_url", text="Server")
            box.operator("sidequest.connect_account", icon="URL")

        box.label(text=cache.get("status_message", ""), icon="INFO")

        # 2. My Projects
        proj_box = layout.box()
        proj_row = proj_box.row(align=True)
        proj_row.label(text="Asset Projects", icon="FILE_FOLDER")
        if sess.get("access_token"):
            proj_row.operator("sidequest.create_project", text="New", icon="ADD")
        projects = cache.get("projects", [])
        if projects:
            proj_box.prop(props, "selected_project_id", text="Project")
            selected = next(
                (p for p in projects if str(p.get("id")) == str(props.selected_project_id)),
                None,
            )
            if selected:
                vis = (selected.get("visibility") or "private").upper()
                rev = selected.get("reviewStatus") or selected.get("status") or "draft"
                proj_box.label(text=f"State: {rev} · {vis} · v{selected.get('currentVersion', '1.0.0')}")
        else:
            proj_box.label(text="Click Refresh or create a new project")

        # 3. Local Asset QA (bpy + bmesh)
        qa_box = layout.box()
        qa_box.label(text="Blender Asset QA (bmesh + bpy)", icon="CHECKBOX_HLT")
        qa_box.operator("sidequest.run_asset_qa", icon="VIEWZOOM")
        last_qa = cache.get("last_qa")
        if last_qa:
            qa_box.label(
                text=f"Tris: {last_qa.get('totalTriangles', 0)} · Meshes: {last_qa.get('meshCount', 0)} · Missing UV: {last_qa.get('meshesMissingUvCount', 0)}"
            )
            qa_box.label(
                text=f"Missing Img: {last_qa.get('missingImagesCount', 0)} · Non-Manifold: {last_qa.get('nonManifoldEdgeCount', 0)} · Loose: {last_qa.get('looseVertexCount', 0)}"
            )
            for err in last_qa.get("errors", [])[:3]:
                qa_box.label(text=f"ERR: {err}", icon="CANCEL")
            for warn in last_qa.get("warnings", [])[:3]:
                qa_box.label(text=f"WARN: {warn}", icon="ERROR")
            for fix in last_qa.get("fixes", [])[:2]:
                qa_box.label(text=f"FIX: {fix}", icon="MODIFIER")

        # 4. Upload, Review & Sync
        act_box = layout.box()
        act_box.label(text="Versioning & Review", icon="EXPORT")
        act_box.operator("sidequest.upload_asset", icon="TRIA_UP")
        act_box.operator("sidequest.submit_for_review", icon="CHECKMARK")
        act_box.operator("sidequest.view_on_sidequest", icon="WORLD")

        versions = cache.get("versions", [])
        if versions:
            assets_box = layout.box()
            assets_box.label(text="Recent Asset Versions", icon="ASSET_MANAGER")
            for v in versions[:5]:
                row = assets_box.row(align=True)
                status_tag = "Public" if (v.get("visibility") == "public" and v.get("publishApproved")) else (v.get("reviewStatus") or "Private")
                row.label(text=f"v{v.get('version')} · {v.get('fileName')} [{status_tag}]")
                op = row.operator("sidequest.download_asset", text="", icon="IMPORT")
                op.version_id = str(v.get("id", ""))
                op.file_name = v.get("fileName", "asset.blend")
                op.download_url = v.get("downloadUrl", "")


CLASSES = (SIDEQUEST_PT_MainPanel,)
