# SIDEQUEST NETWORK — Role-by-Role User Guides (All 17 Platform Roles)

SIDEQUEST NETWORK uses a **single multi-role identity model** backed by PostgreSQL RBAC (`src/lib/rbac.ts`, `src/lib/issue-access.ts`, and `src/types/platform.ts`). A single account can hold multiple operational roles simultaneously, while **global platform governance roles** (`SIDEQUEST Moderator` and `SIDEQUEST Administrator`) can never be self-assigned through `PATCH /api/me` or Settings.

---

## Quick Role Matrix

| Role | Self-Selectable in Settings? | Primary Workspaces | Core Scoped Capabilities |
| :--- | :--- | :--- | :--- |
| `Player` | Yes | Discover, FIXLOOP, Player Pass, Social Hub, Messages | Submit private/public bug reports, track cases via token, vote (`+1`), follow servers/resources, join communities, open support tickets, control credential visibility |
| `Creator` | Yes | Creator Hub, Social Hub, Player Pass | Launch & manage own campaigns, verify/reject entries on own campaigns, create Clip Studio `.srt` projects, post media |
| `Streamer` | Yes | Creator Hub → OBS Bridge / YouTube & Captions | Generate `SQ-XXXX-XXXX` OBS pairing codes, configure live browser overlays, connect YouTube OAuth (`youtube.readonly`), upload `.srt`/`.vtt` transcripts |
| `Community Owner` | Yes | Communities → Settings & Moderation | Create/edit/delete owned communities, approve/reject join requests, appoint/demote moderators, kick/ban/unban members, manage community tickets |
| `Community Moderator` | Yes (scoped per community membership) | Communities → Tickets & Moderation Queue | Update rules/channels/onboarding on assigned communities, handle community tickets, resolve/dismiss scoped moderation reports, kick/ban regular members |
| `Server Owner` | Yes | Server Hub, Organizations, FIXLOOP | Create/delete own FiveM servers, generate/rotate/revoke `sq_srv_*` ingest keys, manage status pages & Discord webhooks, create teams, triage server issues |
| `Server Administrator` | Yes (scoped per organization/server) | Server Hub, FIXLOOP, Tickets | Configure servers belonging to their organization, manage status/resources/Discord webhooks, triage linked server issues and server support tickets |
| `Server Staff` | Yes (scoped per organization/server) | FIXLOOP, Communities → Tickets | Reply to and update support tickets on linked servers, triage server-linked FIXLOOP issues, post internal staff notes |
| `Developer` | Yes | Developer Workbench, FIXLOOP | Register FiveM resources, publish semver releases, log compatibility & `resmon` benchmarks, configure GitHub OAuth sync & escalation, verify developer fixes |
| `Developer Team Member` | Yes (scoped per organization/resource) | Developer Workbench, FIXLOOP | Maintain resources owned by their team organization, publish releases, answer resource support tickets, triage linked resource issues |
| `3D Artist` | Yes | 3D Studio, Organizations | Register MLO/Map/Prop/Vehicle projects, run static QA checks, connect Blender 4.2+ via PKCE, manage private vs public publish approvals |
| `Asset Team Member` | Yes (scoped per organization/asset) | 3D Studio | Collaborate on QA tasks, update QA statuses, and run automated asset QA for studio organization projects |
| `Managed Provider` | Yes | Managed FiveM Ops, Organizations | Register managed customer tenants, bind authorized agent webhooks (`https://`), trigger health checks/backups/maintenance notices |
| `Provider Support Agent` | Yes (scoped per provider organization) | Managed FiveM Ops, Tickets | Operate backup schedules, run authorized agent webhook actions, and respond to tenant operational tickets inside their provider org |
| `Enterprise Organization Owner` | Yes | Organizations, Server Hub, 3D Studio, Managed Ops | Create multi-seat organizations, invite team members across `ORG_TEAM_ROLES`, assign/change/remove member roles, manage enterprise quotas & white-label plans |
| `SIDEQUEST Moderator` | **No** (Platform Security Assigned) | All Moderation Queues, FIXLOOP, Communities | Moderate any community/social report, triage any public or escalated issue, issue participation credentials, inspect audit trails |
| `SIDEQUEST Administrator` | **No** (Platform Security Assigned) | Full Platform Governance | Full governance override across moderation, platform audit logs, event bus, and operational interventions |

---

## 1. Player (`Player`)
- **UI Paths**:
  - **Discover**: `/discover` → search live FiveM servers, resources, creators, and communities (`GET /api/search?q=...`).
  - **Report a Bug**: `/fixloop` → **Report Issue** tab (`POST /api/issues`). Reports default to **Private to Staff**; publishing publicly requires explicit privacy consent. Resource version is optional.
  - **Track Case**: Paste `SQ-XXXX` or private tracking token (`SQT-...` / `trk-...`) in FIXLOOP lookup (`GET /api/issues?token=...`), confirm or reopen fixes (`verify_fix` → `player_confirmed` / `inconclusive`), and post public replies.
  - **Player Pass & Library**: `/profile` (`GET /pass/[slug]`, `PATCH /api/me`) → toggle `Show on Pass` / `Hide from Pass` or `Revoke` on issued participation credentials.
  - **Communities & Tickets**: `/communities` → join public communities, submit join requests for invite-only groups, open support tickets (`create_ticket`).
- **Verification**: Submit a private FIXLOOP report without signing in → copy the returned `trackingToken` → reload `/fixloop?token=<token>` → verify the issue loads and status confirmation updates to `Resolved` or `Reopened`.
- **Troubleshooting**:
  - *"You do not have permission to view this private issue"*: Private reports require the exact `trackingToken` or authentication as the reporter/linked server staff.

---

## 2. Creator (`Creator`)
- **UI Paths**:
  - **Launch Campaign**: **Creator Hub → Launch Campaign** (`POST /api/ecosystem`, `action: 'create_campaign'`).
  - **Manage & Verify Entries**: **Creator Hub → Live Campaigns** → select own campaign → `Close Campaign` / `Reopen Campaign` (`update_campaign_status`) and `Verify` / `Reject` pending entries (`review_submission`). Only the campaign creator or `SIDEQUEST Moderator`/`Administrator` sees review buttons.
  - **Clip Studio**: **Creator Hub → Clip Studio (.srt)** → trim timestamps, author multi-language subtitle cues, save projects to Cloud SQL (`POST/PATCH/DELETE /api/clips`), and export `.srt` files.
- **Verification**: Launch a campaign, submit an entry from another account, verify it as the creator, and confirm `/campaigns/<slug>` displays the verified score in the leaderboard.

---

## 3. Streamer (`Streamer`)
- **UI Paths**:
  - **OBS Studio Bridge**: **Creator Hub → OBS Bridge & Overlay** → click **Generate Pairing Code** (`POST /api/integrations/obs`) → download `sidequest-obs-bridge.zip` (`GET /api/integrations/obs/download`) → run `install-windows.ps1` + `run-bridge.bat` → pair desktop app with OBS WebSocket v5 (`127.0.0.1:4455`) → add `/overlay/obs/<token>` as an OBS Browser Source (`1920x1080`).
  - **YouTube & Captions**: **Creator Hub → YouTube & Captions** → click **Connect YouTube OAuth** (`GET /auth/youtube/connect`) → search connected channel uploads → upload `.srt`/`.vtt` captions (`POST /api/integrations/youtube/transcripts`) for instant timestamp deep links (`?t=XXs`).
- **Troubleshooting**:
  - OBS status stays `Not Configured` or `Disconnected`: Verify OBS Studio WebSocket server is enabled on `127.0.0.1:4455` and live telemetry has arrived within the active heartbeat window (`POST /api/integrations/obs/sync`).
  - YouTube OAuth shows missing env vars: Configure `GOOGLE_YOUTUBE_CLIENT_ID` and `GOOGLE_YOUTUBE_CLIENT_SECRET` on the server and register `/auth/youtube/callback` in Google Cloud Console.

---

## 4. Community Owner (`Community Owner`)
- **UI Paths**:
  - **Create & Configure**: **Communities → Create Community** (`visibility`: `public` / `invite_only` / `private`). Open **Settings & Moderation** inside any owned community to edit title, description, category, language, visibility, rules, and Discord-like channels (`update_community`), or use two-step **Delete Community** (`delete_community`).
  - **Member Roster & Governance**: Inside **Settings & Moderation**, approve/reject pending requests (`approve_member`, `reject_member`), promote/demote members between `member` and `moderator` (`set_member_role`), and `Kick` / `Ban` / `Unban` users (`moderate_member`).
- **Verification**: Switch an owned community to `invite_only`, request membership from a second user, approve the request in **Settings & Moderation**, promote to `moderator`, and confirm the roster count updates.

---

## 5. Community Moderator (`Community Moderator`)
- **Scope**: Requires `role: 'moderator'` or `'admin'` with `status: 'active'` inside that specific community (`community_members` table). Holding the global profile tag `Community Moderator` alone does **not** grant moderation rights over unrelated communities.
- **UI Paths**:
  - **Communities → Settings & Moderation**: Update `rules`, `channels`, and `onboardingConfig` (owner-only fields like `visibility` and `Delete Community` remain locked to the owner).
  - **Moderation Queue & Tickets**: Resolve/dismiss `moderation_reports` linked to that community, kick/ban non-owner members, and respond to/update community support tickets (`reply_ticket`, `update_ticket`).

---

## 6. Server Owner (`Server Owner`)
- **UI Paths**:
  - **Register Server**: **Server Hub → Overview & Status → Add Server** (`POST /api/servers`). Plan quotas apply (`maxServersByPlan`).
  - **FiveM Ingest Integration**: **Server Hub → FiveM /sqreport Resource**:
    1. Generate or rotate a one-time API key (`sq_srv_...`, `regenerate_ingest_key`) and copy immediately (stored as SHA-256 hash). Revoke compromised keys via `revoke_ingest_key`.
    2. Download customized `sidequest-<slug>.zip` (`GET /api/integrations/fivem/download?serverId=<id>`).
    3. Paste the generated `server.cfg` snippet (`set sidequest_server_id`, `set sidequest_endpoint`, `set sidequest_ingest_key`, `ensure sidequest`).
    4. Click **Test Connection** — status shows **Connected** strictly when an active key exists **and** a real FXServer heartbeat arrived within the last **300 seconds** (`< 5m`); older heartbeats show **Stale Heartbeat (>5m)**.
  - **Status Page, Installed Resources, Webhooks, Delete**: Manage server availability, import installed scripts (`batch_add_resources`), configure/test Discord webhooks (`update_server`, `test_discord_webhook`), or delete the server (`delete_server`).
  - **FIXLOOP & Tickets**: Triage reports and support tickets linked to owned servers.

---

## 7. Server Administrator (`Server Administrator`)
- **Scope**: Granted management access over servers owned personally or owned by an organization where the user is an active member (`organization_members` / `organizations.ownerId`).
- **UI Paths**: **Server Hub**, **Organizations**, **FIXLOOP** → edit server status pages, installed resource inventory, Discord webhook notifications, `/sqreport` ingest keys, and server-linked issue triage. (Server deletion remains restricted to the server owner or global administrator.)

---

## 8. Server Staff (`Server Staff`)
- **Scope**: Triage and ticket operations for servers owned by their organization, issues assigned directly to them (`assignedStaffId`), or unlinked public community issues.
- **UI Paths**: **FIXLOOP** (change status/priority/deadline, post `Internal Staff Note` comments on linked server issues, run bulk triage on authorized issues) and **Communities → Support Tickets** (reply and update ticket status for linked servers).

---

## 9. Developer (`Developer`)
- **UI Paths**:
  - **Register Resource & Releases**: **Developer Workbench → Register Resource** (`POST /api/resources` — optionally assign to a team organization). Publish strict SemVer releases (`1.2.3` or `v1.2.3`) under **Releases & Changelogs**.
  - **Compatibility & Performance**: Log verified framework compatibility tests (`add_compat_test`) and `resmon` CPU/tick benchmarks (`add_benchmark`).
  - **GitHub Sync & Issue Escalation**: Connect GitHub OAuth in Settings → link a repository (`Pick from My GitHub`) → sync live releases/issues (`POST /api/integrations/github/sync`) or escalate FIXLOOP reports directly into GitHub Issues (`Create GitHub Issue` / `Sync GitHub State`).
  - **Edit Guides & Tickets**: Edit install/config guides (`update_resource_guides`) and answer resource support tickets.

---

## 10. Developer Team Member (`Developer Team Member`)
- **Scope**: Shared maintainer authority for any FiveM resource linked to an organization (`resources.organizationId`) of which the user is an owner or member.
- **UI Paths**: **Developer Workbench** (edit guides, publish releases, sync GitHub, reply to resource support tickets) and **FIXLOOP** (triage and verify fixes for team-owned resources or issues where `assignedDeveloperId === user.id`).

---

## 11. 3D Artist (`3D Artist`)
- **UI Paths**:
  - **Asset Studio**: **Workspaces → 3D Creator Studio & Map QA** → register MLO/Map/Prop/Vehicle/Texture projects (`create_asset_project`), optionally scoped to a studio organization. Run automated polygon/VRAM/LOD/collision QA (`run_asset_qa`) and manage collaboration checklists (`update_asset_project`).
  - **Blender 4.2+ Extension (`SIDEQUEST CONNECT`)**: Download `sidequest-blender-extension.zip` (`GET /api/integrations/blender/extension-download`) → install in Blender 4.2+ → **Sign In to SIDEQUEST** via browser OAuth 2.0 PKCE (`127.0.0.1` loopback) → run **Static QA Check** inside Blender → upload versioned bundles (defaults to **Private**, requiring explicit **Approve Publish** click in the web UI before public release).

---

## 12. Asset Team Member (`Asset Team Member`)
- **Scope**: Collaborates on 3D asset projects where `asset_projects.organizationId` matches a team organization they belong to.
- **UI Paths**: **Workspaces → 3D Creator Studio & Map QA** → check/uncheck QA collaboration tasks, add new tasks, change QA workflow status (`wip`, `qa_review`, `approved`), and run automated QA checks on studio projects.

---

## 13. Managed Provider (`Managed Provider`)
- **UI Paths**:
  - **Tenant Operations**: **Workspaces → Managed FiveM Ops** → add customer tenants (`create_managed_client`, optionally linked to a provider organization and FiveM server), configure backup schedules, and save authorized agent webhook URLs (`https://...`, SSRF-validated against loopback/RFC1918/metadata IPs).
  - **Live Agent Dispatch**: Run `Health Check`, `Trigger Backup`, or `Maintenance Notice` (`run_managed_operation`), which logs auditable telemetry and dispatches signed-context JSON payloads to the customer's authorized agent endpoint.

---

## 14. Provider Support Agent (`Provider Support Agent`)
- **Scope**: Member of a managed provider organization (`managed_clients.providerOrgId`) or support team.
- **UI Paths**: **Workspaces → Managed FiveM Ops** → view and operate managed tenants belonging to their provider organization (update backup schedules, status, webhook configuration, and execute health check/backup/maintenance dispatches).

---

## 15. Enterprise Organization Owner (`Enterprise Organization Owner`)
- **UI Paths**:
  - **Create Organization**: **Server Hub → Orgs & Teams** → create a new team organization (`create_organization`).
  - **Invite & Manage Team Members**: Invite registered users by `@handle` and assign a team role from `ORG_TEAM_ROLES` (`invite_org_member`), update roles inline (`update_org_member_role`), remove members (`remove_org_member`), or allow non-owners to leave (`leave_organization`).
  - **Enterprise Plan & White-Label**: Upgrade owned organization plan (`free` / `pro` / `enterprise` via `update_org_plan`), unlocking expanded server quotas (`maxServersByPlan`: `free=2`, `pro=10`, `enterprise=50`) and white-label mode.
  - **Cross-Workspace Delegation**: Bind servers, resources, 3D assets, and managed clients to the organization so team members gain immediate scoped access.

---

## 16. SIDEQUEST Moderator (`SIDEQUEST Moderator`)
- **Assignment**: Platform governance role assigned strictly out-of-band / via trusted admin provisioning (`PATCH /api/me` explicitly rejects self-assignment with HTTP 403).
- **UI Paths & Powers**:
  - **Moderation Queue**: **Workspaces → Moderation, Audit & Event Bus** → resolve or dismiss any open community/social moderation report (`review_moderation_report`).
  - **FIXLOOP**: View and triage any private or public FIXLOOP issue, publish cluster workarounds, and post independent fix verifications (`verifierRole: 'independent'`).
  - **Communities & Campaigns**: Step into escalated community moderation, ticket review, campaign review, and issue scoped participation credentials (`issue_credential`).

---

## 17. SIDEQUEST Administrator (`SIDEQUEST Administrator`)
- **Assignment**: Highest platform governance role; never self-assignable via API or profile settings.
- **UI Paths & Powers**: Inherits all `SIDEQUEST Moderator` capabilities plus platform-wide incident oversight, audit log review (`audit_logs`), typed event bus inspection (`platform_events`), and integration/security compliance administration.
