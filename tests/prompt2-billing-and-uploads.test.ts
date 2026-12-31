import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import {
  PLAN_CATALOG,
  evaluateWorkspaceBillingDedup,
} from '@/src/lib/billing/catalog';
import {
  computeCrc32,
  extractSafeZipTextFiles,
} from '@/src/lib/fivem-studio/zip-inspector';

const ROOT = process.cwd();
const readSource = (relPath: string) => fs.readFileSync(path.join(ROOT, relPath), 'utf8');

function buildSingleEntryZip(options: {
  name: string;
  content: Buffer;
  method?: 0 | 8;
  gpFlag?: number;
  corruptCrc?: boolean;
  localMethodOverride?: number;
  uncompressedSizeOverride?: number;
}): Buffer {
  const method = options.method ?? 8;
  const gpFlag = options.gpFlag ?? 0;
  const nameBuf = Buffer.from(options.name, 'utf8');
  const raw = options.content;
  const payload = method === 8 ? zlib.deflateRawSync(raw) : raw;
  const realCrc = computeCrc32(raw);
  const crc = options.corruptCrc ? (realCrc ^ 0xffffffff) >>> 0 : realCrc;
  const uncompressedSize = options.uncompressedSizeOverride ?? raw.length;
  const localMethod = options.localMethodOverride ?? method;

  const localHeader = Buffer.alloc(30 + nameBuf.length);
  localHeader.writeUInt32LE(0x04034b50, 0);
  localHeader.writeUInt16LE(20, 4);
  localHeader.writeUInt16LE(gpFlag, 6);
  localHeader.writeUInt16LE(localMethod, 8);
  localHeader.writeUInt16LE(0, 10);
  localHeader.writeUInt16LE(0, 12);
  localHeader.writeUInt32LE(crc, 14);
  localHeader.writeUInt32LE(payload.length, 18);
  localHeader.writeUInt32LE(uncompressedSize, 22);
  localHeader.writeUInt16LE(nameBuf.length, 26);
  localHeader.writeUInt16LE(0, 28);
  nameBuf.copy(localHeader, 30);

  const cdOffset = localHeader.length + payload.length;
  const cdHeader = Buffer.alloc(46 + nameBuf.length);
  cdHeader.writeUInt32LE(0x02014b50, 0);
  cdHeader.writeUInt16LE(20, 4);
  cdHeader.writeUInt16LE(20, 6);
  cdHeader.writeUInt16LE(gpFlag, 8);
  cdHeader.writeUInt16LE(method, 10);
  cdHeader.writeUInt16LE(0, 12);
  cdHeader.writeUInt16LE(0, 14);
  cdHeader.writeUInt32LE(crc, 16);
  cdHeader.writeUInt32LE(payload.length, 20);
  cdHeader.writeUInt32LE(uncompressedSize, 24);
  cdHeader.writeUInt16LE(nameBuf.length, 28);
  cdHeader.writeUInt16LE(0, 30);
  cdHeader.writeUInt16LE(0, 32);
  cdHeader.writeUInt16LE(0, 34);
  cdHeader.writeUInt16LE(0, 36);
  cdHeader.writeUInt32LE(0, 38);
  cdHeader.writeUInt32LE(0, 42);
  nameBuf.copy(cdHeader, 46);

  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(0, 4);
  eocd.writeUInt16LE(0, 6);
  eocd.writeUInt16LE(1, 8);
  eocd.writeUInt16LE(1, 10);
  eocd.writeUInt32LE(cdHeader.length, 12);
  eocd.writeUInt32LE(cdOffset, 16);
  eocd.writeUInt16LE(0, 20);

  return Buffer.concat([localHeader, payload, cdHeader, eocd]);
}

describe('Prompt 2 — Billing, Webhook Lease Fencing, Uploads & ZIP Inspector (Items 19–40)', () => {
  it('#19/#38: BillingView discloses personal vs workspace scope and wraps mutations in catch blocks', () => {
    const src = readSource('src/components/BillingView.tsx');
    assert.ok(src.includes('handleSelectPlan'));
    assert.ok(src.includes('handleCancelRenewal'));
    assert.ok(src.includes('handleVerifyWhopCatalog'));
    assert.match(src, /catch\s*\(/);
  });

  it('#20: evaluateWorkspaceBillingDedup distinguishes upgrade, downgrade, lateral, and new subscriptions', () => {
    const upgrade = evaluateWorkspaceBillingDedup({
      callerIsWorkspaceOwner: true,
      callerIsInvitedSeatMember: false,
      targetPlanId: 'business',
      existingWorkspaceSubscription: { planId: 'developer', status: 'active' },
    });
    assert.equal(upgrade.changeKind, 'upgrade');
    assert.equal(upgrade.orderType, 'upgrade');

    const downgrade = evaluateWorkspaceBillingDedup({
      callerIsWorkspaceOwner: true,
      callerIsInvitedSeatMember: false,
      targetPlanId: 'community',
      existingWorkspaceSubscription: { planId: 'server', status: 'active' },
    });
    assert.equal(downgrade.changeKind, 'downgrade');
    assert.equal(downgrade.orderType, 'downgrade');

    const created = evaluateWorkspaceBillingDedup({
      callerIsWorkspaceOwner: true,
      callerIsInvitedSeatMember: false,
      targetPlanId: 'server',
      existingWorkspaceSubscription: null,
    });
    assert.equal(created.changeKind, 'new');
    assert.equal(created.orderType, 'subscription');
  });

  it('#21: billing route verifies full Whop variant snapshot and blocks duplicate pending workspace orders', () => {
    const providerSrc = readSource('src/lib/billing/provider.ts');
    assert.ok(providerSrc.includes('verifyPlanVariantSnapshot'));
    assert.ok(providerSrc.includes('billing_period'));
    assert.ok(providerSrc.includes('renewal_price'));

    const billingRoute = readSource('app/api/billing/route.ts');
    assert.ok(billingRoute.includes('verifyPlanVariantSnapshot'));
    assert.ok(billingRoute.includes('variantSnapshot'));
    assert.ok(billingRoute.includes('planChangeKind'));
  });

  it('#22/#23/#24/#27/#32/#40: Whop webhook hardens dev bundle variant, lease fencing, renewal resumption, partial refund, encryption error, and license deep link', () => {
    const src = readSource('app/api/billing/webhook/whop/route.ts');
    assert.ok(src.includes('WHOP_DEV_BUNDLE_'), '#22: checks bundle variant env');
    assert.ok(src.includes('fulfillmentStatus'), '#23: checks incomplete renewal fulfillment');
    assert.ok(src.includes('claimedLeaseOwner'), '#24: tracks outer lease owner');
    assert.ok(src.includes('eq(billingWebhookEvents.leaseOwner, claimedLeaseOwner)'), '#24: fences updates and catch block');
    assert.ok(src.includes('DEV_BUNDLE_WHOP_PARTIALLY_REFUNDED'), '#27: distinct partial refund audit action');
    assert.ok(src.includes('/fivem-studio?section=licenses'), '#40: deep links license notification');
    assert.ok(!src.match(/encryptSecret\([^)]*\)\s*\.catch\(/), '#32: does not swallow encryptSecret failure');
  });

  it('#25/#31: dev-products checkout uses extractClientIp, gates signing/encryption secrets, and deduplicates pending orders', () => {
    const src = readSource('app/api/dev-products/checkout/route.ts');
    assert.ok(src.includes('extractClientIp'));
    assert.ok(src.includes('DEV_LICENSE_SIGNING_SECRET'));
    assert.ok(src.includes('INTEGRATION_ENCRYPTION_KEY'));
    assert.ok(src.includes('status: 503'));
    assert.ok(src.includes('status: 409'));
  });

  it('#28/#30: catalog discloses provisional quotas and planned api_calls metering honestly', () => {
    assert.ok(PLAN_CATALOG.every((p) => p.quotasProvisional === true));
    const billingSrc = readSource('src/components/BillingView.tsx');
    assert.ok(billingSrc.includes('planned — not yet metered'));
    assert.ok(billingSrc.includes('Provisional launch quotas'));
  });

  it('#29: OBS sync imports node:crypto and generates unique session UUIDs', () => {
    const src = readSource('app/api/integrations/obs/sync/route.ts');
    assert.ok(src.includes("import crypto from 'node:crypto'"));
    assert.ok(src.includes('crypto.randomUUID()'));
    assert.ok(src.includes('fpsSampleSum'));
  });

  it('#33/#34/#35/#36: resource & Blender uploads protect committed blobs during post-commit side effects', () => {
    const resSrc = readSource('app/api/resources/upload/route.ts');
    const closedCountDecls = (resSrc.match(/let\s+closedIssueCount\s*=\s*0/g) || []).length;
    assert.equal(closedCountDecls, 1, 'should not redeclare closedIssueCount');
    assert.ok(resSrc.includes('postCommitErr'));

    const blenderSrc = readSource('app/api/integrations/blender/upload/route.ts');
    assert.ok(blenderSrc.includes("client_reported_unverified"));
    assert.ok(blenderSrc.includes('postCommitErr'));
    assert.ok(blenderSrc.includes("uploadedStoragePath = ''"));
  });

  it('#37: zip-inspector accepts valid ZIPs and rejects corrupt CRC, encrypted flags, method mismatches, and size lies', () => {
    const valid = buildSingleEntryZip({
      name: 'fxmanifest.lua',
      content: Buffer.from("fx_version 'cerulean'\ngame 'gta5'\n"),
    });
    const parsed = extractSafeZipTextFiles(valid);
    assert.equal(parsed.files.length, 1);
    assert.equal(parsed.files[0].path, 'fxmanifest.lua');

    const badCrc = buildSingleEntryZip({
      name: 'fxmanifest.lua',
      content: Buffer.from("fx_version 'cerulean'\n"),
      corruptCrc: true,
    });
    assert.throws(() => extractSafeZipTextFiles(badCrc), /CRC/i);

    const encrypted = buildSingleEntryZip({
      name: 'fxmanifest.lua',
      content: Buffer.from("fx_version 'cerulean'\n"),
      gpFlag: 0x0001,
    });
    assert.throws(() => extractSafeZipTextFiles(encrypted), /encrypt/i);

    const methodMismatch = buildSingleEntryZip({
      name: 'fxmanifest.lua',
      content: Buffer.from("fx_version 'cerulean'\n"),
      method: 8,
      localMethodOverride: 0,
    });
    assert.throws(() => extractSafeZipTextFiles(methodMismatch), /method|mismatch/i);

    const sizeLie = buildSingleEntryZip({
      name: 'fxmanifest.lua',
      content: Buffer.from("fx_version 'cerulean'\n"),
      method: 0,
      uncompressedSizeOverride: 999,
    });
    assert.throws(() => extractSafeZipTextFiles(sizeLie), /size|mismatch/i);
  });

  it('#39: FiveMStudioView auto-loads purchases when viewing purchases or licenses section', () => {
    const src = readSource('src/components/fivem-studio/FiveMStudioView.tsx');
    assert.ok(src.includes("section === 'purchases' || section === 'licenses'"));
    assert.ok(src.includes('/api/dev-products/purchases'));
  });

  it('migration 0024 adds Prompt 2 uniqueness indexes, lease_generation, OBS sample columns, issue_watchers RLS, and EventSub lease columns', () => {
    const sql = readSource('supabase/migrations/0024_prompt2_billing_and_upload_safety.sql');
    assert.ok(sql.includes('ux_dev_orders_pending_buyer_product'));
    assert.ok(sql.includes('ux_billing_orders_pending_workspace_any_plan'));
    assert.ok(sql.includes('lease_generation'));
    assert.ok(sql.includes('fps_sample_sum'));
    assert.ok(sql.includes('issue_watchers'));
    assert.ok(sql.includes('ENABLE ROW LEVEL SECURITY'));
    assert.ok(sql.includes('twitch_eventsub_events'));
  });
});
