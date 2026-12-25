import { PrivacyPoliciesView } from '../../src/components/legal/PrivacyPoliciesView';

export const metadata = {
  title: 'Privacy Policy — SIDEQUEST NETWORK',
  description: 'Privacy Policy, live data controls, connected OAuth/bridge revocation, JSON data export, and account deletion.',
};

export default function PrivacyPage() {
  return <PrivacyPoliciesView initialTab="privacy" />;
}
