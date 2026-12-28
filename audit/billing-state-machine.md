# SIDEQUESTv2 — Billing & Webhook State Machine

## Order & Subscription Lifecycle
```
[checkout requested]
   │  validateWhopPricesJsonEnv() -> fail-closed 503 if malformed/unknown/out-of-bounds
   │  evaluateWorkspaceBillingDedup() -> changeKind: new | same_plan | upgrade | downgrade | lateral | blocked
   ▼
pending (order stored with priceSnapshotMinor, planChangeKind, expectedWhopPlanId, expectedWhopProductId)
   │
   ├── payment.completed + verification PASS ──────────────► succeeded (entitlementFulfilled = true)
   │      ├── if order.status == 'succeeded' AND entitlementFulfilled == false ──► idempotent fulfillment recovery
   │      └── if order.status == 'succeeded' AND entitlementFulfilled == true  ──► duplicate_already_succeeded (no-op)
   ├── payment.completed + missing/mismatched variantId ─► rejected (variant_mismatch)
   ├── payment.completed + mismatched productId ─────────► rejected (product_mismatch)
   ├── payment.completed + foreign order_ref (non-renewal)► rejected (order_ref_mismatch)
   ├── renewal + meta.order_ref === order.originalOrderRef► accepted (isRenewal === true ONLY)
   ├── payment.failed ───────────────────────────────────► failed (existing active subscription NOT revoked)
   ├── payment.canceled ─────────────────────────────────► canceled
   ├── payment.refunded / disputed (incl. upgrade w/ sub)► refunded / disputed (access revoked)
   └── payment.partially_refunded ───────────────────────► emits billing_warning notification (no silent swallow)
```

## Programmatic Refund Honesty
- `WhopPaymentAdapter.supportsProgrammaticRefund === false`.
- Refunds are executed via Whop Dashboard and reflected back into SIDEQUEST via verified Whop webhooks.
