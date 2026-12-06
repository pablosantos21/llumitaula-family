import { createEdgeSupabaseClients } from '../_shared/supabase.ts';
import { handleLinkChild } from './handler.ts';

const env = (name: string) => Deno.env.get(name);

Deno.serve(async (req: Request) => {
  const { adminClient } = createEdgeSupabaseClients(env);
  return handleLinkChild(req, {
    adminClient,
    env,
  });
});
