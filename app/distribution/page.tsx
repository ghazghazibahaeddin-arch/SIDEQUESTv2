import type { Metadata } from 'next';
import { DistributionCenterView } from '@/src/components/connect/DistributionCenterView';

export const metadata: Metadata = {
  title: 'Distribution Center — SIDEQUEST NETWORK',
  description: 'Cross-platform composer with independent per-target delivery statuses and honest capability checks.',
};

export default function DistributionPage() {
  return <DistributionCenterView />;
}
