import { AdminCommerceView } from '@/src/components/commerce/AdminCommerceView';

export const metadata = {
  title: 'FiveM Commerce Governance — SIDEQUEST NETWORK',
  description: 'Administrator dashboard for Cfx.re / Rockstar policy gates, approval records, protection audits, and FiveM resource readiness.',
};

export default function AdminCommercePage() {
  return <AdminCommerceView />;
}
