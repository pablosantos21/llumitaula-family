import { createClient } from 'npm:@supabase/supabase-js@2';
import type { EnvGetter } from './cors.ts';

export function createEdgeSupabaseClients(env: EnvGetter) {
  const url = env('SUPABASE_URL')?.trim();
  const serviceRoleKey = env('SUPABASE_SERVICE_ROLE_KEY')?.trim();
  const anonKey = env('SUPABASE_ANON_KEY')?.trim();

  if (!url || !serviceRoleKey || !anonKey) {
    throw new Error('Missing required Supabase Edge Function environment variables');
  }

  const adminClient = createClient(url, serviceRoleKey, {
    auth: {
      persistSession: false,
      autoRefreshToken: false,
      detectSessionInUrl: false,
    },
  });

  const authClient = createClient(url, anonKey, {
    auth: {
      persistSession: false,
      autoRefreshToken: false,
      detectSessionInUrl: false,
      flowType: 'implicit',
    },
  });

  return { adminClient, authClient };
}
