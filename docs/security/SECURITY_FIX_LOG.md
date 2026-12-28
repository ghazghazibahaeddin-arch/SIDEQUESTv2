# SIDEQUESTv2 — سجل الإصلاحات الأمنية (`SECURITY_FIX_LOG`)

> **تاريخ التنفيذ:** 2026-12-27  
> **ملاحظة:** لم تُعدَّل أي Migration تاريخية (`0001`–`0021`). جميع تعديلات قاعدة البيانات أُضيفت بشكل تراكمي وآمن لإعادة التشغيل (`idempotent`) في `0022_security_hardening.sql`.

---

## 1. طبقة الحماية الموحدة الجديدة (`src/lib/security/`)

| الملف | المسؤولية | الحالة |
|---|---|---|
| `src/lib/security/types.ts` | أنواع `SecurityAction`, `SecurityResourceKind`, `SecurityActor`, `SecurityResourceRef`, `AuthzDecision`, `SecurityErrorCode`, `toSecurityActor` | `PASS` |
| `src/lib/security/errors.ts` | `SecurityError` + `securityErrorResponse` (`Cache-Control: no-store`, `X-Request-Id`, رسائل منقّاة) | `PASS` |
| `src/lib/security/authorization.ts` | `hasExplicitDeny` + `authorize` فوق `rbac.ts` (`hasOrgPermission`, `isPlatformAdmin`) | `PASS` |
| `src/lib/security/request-context.ts` | `resolveRequestId`, `requireAuthenticatedActor`, `readBoundedRawBody` | `PASS` |
| `src/lib/security/secret-access.ts` | `pickAllowlistedFields` + `redactSensitiveFields` (regex محدّث لدعم camelCase/snake_case/kebab-case) | `PASS` |
| `src/lib/security/webhook-security.ts` | `claimWebhookDeliveryOnce` المدعوم بـ `public.webhook_deliveries` مع fail-closed عند أخطاء DB غير المتوقعة | `PASS` |
| `src/lib/security/audit.ts` | `writeDurableAuditLog` مع تنقية metadata وعدم ابتلاع فشل DB (`SecurityError 503`) | `PASS` |
| `src/lib/security/index.ts` | واجهة تجميع تعيد تصدير الطبقة الجديدة مع المساعدات السلطوية القائمة (`auth`, `rbac`, `rate-limit`, SSRF helpers) | `PASS` |

---

## 2. الإصلاحات الفعلية في الكود وقاعدة البيانات

1. **`src/lib/rbac.ts` — أسبقية الرفض الصريح:**  
   إضافة فحص `deny:*`, `!*`, `deny:<action>`, `!<action>` داخل `hasOrgPermission()` قبل أي منح دور أو صلاحية.
2. **`src/lib/auth.ts` — تقوية الربط والهاش والتدقيق الدائم:**  
   - ترقية hash لاحقة `handle` من `sha1` إلى `sha256`.  
   - اشتراط `accountStatus === 'active'` + شرط `isNull(users.supabaseUserId)` الذري عند ربط بريد Supabase في `getOrCreateUserFromSupabase`.  
   - تحويل تسجيل حدث `SESSION_REVOKED` في `revokeSessionFromRequest` إلى `writeDurableAuditLog`.
3. **`app/api/resources/route.ts` — إغلاق 3 مسارات تصعيد P1 للمشاهدين (`viewer`):**  
   استبدال `scope.orgIds.has(...)` / `manifestScope.orgIds.has(...)` و`scope.orgIds` بـ `canUserActInOrg(..., 'manage_resources')` و`manageableOrgIds` في قراءة manifest، وتقديم benchmark، وتقديم compat test.
4. **`app/api/auth/email/route.ts` — حد معدل موزع:**  
   إضافة `checkEndpointRateLimit` (`auth_email`, `sensitive`, 20 طلب / 60 ثانية لكل IP) قبل استدعاء Supabase Auth.
5. **`app/api/smart-links/qr/route.ts` — حد معدل وعزل SVG:**  
   إضافة `checkEndpointRateLimit` (60/60s) وترويسة `Content-Security-Policy: default-src 'none'; sandbox` على استجابات SVG.
6. **`app/api/integrations/github/webhook/route.ts` — حجم محدود ومنع Replay وتدقيق دائم:**  
   ربط `readBoundedRawBody(1MB)`، إبقاء `event === 'ping'` الموقَّع بلا حالة وبلا طفرة DB قبل deduplication (مع بقاء fail-closed `503` على كل الأحداث المغيِّرة للحالة)، وربط `claimWebhookDeliveryOnce('github', deliveryId, event)` و`writeDurableAuditLog` لأحداث `installation` و`installation_repositories`.
7. **`app/api/integrations/twitch/eventsub/route.ts` — حجم محدود ومعالجة أخطاء موحدة:**  
   ربط `readBoundedRawBody(512KB)` + `securityErrorResponse`.
8. **`app/api/activity/route.ts` — إزالة الفحص الشامل غير المحدود للجداول:**  
   تقييد `resources` و`communities` بـ `visibility = 'public'` مع `.limit()`، وتقييد `users` بـ `inArray(users.id, referencedUserIds).limit(250)`.
9. **`src/lib/fivem-resource.ts:647` — إزالة `innerHTML`:**  
   استبدال `catSelect.innerHTML = '';` بـ `catSelect.replaceChildren();`.
10. **`src/lib/security/secret-access.ts` — إصلاح تنقية مفاتيح camelCase:**  
    إزالة القيد `(?:^|_)` ليطابق `SENSITIVE_KEY_RE` مفاتيح مثل `agentWebhookUrl`, `rawLicenseKey`, `whopAccessToken`, `passwordHash`, `encryptedKeyOnce`, من دون التأثير على `id`, `name`, `keyPrefix`.
11. **`supabase/migrations/0022_security_hardening.sql` (جديدة، إضافية وIdempotent) + `src/db/schema.ts`:**  
    - تثبيت `SET search_path = public` على `public.is_sq_admin()` مع `REVOKE ALL FROM PUBLIC` و`GRANT EXECUTE TO authenticated, service_role`.  
    - إنشاء جدول `public.webhook_deliveries` الخادمي فقط (RLS مفعَّل، مسحوب من `PUBLIC, anon, authenticated`) وإضافته في `src/db/schema.ts` (الإجمالي **99** جدول).  
    - إنشاء `public.is_sq_org_resource_reader(p_org_id, p_user_id)` (`SECURITY DEFINER SET search_path = public`) لاستثناء `'viewer','readonly','read_only','guest','member'`.  
    - تشديد سياسات SELECT على `resources`, `resource_releases`, `compatibility_tests`, `resource_benchmarks`.  
    - تصحيح افتراضي `community_events_read` من `'public'` إلى `'private'`.  
    - إعادة تأكيد `REVOKE ALL FROM PUBLIC, anon, authenticated` على `oauth_nonces`, `blender_upload_grants`, `billing_webhook_events`.  
    - إضافة فهرسي دعم RLS: `idx_org_members_org_user_role` و`idx_community_members_comm_user`.
12. **الاختبارات:**  
    - إنشاء `tests/security-master.test.ts` (9 اختبارات تغطي `AUTHZ-MATRIX-01..04`, `SECRET-ACCESS-01`, `REQUEST-CONTEXT-01`, `WEBHOOK-DEDUP-01`, `FUZZ-BOUNDARY-01`, `REGRESSION-SECURITY-MASTER-01`).  
    - تحديث عدد جداول `pgTable` المتوقع في `tests/staging-infra-hardening.test.mjs:742` من `98` إلى **`99`**.

---

## 3. ملاحظات التراجع (`Rollback Notes`)

- **كود التطبيق:** لا يحتوي تغييرات تكسر واجهة API العامة للمسارات المستقرة؛ يمكن التراجع عن كل ملف منفردًا مع ملاحظة أن `github/webhook` سيواصل قبول `ping` الموقَّع لكن سيفرض `503` على الأحداث المغيِّرة للحالة إن تعذر جدول `webhook_deliveries` بعد تهيئة DB.
- **Migration `0022`:** قابلة لإعادة التشغيل بأمان (`CREATE TABLE IF NOT EXISTS`, `CREATE OR REPLACE FUNCTION`, `DROP POLICY IF EXISTS`)؛ **لم تُطبَّق بعد** على قاعدة Supabase الحية.
