import bpy
from bpy.props import EnumProperty, PointerProperty, StringProperty

from . import operators, panels

bl_info = {
    "name": "SIDEQUEST CONNECT",
    "author": "SIDEQUEST NETWORK",
    "version": (1, 0, 0),
    "blender": (4, 2, 0),
    "location": "View3D > Sidebar > SIDEQUEST",
    "description": "PKCE authentication, static bpy asset QA, and versioned asset upload/download for SIDEQUEST 3D Studio",
    "category": "Import-Export",
}


class SidequestSceneProperties(bpy.types.PropertyGroup):
    base_url: StringProperty(
        name="SIDEQUEST URL",
        default="",
        description="Your SIDEQUEST NETWORK base URL (e.g. https://your-instance or http://127.0.0.1:3000)",
    )
    selected_project_id: EnumProperty(
        name="Project",
        items=lambda self, context: operators._refresh_enum_items(context.scene if context else None),
    )


def register():
    bpy.utils.register_class(SidequestSceneProperties)
    bpy.types.Scene.sidequest_props = PointerProperty(type=SidequestSceneProperties)
    for cls in operators.CLASSES:
        bpy.utils.register_class(cls)
    for cls in panels.CLASSES:
        bpy.utils.register_class(cls)


def unregister():
    for cls in reversed(panels.CLASSES):
        bpy.utils.unregister_class(cls)
    for cls in reversed(operators.CLASSES):
        bpy.utils.unregister_class(cls)
    if hasattr(bpy.types.Scene, "sidequest_props"):
        del bpy.types.Scene.sidequest_props
    bpy.utils.unregister_class(SidequestSceneProperties)
