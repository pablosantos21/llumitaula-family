import { createEdgeSupabaseClients } from '../_shared/supabase.ts';
import { handleFinalizeParentRegistration } from './handler.ts';

const env = (name: string) => Deno.env.get(name);

Deno.serve(async (req: Request) => {
  const { adminClient } = createEdgeSupabaseClients(env);
  return handleFinalizeParentRegistration(req, {
    adminClient,
    env,
  });
});
