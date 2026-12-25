import os
import bpy

try:
    import bmesh
except ImportError:
    bmesh = None


def _is_power_of_two(value: int) -> bool:
    return value > 0 and (value & (value - 1)) == 0


def run_static_blender_qa() -> dict:
    """
    Genuine local Blender 4.2+ inspection using bpy.data and bmesh.
    Inspects meshes, polygon/triangle budgets, non-manifold topology, loose vertices,
    zero-area faces, n-gons, UV layer presence & bounds, textures (missing/POT/res),
    linked libraries, transforms, and file size.
    Does not claim runtime FiveM/GTA engine validation.
    """
    mesh_objects = [obj for obj in bpy.data.objects if obj.type == "MESH"]
    total_vertices = 0
    total_faces = 0
    total_triangles = 0
    unapplied_scale_objects: list[str] = []
    unapplied_rotation_objects: list[str] = []
    meshes_missing_uv: list[str] = []
    non_manifold_edge_count = 0
    loose_vertex_count = 0
    zero_area_face_count = 0
    ngon_face_count = 0
    out_of_bounds_uv_count = 0
    checked_bmesh_topology = False

    for obj in mesh_objects:
        mesh = obj.data
        verts = getattr(mesh, "vertices", [])
        polys = getattr(mesh, "polygons", [])
        total_vertices += len(verts)
        total_faces += len(polys)
        for poly in polys:
            v_count = len(poly.vertices)
            total_triangles += max(1, v_count - 2)
            if v_count > 4:
                ngon_face_count += 1

        sx, sy, sz = obj.scale
        if abs(sx - 1.0) > 0.001 or abs(sy - 1.0) > 0.001 or abs(sz - 1.0) > 0.001:
            unapplied_scale_objects.append(obj.name)

        rot = getattr(obj, "rotation_euler", None)
        if rot is not None:
            try:
                if abs(rot[0]) > 0.001 or abs(rot[1]) > 0.001 or abs(rot[2]) > 0.001:
                    unapplied_rotation_objects.append(obj.name)
            except Exception:
                pass

        uv_layers = getattr(mesh, "uv_layers", None)
        if len(polys) > 0 and uv_layers is not None and len(uv_layers) == 0:
            meshes_missing_uv.append(obj.name)

        if bmesh is not None and hasattr(mesh, "loops"):
            bm = bmesh.new()
            try:
                bm.from_mesh(mesh)
                checked_bmesh_topology = True
                for edge in bm.edges:
                    if not edge.is_manifold:
                        non_manifold_edge_count += 1
                for vert in bm.verts:
                    if len(vert.link_edges) == 0:
                        loose_vertex_count += 1
                for face in bm.faces:
                    if face.calc_area() <= 1e-6:
                        zero_area_face_count += 1
                uv_layer = bm.loops.layers.uv.active
                if uv_layer is not None:
                    for face in bm.faces:
                        for loop in face.loops:
                            u, v = loop[uv_layer].uv
                            if u < -0.05 or u > 1.05 or v < -0.05 or v > 1.05:
                                out_of_bounds_uv_count += 1
            finally:
                bm.free()

    missing_images: list[str] = []
    non_pot_images: list[str] = []
    oversized_4k_images: list[str] = []
    oversized_2k_images: list[str] = []
    max_tex_dim = 0
    checked_image_count = 0

    for img in bpy.data.images:
        if getattr(img, "source", "") == "GENERATED":
            continue
        checked_image_count += 1
        img_name = getattr(img, "name", "") or getattr(img, "filepath", "texture")
        img_size = getattr(img, "size", (0, 0))
        w = int(img_size[0]) if len(img_size) >= 1 else 0
        h = int(img_size[1]) if len(img_size) >= 2 else 0
        max_tex_dim = max(max_tex_dim, w, h)
        if w > 0 and h > 0:
            if not _is_power_of_two(w) or not _is_power_of_two(h):
                non_pot_images.append(f"{img_name} ({w}x{h})")
            if w > 4096 or h > 4096:
                oversized_4k_images.append(f"{img_name} ({w}x{h})")
            elif w > 2048 or h > 2048:
                oversized_2k_images.append(f"{img_name} ({w}x{h})")
        if not getattr(img, "packed_file", None) and getattr(img, "filepath", ""):
            abs_path = bpy.path.abspath(img.filepath)
            if not os.path.exists(abs_path):
                missing_images.append(img.filepath)

    missing_libraries: list[str] = []
    for lib in bpy.data.libraries:
        abs_lib = bpy.path.abspath(lib.filepath)
        if not os.path.exists(abs_lib):
            missing_libraries.append(lib.filepath)

    blend_path = bpy.data.filepath
    blend_size_mb = 0.0
    if blend_path and os.path.exists(blend_path):
        blend_size_mb = round(os.path.getsize(blend_path) / (1024 * 1024), 2)

    scene = bpy.context.scene
    errors: list[str] = []
    warnings: list[str] = []
    passed: list[str] = []
    fixes: list[str] = []

    if len(mesh_objects) == 0:
        errors.append("No MESH objects detected in the active Blender scene.")
        fixes.append("Add or unhide at least one MESH object before exporting or publishing.")
    else:
        passed.append(f"{len(mesh_objects)} mesh object(s) inspected ({total_triangles} triangles)")

    if missing_images:
        errors.append(f"{len(missing_images)} missing external texture(s): {', '.join(missing_images[:3])}")
        fixes.append("Open File -> External Data -> Find Missing Files or Pack Resources into the .blend file.")
    elif checked_image_count > 0:
        passed.append(f"All {checked_image_count} texture image path(s) resolved")

    if missing_libraries:
        errors.append(f"{len(missing_libraries)} missing linked .blend library file(s)")
        fixes.append("Relink broken library references under Outliner -> Blender File -> Libraries.")
    else:
        passed.append("Zero broken linked library references")

    if meshes_missing_uv:
        errors.append(f"{len(meshes_missing_uv)} mesh(es) have geometry without a UV map: {', '.join(meshes_missing_uv[:3])}")
        fixes.append("Select affected meshes -> Edit Mode -> Select All -> UV -> Smart UV Project.")
    elif mesh_objects:
        passed.append("All inspected mesh objects have at least one UV map")

    if oversized_4k_images:
        errors.append(f"Texture dimension exceeds 4096px limit: {', '.join(oversized_4k_images[:3])}")
        fixes.append("Downscale textures above 4096px to 2048x2048 or 1024x1024 for FiveM YTD streaming budgets.")
    elif oversized_2k_images:
        warnings.append(f"Texture(s) above 2048px may bloat FiveM YTD memory: {', '.join(oversized_2k_images[:3])}")
        fixes.append("Consider 1024x1024 or 2048x2048 diffuse/normal maps unless hero asset.")
    elif max_tex_dim > 0:
        passed.append(f"Texture dimensions within <=2048px FiveM budget (max {max_tex_dim}px)")

    if non_pot_images:
        warnings.append(f"Non-power-of-two texture dimensions detected: {', '.join(non_pot_images[:3])}")
        fixes.append("Resize textures to power-of-two dimensions (512, 1024, 2048, 4096) for mipmap/DXT compression.")
    elif checked_image_count > 0:
        passed.append("All textures use power-of-two dimensions")

    if blend_size_mb > 100.0:
        errors.append(f".blend file size ({blend_size_mb} MB) exceeds the 100 MB SIDEQUEST upload cap.")
        fixes.append("Purge unused data-blocks (File -> Clean Up -> Purge Unused Data-Blocks) or pack smaller textures.")
    elif blend_path:
        passed.append(f"Saved file size {blend_size_mb} MB is within the 100 MB upload limit")
    else:
        warnings.append("Active .blend scene is unsaved on disk")
        fixes.append("Save your .blend file (Ctrl+S) before uploading or running final size checks.")

    if unapplied_scale_objects:
        warnings.append(f"{len(unapplied_scale_objects)} mesh(es) with unapplied scale")
        fixes.append("Select affected object(s) in Object Mode and press Ctrl+A -> Apply Scale.")
    elif mesh_objects:
        passed.append("Object scales are normalized (1, 1, 1)")

    if unapplied_rotation_objects:
        warnings.append(f"{len(unapplied_rotation_objects)} mesh(es) with non-zero object rotation")
        fixes.append("Apply object transforms with Ctrl+A -> Apply Rotation before GTA/FiveM export.")

    if total_triangles > 250000:
        warnings.append(f"High triangle count ({total_triangles}) — verify LOD0-LOD2 decimation")
        fixes.append("Add Decimate LOD tiers or optimize high-poly sub-meshes under 120k-250k tris.")
    elif total_triangles > 0:
        passed.append(f"Triangle budget healthy ({total_triangles} tris)")

    if ngon_face_count > 0:
        warnings.append(f"{ngon_face_count} n-gon face(s) (>4 vertices) — triangulate before game export")
        fixes.append("Apply Triangulate modifier or Ctrl+T in Edit Mode before exporting .ydr/.glb/.fbx.")

    if checked_bmesh_topology:
        if non_manifold_edge_count > 0:
            warnings.append(f"{non_manifold_edge_count} non-manifold edge(s) detected across scene meshes")
            fixes.append("In Edit Mode use Select -> Select All by Trait -> Non Manifold and weld/close geometry.")
        if loose_vertex_count > 0:
            warnings.append(f"{loose_vertex_count} loose vertex/vertices with zero connected edges")
            fixes.append("Run Edit Mode -> Mesh -> Clean Up -> Delete Loose to strip orphaned vertices.")
        if zero_area_face_count > 0:
            warnings.append(f"{zero_area_face_count} degenerate zero-area face(s) detected")
            fixes.append("Run Edit Mode -> Mesh -> Clean Up -> Degenerate Dissolve.")
        if out_of_bounds_uv_count > 0:
            warnings.append(f"{out_of_bounds_uv_count} UV loop(s) outside [0..1] tile space")
            fixes.append("Pack UV islands cleanly inside the [0, 1] UV square if tiling is unintentional.")
        if non_manifold_edge_count == 0 and loose_vertex_count == 0 and zero_area_face_count == 0:
            passed.append("bmesh topology check passed (0 loose verts, 0 zero-area faces, manifold edges)")

    blender_ver = getattr(getattr(bpy, "app", None), "version_string", "4.2.0")

    return {
        "inspectionKind": "static_blender_bpy",
        "blenderVersion": blender_ver,
        "checkedBmeshTopology": checked_bmesh_topology,
        "passedQa": len(errors) == 0,
        "blendFileSaved": bool(blend_path),
        "blendFileName": os.path.basename(blend_path) if blend_path else "unsaved.blend",
        "blendFileSizeMb": blend_size_mb,
        "objectCount": len(bpy.data.objects),
        "meshCount": len(mesh_objects),
        "materialCount": len(bpy.data.materials),
        "imageCount": len(bpy.data.images),
        "totalVertices": total_vertices,
        "totalFaces": total_faces,
        "totalTriangles": total_triangles,
        "maxTextureResolution": max_tex_dim,
        "missingImagesCount": len(missing_images),
        "missingImages": missing_images[:10],
        "missingLibrariesCount": len(missing_libraries),
        "missingLibraries": missing_libraries[:10],
        "unappliedScaleCount": len(unapplied_scale_objects),
        "unappliedRotationCount": len(unapplied_rotation_objects),
        "meshesMissingUvCount": len(meshes_missing_uv),
        "nonManifoldEdgeCount": non_manifold_edge_count,
        "looseVertexCount": loose_vertex_count,
        "zeroAreaFaceCount": zero_area_face_count,
        "ngonFaceCount": ngon_face_count,
        "outOfBoundsUvCount": out_of_bounds_uv_count,
        "nonPowerOfTwoImages": non_pot_images[:10],
        "unitSystem": scene.unit_settings.system if scene else "METRIC",
        "fps": scene.render.fps if scene else 24,
        "errors": errors,
        "warnings": warnings,
        "passed": passed,
        "fixes": fixes,
    }
