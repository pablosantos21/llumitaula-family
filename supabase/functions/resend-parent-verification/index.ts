import { createEdgeSupabaseClients } from '../_shared/supabase.ts';
import { handleResendParentVerification } from './handler.ts';

const env = (name: string) => Deno.env.get(name);

Deno.serve(async (req: Request) => {
  const { adminClient, authClient } = createEdgeSupabaseClients(env);
  return handleResendParentVerification(req, {
    adminClient,
    authClient,
    env,
  });
});
