# SIDEQUESTv2 — Open Questions Requiring User Evidence

> These questions cannot be answered from inside the `/app/applet` container because they require access to Google AI Studio UI, Google Drive, GitHub Settings, or Production Hosting.

1. **Google Account / Profile (`BLOCKED`):**
   - Were all AI Studio Build sessions performed under a single Google account (`ghazghazibahaeddin@gmail.com`), or were multiple Chrome profiles / Google accounts used?
2. **AI Studio App ID & Code-Tab Export (`BLOCKED`):**
   - What is the exact App/Project URL shown in AI Studio Build when opening SIDEQUESTv2?
   - Can you click **Export / Download as ZIP** from the Code tab and record its SHA-256 checksum so we can compare it against `backups/SIDEQUEST_LOCAL_BASELINE_20261228-1157.zip`?
3. **Google Drive Chat History & Trash (`BLOCKED`):**
   - Does the `Google AI Studio` folder in Google Drive contain chat/project files modified during the missing session dates? Are any related files in **Trash** or **Version history**?
   - Do Browser History URLs still contain the older unique chat/app URL?
4. **GitHub Repository & Binding (`BLOCKED`):**
   - What is the exact GitHub `owner/repository`, default branch, and latest remote commit SHA?
   - In GitHub Settings → Applications → Installed GitHub Apps → **Google AI Studio** → Configure, does the app still have read/write repository access to the intended repo?
   - Does AI Studio's GitHub panel show **Sync/Push**, **Failed to check GitHub sync status**, or only **Create new repository**?
5. **Published Domain & Hosting Revision (`BLOCKED`):**
   - Did your recent Publish target `https://networkofgta.ai.studio`, or a **different** URL?
   - Which Cloud Run revision / deployment ID is currently mapped to `https://networkofgta.ai.studio` (it currently serves build `oS27_mqugPCIlJAqpjETM`)?
   - Are the 6 missing core Production environment variables (`NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY`, `SUPABASE_SECRET_KEY`, `DATABASE_URL`, `SESSION_SECRET`, `INTEGRATION_ENCRYPTION_KEY`) plus `SIDEQUEST_ENV=production` and `DISCORD_PUBLIC_KEY` saved in the **Production** environment (not only Preview/Development)?
6. **`public/assets/aistudio/` Reference Files (`NEEDS_REVIEW`):**
   - `public/assets/aistudio/` contains imported reference files (`Screenshot_20261212-170701_Chrome_9cd2dced.jpg`, `SIDEQUEST_MASTER_REPAIR_PROMPT_V1_1_AR_fd1105eb.md`, and 10 `Writing_*` files). They are excluded from `.dockerignore` but exist inside the workspace. Should they remain there as historical references, or be approved for relocation out of `public/` later? (Nothing was moved or deleted.)
