import type { Metadata } from 'next';
import { RallyHomeView } from '@/src/components/rally/RallyHomeView';

export const dynamic = 'force-dynamic';

export const metadata: Metadata = {
  title: 'SIDEQUEST Rally — Free Coordination Boards',
  description: 'Create short-lived, free coordination boards for Play, Test a Fix, Review a Build, Watch Together, and Help sessions.',
};

export default function RallyPage() {
  return <RallyHomeView />;
}
