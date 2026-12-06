import { buildCorsHeaders, jsonResponse, type EnvGetter } from '../_shared/cors.ts';
import { getRateLimitPepper } from '../_shared/crypto.ts';
import {
  buildLinkChildRateLimitKeys,
  checkRateLimit,
  clearRateLimitBuckets,
  extractClientIp,
  recordRateLimitFailure,
  type RateLimitRpcClient,
} from '../_shared/rate-limit.ts';
import {
  EMAIL_VERIFICATION_REQUIRED_MESSAGE,
  FORBIDDEN_PARENT_MESSAGE,
  GENERIC_LINK_ERROR_MESSAGE,
  normalizePersonalCode,
  normalizeSchoolCode,
  RATE_LIMIT_MESSAGE,
  UNAUTHORIZED_MESSAGE,
  UNIFORM_INVALID_CODES_MESSAGE,
} from '../_shared/validation.ts';

export interface LinkChildAdminClient extends RateLimitRpcClient {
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

export interface LinkChildDeps {
  adminClient: LinkChildAdminClient;
  env: EnvGetter;
}

function extractBearerToken(req: Request): string | null {
  const authHeader = req.headers.get('authorization');
  if (!authHeader) return null;
  const match = authHeader.match(/^Bearer\s+(.+)$/i);
  return match?.[1]?.trim() || null;
}

export async function handleLinkChild(
  req: Request,
  deps: LinkChildDeps,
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

  let body: Record<string, unknown>;
  try {
    const parsed = await req.json();
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      return jsonResponse({ error: 'Solicitud no válida' }, 400, corsHeaders);
    }
    body = parsed as Record<string, unknown>;
  } catch {
    return jsonResponse({ error: 'Solicitud no válida' }, 400, corsHeaders);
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
      console.error('link-child profile read error');
      return jsonResponse({ error: GENERIC_LINK_ERROR_MESSAGE }, 500, corsHeaders);
    }

    if (!profile || profile.role !== 'parent' || profile.active !== true) {
      return jsonResponse({ error: FORBIDDEN_PARENT_MESSAGE }, 403, corsHeaders);
    }

    const schoolCode = normalizeSchoolCode(body.schoolCode);
    const personalCode = normalizePersonalCode(body.personalCode);

    const pepper = getRateLimitPepper(deps.env);
    const ip = extractClientIp(req);
    const rateRules = await buildLinkChildRateLimitKeys(
      authUser.id,
      ip,
      schoolCode,
      pepper,
    );

    const rateState = await checkRateLimit(deps.adminClient, rateRules);
    if (!rateState.allowed) {
      return jsonResponse(
        { error: RATE_LIMIT_MESSAGE },
        429,
        corsHeaders,
        { 'Retry-After': String(Math.max(1, rateState.retryAfterSeconds)) },
      );
    }

    if (!schoolCode || !personalCode) {
      const failure = await recordRateLimitFailure(deps.adminClient, rateRules);
      if (failure.locked) {
        return jsonResponse(
          { error: RATE_LIMIT_MESSAGE },
          429,
          corsHeaders,
          { 'Retry-After': String(Math.max(1, failure.retryAfterSeconds)) },
        );
      }
      return jsonResponse({ error: UNIFORM_INVALID_CODES_MESSAGE }, 400, corsHeaders);
    }

    const { data: consumeData, error: consumeError } = await deps.adminClient.rpc(
      'consume_parent_invitation',
      {
        p_school_code: schoolCode,
        p_personal_code: personalCode,
        p_parent_user_id: authUser.id,
        p_parent_email: authUser.email ?? null,
      },
    );

    if (consumeError) {
      console.error('link-child consume error');
      return jsonResponse({ error: GENERIC_LINK_ERROR_MESSAGE }, 500, corsHeaders);
    }

    const consumed = (consumeData ?? {}) as {
      ok?: boolean;
      school_id?: string;
      child_id?: string;
    };

    if (!consumed.ok) {
      const failure = await recordRateLimitFailure(deps.adminClient, rateRules);
      if (failure.locked) {
        return jsonResponse(
          { error: RATE_LIMIT_MESSAGE },
          429,
          corsHeaders,
          { 'Retry-After': String(Math.max(1, failure.retryAfterSeconds)) },
        );
      }
      return jsonResponse({ error: UNIFORM_INVALID_CODES_MESSAGE }, 400, corsHeaders);
    }

    await clearRateLimitBuckets(
      deps.adminClient,
      rateRules
        .filter(
          (rule) =>
            rule.key.startsWith('link:user:') ||
            rule.key.startsWith('link:user_school:'),
        )
        .map((rule) => rule.key),
    ).catch(() => {});

    return jsonResponse(
      {
        ok: true,
        schoolId: consumed.school_id,
        childId: consumed.child_id,
      },
      200,
      corsHeaders,
    );
  } catch {
    console.error('link-child unexpected error');
    return jsonResponse({ error: GENERIC_LINK_ERROR_MESSAGE }, 500, corsHeaders);
  }
}
