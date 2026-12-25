'use client';

import React from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { ArrowLeft } from 'lucide-react';
import { AuthPortalPanel } from '@/src/components/AuthPortalModal';

export default function AuthPage() {
  const router = useRouter();

  return (
    <main className="min-h-screen bg-slate-50 dark:bg-[#0B0F17] text-slate-900 dark:text-slate-100 p-6 sm:p-10 flex flex-col items-center justify-center">
      <div className="w-full max-w-3xl space-y-4">
        <Link
          href="/"
          className="inline-flex items-center gap-1.5 text-xs font-medium text-blue-600 dark:text-blue-400 hover:underline"
        >
          <ArrowLeft className="w-3.5 h-3.5" />
          <span>Back to SIDEQUEST NETWORK</span>
        </Link>
        <AuthPortalPanel
          initialTab="register"
          isModal={false}
          onSuccess={() => router.push('/')}
        />
      </div>
    </main>
  );
}
