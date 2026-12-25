import type { Metadata } from 'next';
import { SmartLinkStudioView } from '@/src/components/connect/SmartLinkStudioView';

export const metadata: Metadata = {
  title: 'Smart Link Studio & QR — SIDEQUEST NETWORK',
  description: 'Safe Redirect allowlisted short links, printable SVG QR codes, password guards, and privacy-aware analytics.',
};

export default function LinksPage() {
  return <SmartLinkStudioView />;
}
