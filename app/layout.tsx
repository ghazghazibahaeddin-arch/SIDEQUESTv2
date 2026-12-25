import type { Metadata } from 'next';
import './globals.css';
import { AuthProvider } from '../src/context/AuthContext';

const PLATFORM_DESCRIPTION =
  'Connect Players. Power Communities. Improve Every Server. A unified FiveM & GTA ecosystem combining FIXLOOP issue intelligence, Social Hub, Server OS, Developer Workbench, Creator Hub, Community OS, and 3D Asset Studio.';

export const metadata: Metadata = {
  title: 'SIDEQUEST NETWORK — Connect Players. Power Communities. Improve Every Server.',
  description: PLATFORM_DESCRIPTION,
  openGraph: {
    title: 'SIDEQUEST NETWORK',
    description: PLATFORM_DESCRIPTION,
    type: 'website',
  },
  twitter: {
    card: 'summary_large_image',
    title: 'SIDEQUEST NETWORK',
    description: PLATFORM_DESCRIPTION,
  },
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en" className="dark" suppressHydrationWarning>
      <body
        className="min-h-screen bg-slate-50 text-slate-900 dark:bg-[#0B0F17] dark:text-slate-100 antialiased selection:bg-blue-600/20 selection:text-blue-400"
        suppressHydrationWarning
      >
        <AuthProvider>{children}</AuthProvider>
      </body>
    </html>
  );
}
