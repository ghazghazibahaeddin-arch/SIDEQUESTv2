'use client';

import { createBrowserClient } from '@supabase/ssr';
import type { SupabaseClient } from '@supabase/supabase-js';
import { getSupabasePublicConfig } from './config';

let browserClient: SupabaseClient | null = null;

export function createSupabaseBrowserClient(): SupabaseClient | null {
  const { url, publishableKey, configured } = getSupabasePublicConfig();
  if (!configured) {
    return null;
  }
  if (!browserClient) {
    browserClient = createBrowserClient(url, publishableKey, {
      auth: {
        flowType: 'pkce',
        detectSessionInUrl: false,
      },
    });
  }
  return browserClient;
}
