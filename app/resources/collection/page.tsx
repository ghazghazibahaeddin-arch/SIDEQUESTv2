import { FreeResourcesView } from '@/src/components/fivem-studio/FreeResourcesView';

export const metadata = {
  title: 'Free FiveM Resource Collection (MIT) — SIDEQUEST NETWORK',
  description: 'Open-source, MIT-licensed FXServer resources including sq_bridge. Zero Whop license locks, zero obfuscation, zero remote code loading.',
};

export default function ResourceCollectionPage() {
  return <FreeResourcesView />;
}
