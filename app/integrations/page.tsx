import type { Metadata } from 'next';
import { IntegrationsCenterView } from '@/src/components/connect/IntegrationsCenterView';

export const metadata: Metadata = {
  title: 'Integrations Center — SIDEQUEST NETWORK',
  description: 'Unified 7-category Integrations Center with strict Login vs Bot vs Webhook vs Channel vs Bridge separation.',
};

export default function IntegrationsPage() {
  return <IntegrationsCenterView />;
}
