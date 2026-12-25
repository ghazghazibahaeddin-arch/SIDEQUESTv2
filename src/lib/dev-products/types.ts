export type DevProductCategoryId =
  | 'lua-dev'
  | 'manifest-deps'
  | 'framework-compat'
  | 'security-analysis'
  | 'sql-db'
  | 'performance-analysis'
  | 'server-diagnostics'
  | 'framework-migration'
  | 'github-release'
  | 'automated-testing';

export type DevProductStage = 'wave_1_built' | 'planned_concept';

export type DevProductTestStatus = 'PASS' | 'NOT TESTED' | 'NEEDS REVIEW' | 'FAIL';

export type DevProductPricingTier = 'semiannual_100';
export type DevProductWhopMappingSource = 'dedicated' | 'shared_tier_plan' | 'unconfigured';

export interface DevProductBundle {
  bundleId: string; // SQB-01 .. SQB-10
  categoryId: DevProductCategoryId;
  shortCode: string;
  name: string;
  nameAr: string;
  tagline: string;
  taglineAr: string;
  productClass: 'standalone_developer_bundle';
  isFiveMResource: false;
  grantsCfxEntitlement: false;
  pricingTier: DevProductPricingTier;
  priceUsd: 100;
  priceMinor: 10000;
  billingInterval: '6_months';
  billingIntervalMonths: 6;
  currency: 'USD';
  pricingModel: 'semiannual_subscription';
  paymentProvider: 'whop';
  whopBundleEnvVar: string;
  whopFallbackTierEnvVar: null;
  whopMappingSource: DevProductWhopMappingSource;
  whopResolvedEnvVar: string | null;
  whopProductMapping: string | null;
  toolsCount: 10;
  builtCount: number;
  plannedCount: number;
  productIds: string[];
  studioSectionLink: string | null;
}

export interface DevProductItem {
  productId: string; // e.g., SQD-001 .. SQD-100
  bundleId: string; // e.g., SQB-01 .. SQB-10 (10 tools per bundle)
  slug: string;
  name: string;
  nameAr: string;
  categoryId: DevProductCategoryId;
  categoryLabel: string;
  categoryLabelAr: string;
  productClass: 'standalone_developer_tool';
  isFiveMResource: false;
  grantsCfxEntitlement: false;
  pricingTier: DevProductPricingTier;
  priceUsd: 100;
  priceMinor: 10000;
  billingInterval: '6_months';
  billingIntervalMonths: 6;
  pricingScope: 'category_bundle_10_tools';
  currency: 'USD';
  pricingModel: 'semiannual_subscription';
  paymentProvider: 'whop';
  whopProductMapping: string | null;
  whopMappingSource: DevProductWhopMappingSource;
  stage: DevProductStage;
  version: string;
  problemStatement: string;
  usage: string;
  targetUser: string;
  functions: string[];
  interfaceDesign: string;
  testPlan: string;
  uniquenessProof: string;
  requirements: string[];
  documentationSummary: string;
  studioSectionLink: string | null;
  testResults: {
    unitTests: DevProductTestStatus;
    securityScan: DevProductTestStatus;
    windowsPackaging: DevProductTestStatus;
    sandboxPurchase: DevProductTestStatus;
  };
}

export const DEV_BUNDLE_PRICE_USD = 100 as const;
export const DEV_BUNDLE_PRICE_MINOR = 10000 as const;
export const DEV_BUNDLE_PRO_PRICE_USD = 100 as const;
export const DEV_BUNDLE_PRO_PRICE_MINOR = 10000 as const;
export const DEV_BUNDLE_INTERVAL_MONTHS = 6 as const;
export const DEV_BUNDLE_BILLING_INTERVAL = '6_months' as const;
export const DEV_BUNDLE_TOOLS_COUNT = 10 as const;
export const DEV_PRODUCT_PRICE_USD = 100 as const;
export const DEV_PRODUCT_PRICE_MINOR = 10000 as const;
export const DEV_PRODUCT_CURRENCY = 'USD' as const;
