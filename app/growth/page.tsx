import type { Metadata } from 'next';
import { GrowthEngineView } from '@/src/components/connect/GrowthEngineView';

export const metadata: Metadata = {
  title: 'Growth Engine & Referrals — SIDEQUEST NETWORK',
  description: 'Anti-abuse invites, Link-in-Bio builder, and sanitized shareable FIXLOOP resolution pages.',
};

export default function GrowthPage() {
  return <GrowthEngineView />;
}
