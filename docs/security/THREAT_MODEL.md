# SIDEQUESTv2 — نموذج التهديدات (`THREAT_MODEL`)

> **الإصدار:** 2026-12-27  
> **الغرض:** تحديد الأصول الحساسة، الجهات المهاجمة، حدود الثقة، نقاط الدخول، وتدفقات البيانات الحرجة في منصة `SIDEQUESTv2`.

---

## 1. الأصول الحساسة (`Assets`)

1. **هويات المستخدمين وجلساتهم:** `users`, `auth_sessions`, `session_revocations`, `oauth_accounts`, `oauth_nonces`, كوكيز Supabase PKCE وJWTs.
2. **الفوترة والاستحقاقات والتراخيص:** `billing_customers`, `billing_subscriptions`, `billing_orders`, `billing_invoices`, `billing_webhook_events`, `user_entitlements`, `workspace_quota_ledger`, `dev_product_licenses`, `dev_product_license_keys` (مفاتيح `SQDEV-*`).
3. **الأسرار ومفاتيح التكامل:** `SESSION_SECRET`, `INTEGRATION_ENCRYPTION_KEY`, `DEV_LICENSE_SIGNING_SECRET`, `GITHUB_APP_PRIVATE_KEY`, `GITHUB_WEBHOOK_SECRET`, `WHOP_WEBHOOK_SECRET`, مفاتيح OAuth، `ingestKey`, `agentWebhookUrl`, `bridgeTokenHash`.
4. **موارد وبيانات المستأجرين (`Multi-Tenant`):** `organizations`, `organization_members`, `resources`, `resource_releases`, `servers`, `server_agent_deployments`, `communities`, `community_events`, `messages`, ملفات Blender/FiveM الخاصة في Supabase Storage.
5. **سجل التدقيق ومنع الإعادة:** `audit_logs`, `webhook_deliveries` (`0022`), `rate_limit_counters`.

---

## 2. الجهات المهاجمة (`Threat Actors`)

- **مهاجم مجهول (Unauthenticated):** يستهدف نقاط `/api/*` العامة، محاولات حقن/XSS/SSRF/DoS، استخراج أسرار من `/api/health*` أو `/api/bootstrap` أو `/api/billing/catalog`، وتزوير Webhooks.
- **مستخدم مسجَّل عادي (Standard / Free User):** يحاول الوصول الأفقي (`IDOR`) لموارد/خوادم/فواتير مستأجر آخر، أو تلاعب الأسعار/الخطط/الاستحقاقات من المتصفح، أو استغلال تصعيد الصلاحيات.
- **عضو منظمة محدود الصلاحيات (`viewer`/`readonly`/`guest`/`member`):** يحاول قراءة manifests خاصة/مدفوعة أو تقديم benchmarks/compat tests أو إدارة الأعضاء والفوترة (أُغلق في `app/api/resources/route.ts` و`0022`).
- **مستخدم/مالك معزول أو محظور (`accountStatus != 'active'`):** يحاول استخدام جلسة قديمة أو ربط بريد Supabase لتجاوز الحظر (محمي في `verifyBearerUser` و`getOrCreateUserFromSupabase`).
- **مصدر خارجي أو Webhook معاد الإرسال (`Replay`):** إعادة بث أحداث GitHub / Twitch / Whop / Discord أو تجاوز حجم raw body.

---

## 3. حدود الثقة (`Trust Boundaries`)

1. **المتصفح ↔ Next.js App Router (`/api/*`, `/auth/*`):** لا يُوثق بأي دور أو سعر أو `orgId` أو `ownerId` قادم من العميل؛ يجب التحقق من الجلسة + التفويض (`authorize`/`canUserActInOrg`) + التحقق من المدخلات.
2. **خادم Next.js ↔ Supabase PostgreSQL / Auth / Storage:** تمر عبر `DATABASE_URL` و`service_role` من جهة الخادم؛ وتعتمد جداول RLS (`99/99`) على دوال `SECURITY DEFINER` مثبتة المسار (`0022`: `SET search_path = public`).
3. **مزودو الطرف الثالث ↔ مسارات Webhooks/OAuth:** التحقق عبر HMAC من raw body المحدود الحجم (`readBoundedRawBody`)، ومنع Replay (`claimWebhookDeliveryOnce` + `webhook_deliveries`)، وPKCE/nonce أحادي الاستخدام في OAuth.
4. **الخادم ↔ الأجهزة الخارجية (`Managed Agent`, `OBS Bridge`, `Blender Extension`, `FiveM`):** حدود loopback في OBS Bridge، وتشفير AES-256-GCM لبيانات الاعتماد، وتحقق HMAC/TTL/tenant-allowlist في Managed Agent، وPKCE S256 + تحقق magic-bytes في Blender.

---

## 4. نقاط الدخول الرئيسية (`Entry Points`)

- **87 معالج مسار** تحت `app/**/route.ts` (مفهرسة بالكامل في `docs/security/SECURITY_CONTROL_MATRIX.csv`).
- **مسارات المصادقة وOAuth:** `/api/auth/email`, `/auth/supabase/start`, `/auth/supabase/callback`, `/auth/[provider]/callback`, `/auth/youtube/callback`, `/api/oauth/[provider]/url`, `/api/oauth/logout`.
- **مسارات الفوترة والتجارة:** `/api/billing`, `/api/billing/catalog`, `/api/billing/reconcile`, `/api/billing/upgrade-request`, `/api/billing/webhook/whop`, `/api/commerce/resources/*`, `/api/dev-products/*`.
- **مسارات الـ Webhooks:** `/api/integrations/github/webhook`, `/api/integrations/twitch/eventsub`, `/api/integrations/discord/webhook`, `/api/billing/webhook/whop`.
- **مسارات الموارد والعمليات:** `/api/resources`, `/api/resources/upload`, `/api/resources/download/[releaseId]`, `/api/servers`, `/api/activity`, `/api/smart-links/qr`, `/api/admin`, `/api/admin/commerce`, `/api/me`.

---

## 5. تدفقات البيانات الحساسة (`Critical Data Flows`)

1. **شراء خطة / حزمة وتفعيل الاستحقاق:**  
   `Client POST /api/billing or /api/dev-products/checkout` → تجاهل أي سعر/عملة/خطة مزورة من العميل → إنشاء Checkout في Whop عبر السيرفر → `POST /api/billing/webhook/whop` (تحقق HMAC على raw body + idempotency عبر `billing_webhook_events`) → تحديث `billing_subscriptions`/`user_entitlements`/`dev_product_licenses` → قراءة محمية للمفتاح عبر `licenses/reveal`.
2. **معالجة GitHub Release / Installation Webhook:**  
   `POST /api/integrations/github/webhook` → `readBoundedRawBody(1MB)` → تحقق `X-Hub-Signature-256` → إن كان `ping` يعود `200` بلا حالة → `claimWebhookDeliveryOnce('github', deliveryId, event)` → `writeDurableAuditLog` لأحداث التثبيت أو تحديث الإصدارات/المشكلات.
3. **قراءة أو تعديل مورد منظمة:**  
   `Request` → `verifyBearerUser` → `resolveResourceAccessScope` → `canUserActInOrg(..., 'manage_resources')` (يدعم أسبقية الرفض الصريح في `rbac.ts`) → استعلام Drizzle محدد النطاق + طبقة RLS في DB (`is_sq_org_resource_reader` بعد تطبيق `0022`).
4. **إلغاء جلسة / تسجيل الخروج / حذف الحساب:**  
   `Request` → `revokeSessionFromRequest` → `writeDurableAuditLog` (يفشل مغلقًا `503` عند فشل DB) → وفي `DELETE /api/me` تنفيذ التنظيف داخل معاملة DB مع مسح الأدوار والاعتماديات عند anonymization.
