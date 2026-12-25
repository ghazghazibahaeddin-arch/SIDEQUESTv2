import { PrivacyPoliciesView } from '../../src/components/legal/PrivacyPoliciesView';

export const metadata = {
  title: 'Terms & Policies — SIDEQUEST NETWORK',
  description: 'Platform Terms, Three-Layer Whop Billing Policy, Cfx.re / Rockstar Compliance, and FIXLOOP Acceptable Use.',
};

export default function TermsPage() {
  return <PrivacyPoliciesView initialTab="terms" />;
}
