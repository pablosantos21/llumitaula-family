import { buildCorsHeaders, jsonResponse, type EnvGetter } from '../_shared/cors.ts';
import { getRateLimitPepper } from '../_shared/crypto.ts';
import {
  buildResendRateLimitKeys,
  checkRateLimit,
  extractClientIp,
  recordRateLimitFailure,
  type RateLimitRpcClient,
} from '../_shared/rate-limit.ts';
import {
  INVALID_EMAIL_MESSAGE,
  isValidEmail,
  normalizeEmail,
  RATE_LIMIT_MESSAGE,
  resolveAllowedEmailRedirectTo,
} from '../_shared/validation.ts';

export interface ResendDeps {
  adminClient: RateLimitRpcClient;
  authClient: {
    auth: {
      resend: (params: {
        type: 'signup';
        email: string;
        options?: { emailRedirectTo?: string };
      }) => Promise<{ error: { message?: string } | null }>;
    };
  };
  env: EnvGetter;
}

export const UNIFORM_RESEND_MESSAGE =
  'Si existe una solicitud de alta pendiente para ese correo, hemos reenviado el enlace de verificación.';

export async function handleResendParentVerification(
  req: Request,
  deps: ResendDeps,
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

  const email = normalizeEmail(body.email);
  if (!isValidEmail(email)) {
    return jsonResponse({ error: INVALID_EMAIL_MESSAGE }, 400, corsHeaders);
  }

  try {
    const pepper = getRateLimitPepper(deps.env);
    const ip = extractClientIp(req);
    const rateRules = await buildResendRateLimitKeys(ip, email, pepper);
    const rateState = await checkRateLimit(deps.adminClient, rateRules);

    if (!rateState.allowed) {
      return jsonResponse(
        { error: RATE_LIMIT_MESSAGE },
        429,
        corsHeaders,
        { 'Retry-After': String(Math.max(1, rateState.retryAfterSeconds)) },
      );
    }

    await recordRateLimitFailure(deps.adminClient, rateRules);

    const { data: statusData, error: statusError } = await deps.adminClient.rpc(
      'get_auth_user_status_by_email',
      { p_email: email },
    );

    if (!statusError) {
      const status = (statusData ?? {}) as {
        found?: boolean;
        user_id?: string;
        email_confirmed?: boolean;
      };

      if (status.found && status.user_id && !status.email_confirmed) {
        const { data: pendingData } = await deps.adminClient.rpc(
          'get_pending_parent_registration',
          { p_user_id: status.user_id },
        );
        const pending = (pendingData ?? {}) as {
          found?: boolean;
          expires_at?: string;
        };

        if (
          pending.found &&
          pending.expires_at &&
          new Date(pending.expires_at).getTime() > Date.now()
        ) {
          const emailRedirectTo = resolveAllowedEmailRedirectTo(
            req.headers.get('origin'),
            deps.env,
          );
          await deps.authClient.auth
            .resend({
              type: 'signup',
              email,
              options: emailRedirectTo ? { emailRedirectTo } : undefined,
            })
            .catch(() => {});
        }
      }
    }

    return jsonResponse(
      { ok: true, message: UNIFORM_RESEND_MESSAGE },
      200,
      corsHeaders,
    );
  } catch {
    console.error('resend-parent-verification unexpected error');
    return jsonResponse(
      { error: 'No se pudo reenviar el correo de verificación en este momento.' },
      500,
      corsHeaders,
    );
  }
}
