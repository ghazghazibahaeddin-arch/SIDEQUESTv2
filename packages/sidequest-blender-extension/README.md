# SIDEQUEST CONNECT — Blender 4.2+ Extension

Official **SIDEQUEST NETWORK** extension for Blender **4.2 LTS** and newer (`blender_manifest.toml` schema v1.0.0).

## Supported Upload & Export Formats
Validated identically by the extension client, SIDEQUEST upload API, and web Studio uploader (max 100 MB):
- **Scene & Standard 3D Interchange**: `.blend`, `.glb`, `.gltf`, `.fbx`, `.obj` (direct export from Blender or saved file upload)
- **Packaged / FiveM RAGE Assets**: `.zip`, `.ydr`, `.yft`, `.ytd` (uploaded via `Local File` selector)

## Installation in Blender 4.2+
1. Download `sidequest-blender-extension.zip` from **SIDEQUEST → 3D Studio**.
2. Open Blender 4.2+ → `Edit → Preferences → Get Extensions` (or `Add-ons → Install from Disk...`).
3. Choose `sidequest-blender-extension.zip` and enable **SIDEQUEST CONNECT**.
4. Press `N` in the **3D Viewport** and open the **SIDEQUEST** tab.

## Features & Security Guarantees
- **PKCE OAuth (`S256`)**: Browser-based Authorization Code + PKCE (`127.0.0.1` loopback listener). No server secrets or passwords are stored in the extension.
- **Project Creation & Sync**: Create private asset projects directly in Blender and sync versions, review states, and signed downloads with SIDEQUEST 3D Studio.
- **Local `bmesh` + `bpy` Asset QA**: Inspects mesh topology (non-manifold edges, loose vertices, zero-area faces, n-gons), triangle budgets, UV layer presence & bounds, textures (missing paths, power-of-two dimensions, `>2048px`/`>4096px`), missing linked libraries, unapplied transforms, and `.blend` size limits, returning `errors`, `warnings`, `passed`, and actionable `fixes`.
- **Private-First Upload & Review Lifecycle**: Every upload starts **Private** (`reviewStatus = draft`, `publishApproved = false`). Assets only become **Public** after team/reviewer approval inside SIDEQUEST 3D Studio.
