import { buildCorsHeaders, jsonResponse, type EnvGetter } from '../_shared/cors.ts';
import { decryptPersonalCode, getEncryptionSecret } from '../_shared/crypto.ts';
import {
  EMAIL_VERIFICATION_REQUIRED_MESSAGE,
  FORBIDDEN_PARENT_MESSAGE,
  GENERIC_REGISTRATION_ERROR_MESSAGE,
  UNAUTHORIZED_MESSAGE,
  UNIFORM_INVALID_CODES_MESSAGE,
} from '../_shared/validation.ts';

export interface FinalizeAdminClient {
  rpc: (
    fn: string,
    args?: Record<string, unknown>,
  ) => Promise<{ data: unknown; error: { message?: string } | null }>;
  from: (table: string) => {
    select: (columns: string) => {
      eq: (column: string, value: string) => {
        maybeSingle: () => Promise<{
          data: { role?: string; active?: boolean } | null;
          error: { message?: string } | null;
        }>;
      };
    };
  };
  auth: {
    getUser: (jwt: string) => Promise<{
      data: {
        user: {
          id: string;
          email?: string | null;
          email_confirmed_at?: string | null;
        } | null;
      };
      error: { message?: string } | null;
    }>;
  };
}

export interface FinalizeDeps {
  adminClient: FinalizeAdminClient;
  env: EnvGetter;
}

function extractBearerToken(req: Request): string | null {
  const authHeader = req.headers.get('authorization');
  if (!authHeader) return null;
  const match = authHeader.match(/^Bearer\s+(.+)$/i);
  return match?.[1]?.trim() || null;
}

export async function handleFinalizeParentRegistration(
  req: Request,
  deps: FinalizeDeps,
): Promise<Response> {
  const corsHeaders = buildCorsHeaders(
    req.headers.get('origin'),
    deps.env('ALLOWED_APP_ORIGINS'),
  );

  if (req.method === 'OPTIONS') {
    return new Response(null, { status: 204, headers: corsHeaders });
  }

  if (req.method !== 'POST') {
    return jsonResponse({ error: 'Método no permitido' }, 405, corsHeaders);
  }

  const jwt = extractBearerToken(req);
  if (!jwt) {
    return jsonResponse({ error: UNAUTHORIZED_MESSAGE }, 401, corsHeaders);
  }

  try {
    const { data: userData, error: userError } = await deps.adminClient.auth.getUser(jwt);
    const authUser = userData?.user;

    if (userError || !authUser) {
      return jsonResponse({ error: UNAUTHORIZED_MESSAGE }, 401, corsHeaders);
    }

    if (!authUser.email_confirmed_at) {
      return jsonResponse(
        { error: EMAIL_VERIFICATION_REQUIRED_MESSAGE },
        403,
        corsHeaders,
      );
    }

    const { data: profile, error: profileError } = await deps.adminClient
      .from('users')
      .select('role, active')
      .eq('id', authUser.id)
      .maybeSingle();

    if (profileError) {
      console.error('finalize-parent-registration profile read error');
      return jsonResponse(
        { error: GENERIC_REGISTRATION_ERROR_MESSAGE },
        500,
        corsHeaders,
      );
    }

    if (!profile || profile.role !== 'parent' || profile.active !== true) {
      return jsonResponse({ error: FORBIDDEN_PARENT_MESSAGE }, 403, corsHeaders);
    }

    const { data: pendingData, error: pendingError } = await deps.adminClient.rpc(
      'get_pending_parent_registration',
      { p_user_id: authUser.id },
    );

    if (pendingError) {
      console.error('finalize-parent-registration pending read error');
      return jsonResponse(
        { error: GENERIC_REGISTRATION_ERROR_MESSAGE },
        500,
        corsHeaders,
      );
    }

    const pending = (pendingData ?? {}) as {
      found?: boolean;
      school_code?: string;
      encrypted_personal_code?: string;
      expires_at?: string;
    };

    if (!pending.found) {
      return jsonResponse({ ok: true, status: 'none' }, 200, corsHeaders);
    }

    if (
      !pending.school_code ||
      !pending.encrypted_personal_code ||
      !pending.expires_at ||
      new Date(pending.expires_at).getTime() <= Date.now()
    ) {
      await deps.adminClient
        .rpc('delete_pending_parent_registration', { p_user_id: authUser.id })
        .catch(() => {});
      return jsonResponse({ error: UNIFORM_INVALID_CODES_MESSAGE }, 400, corsHeaders);
    }

    const encryptionSecret = getEncryptionSecret(deps.env);
    const personalCode = await decryptPersonalCode(
      pending.encrypted_personal_code,
      encryptionSecret,
    );

    const { data: consumeData, error: consumeError } = await deps.adminClient.rpc(
      'consume_parent_invitation',
      {
        p_school_code: pending.school_code,
        p_personal_code: personalCode,
        p_parent_user_id: authUser.id,
        p_parent_email: authUser.email ?? null,
      },
    );

    await deps.adminClient
      .rpc('delete_pending_parent_registration', { p_user_id: authUser.id })
      .catch(() => {});

    if (consumeError) {
      console.error('finalize-parent-registration consume error');
      return jsonResponse(
        { error: GENERIC_REGISTRATION_ERROR_MESSAGE },
        500,
        corsHeaders,
      );
    }

    const consumed = (consumeData ?? {}) as {
      ok?: boolean;
      school_id?: string;
      child_id?: string;
    };

    if (!consumed.ok) {
      return jsonResponse({ error: UNIFORM_INVALID_CODES_MESSAGE }, 400, corsHeaders);
    }

    return jsonResponse(
      {
        ok: true,
        status: 'consumed',
        schoolId: consumed.school_id,
        childId: consumed.child_id,
      },
      200,
      corsHeaders,
    );
  } catch {
    console.error('finalize-parent-registration unexpected error');
    return jsonResponse(
      { error: GENERIC_REGISTRATION_ERROR_MESSAGE },
      500,
      corsHeaders,
    );
  }
}
