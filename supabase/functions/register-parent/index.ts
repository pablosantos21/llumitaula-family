import { createEdgeSupabaseClients } from '../_shared/supabase.ts';
import { handleRegisterParent } from './handler.ts';

const env = (name: string) => Deno.env.get(name);

Deno.serve(async (req: Request) => {
  const { adminClient, authClient } = createEdgeSupabaseClients(env);
  return handleRegisterParent(req, {
    adminClient,
    authClient,
    env,
  });
});
