import { buildCorsHeaders, jsonResponse, type EnvGetter } from '../_shared/cors.ts';
import {
  encryptPersonalCode,
  getEncryptionSecret,
  getRateLimitPepper,
} from '../_shared/crypto.ts';
import {
  buildRegistrationRateLimitKeys,
  checkRateLimit,
  clearRateLimitBuckets,
  extractClientIp,
  recordRateLimitFailure,
  type RateLimitRpcClient,
} from '../_shared/rate-limit.ts';
import {
  ACCOUNT_ALREADY_EXISTS_MESSAGE,
  GENERIC_REGISTRATION_ERROR_MESSAGE,
  INVALID_EMAIL_MESSAGE,
  normalizeEmail,
  normalizePersonalCode,
  normalizeSchoolCode,
  RATE_LIMIT_MESSAGE,
  resolveAllowedEmailRedirectTo,
  UNIFORM_INVALID_CODES_MESSAGE,
  isValidEmail,
  validatePasswordPolicy,
} from '../_shared/validation.ts';

export interface RegisterAdminClient extends RateLimitRpcClient {
  from: (table: string) => {
    select: (columns: string) => {
      eq: (column: string, value: string) => {
        maybeSingle: () => Promise<{
          data: { role?: string; active?: boolean } | null;
          error: { message?: string } | null;
        }>;
      };
    };
    upsert: (
      values: Record<string, unknown>,
      options?: { onConflict?: string },
    ) => Promise<{ error: { message?: string } | null }>;
  };
  auth: {
    admin: {
      updateUserById: (
        userId: string,
        attributes: { password?: string },
      ) => Promise<{ error: { message?: string } | null }>;
      deleteUser: (userId: string) => Promise<{ error: { message?: string } | null }>;
    };
  };
}

export interface RegisterAuthClient {
  auth: {
    signUp: (params: {
      email: string;
      password: string;
      options?: { emailRedirectTo?: string };
    }) => Promise<{
      data: {
        user: {
          id: string;
          identities?: unknown[];
        } | null;
      };
      error: { message?: string } | null;
    }>;
    resend: (params: {
      type: 'signup';
      email: string;
      options?: { emailRedirectTo?: string };
    }) => Promise<{ error: { message?: string } | null }>;
  };
}

export interface RegisterDeps {
  adminClient: RegisterAdminClient;
  authClient: RegisterAuthClient;
  env: EnvGetter;
}

export async function handleRegisterParent(
  req: Request,
  deps: RegisterDeps,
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

  const schoolCode = normalizeSchoolCode(body.schoolCode);
  const personalCode = normalizePersonalCode(body.personalCode);
  const email = normalizeEmail(body.email);
  const password = body.password;

  if (!isValidEmail(email)) {
    return jsonResponse({ error: INVALID_EMAIL_MESSAGE }, 400, corsHeaders);
  }

  const passwordCheck = validatePasswordPolicy(password, email);
  if (!passwordCheck.valid) {
    return jsonResponse(
      { error: passwordCheck.error ?? 'La contraseña no cumple la política mínima.' },
      400,
      corsHeaders,
    );
  }

  try {
    const pepper = getRateLimitPepper(deps.env);
    const encryptionSecret = getEncryptionSecret(deps.env);
    const ip = extractClientIp(req);
    const rateRules = await buildRegistrationRateLimitKeys(ip, schoolCode, pepper);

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

    const { data: validationData, error: validationError } =
      await deps.adminClient.rpc('validate_parent_invitation_codes', {
        p_school_code: schoolCode,
        p_personal_code: personalCode,
      });

    if (validationError) {
      console.error('register-parent code validation error');
      return jsonResponse(
        { error: GENERIC_REGISTRATION_ERROR_MESSAGE },
        500,
        corsHeaders,
      );
    }

    const validation = (validationData ?? {}) as {
      valid?: boolean;
      school_id?: string;
      invitation_id?: string;
      expires_at?: string;
    };

    if (
      !validation.valid ||
      !validation.school_id ||
      !validation.invitation_id ||
      !validation.expires_at
    ) {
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

    const { data: statusData, error: statusError } = await deps.adminClient.rpc(
      'get_auth_user_status_by_email',
      { p_email: email },
    );

    if (statusError) {
      console.error('register-parent user status error');
      return jsonResponse(
        { error: GENERIC_REGISTRATION_ERROR_MESSAGE },
        500,
        corsHeaders,
      );
    }

    const existingStatus = (statusData ?? {}) as {
      found?: boolean;
      user_id?: string;
      email_confirmed?: boolean;
    };

    const emailRedirectTo = resolveAllowedEmailRedirectTo(
      req.headers.get('origin'),
      deps.env,
    );

    let userId: string;

    if (existingStatus.found && existingStatus.user_id) {
      if (existingStatus.email_confirmed) {
        return jsonResponse(
          { error: ACCOUNT_ALREADY_EXISTS_MESSAGE },
          409,
          corsHeaders,
        );
      }

      const { data: existingProfile, error: profileReadError } = await deps.adminClient
        .from('users')
        .select('role, active')
        .eq('id', existingStatus.user_id)
        .maybeSingle();

      if (profileReadError) {
        console.error('register-parent profile check error');
        return jsonResponse(
          { error: GENERIC_REGISTRATION_ERROR_MESSAGE },
          500,
          corsHeaders,
        );
      }

      if (
        existingProfile &&
        (existingProfile.role !== 'parent' || existingProfile.active === false)
      ) {
        return jsonResponse({ error: UNIFORM_INVALID_CODES_MESSAGE }, 400, corsHeaders);
      }

      const { error: updatePwError } =
        await deps.adminClient.auth.admin.updateUserById(existingStatus.user_id, {
          password: password as string,
        });

      if (updatePwError) {
        console.error('register-parent update unverified password error');
        return jsonResponse(
          { error: GENERIC_REGISTRATION_ERROR_MESSAGE },
          500,
          corsHeaders,
        );
      }

      userId = existingStatus.user_id;

      const { error: profileUpsertError } = await deps.adminClient
        .from('users')
        .upsert(
          { id: userId, role: 'parent', active: true },
          { onConflict: 'id' },
        );

      if (profileUpsertError) {
        console.error('register-parent profile upsert error');
        return jsonResponse(
          { error: GENERIC_REGISTRATION_ERROR_MESSAGE },
          500,
          corsHeaders,
        );
      }

      const encryptedCode = await encryptPersonalCode(personalCode, encryptionSecret);

      const { error: pendingError } = await deps.adminClient.rpc(
        'upsert_pending_parent_registration',
        {
          p_user_id: userId,
          p_school_id: validation.school_id,
          p_invitation_id: validation.invitation_id,
          p_school_code: schoolCode,
          p_encrypted_personal_code: encryptedCode,
          p_expires_at: validation.expires_at,
        },
      );

      if (pendingError) {
        console.error('register-parent pending upsert error');
        return jsonResponse(
          { error: GENERIC_REGISTRATION_ERROR_MESSAGE },
          500,
          corsHeaders,
        );
      }

      const { error: resendError } = await deps.authClient.auth.resend({
        type: 'signup',
        email,
        options: emailRedirectTo ? { emailRedirectTo } : undefined,
      });

      if (resendError) {
        console.error('register-parent resend verification error');
        return jsonResponse(
          { error: GENERIC_REGISTRATION_ERROR_MESSAGE },
          500,
          corsHeaders,
        );
      }
    } else {
      const { data: signUpData, error: signUpError } = await deps.authClient.auth.signUp({
        email,
        password: password as string,
        options: emailRedirectTo ? { emailRedirectTo } : undefined,
      });

      if (signUpError || !signUpData.user) {
        console.error('register-parent signup failed');
        return jsonResponse(
          { error: GENERIC_REGISTRATION_ERROR_MESSAGE },
          500,
          corsHeaders,
        );
      }

      if (Array.isArray(signUpData.user.identities) && signUpData.user.identities.length === 0) {
        return jsonResponse(
          { error: ACCOUNT_ALREADY_EXISTS_MESSAGE },
          409,
          corsHeaders,
        );
      }

      userId = signUpData.user.id;

      const { error: profileError } = await deps.adminClient
        .from('users')
        .upsert(
          { id: userId, role: 'parent', active: true },
          { onConflict: 'id' },
        );

      if (profileError) {
        console.error('register-parent profile creation error');
        await deps.adminClient.auth.admin.deleteUser(userId).catch(() => {});
        return jsonResponse(
          { error: GENERIC_REGISTRATION_ERROR_MESSAGE },
          500,
          corsHeaders,
        );
      }

      const encryptedCode = await encryptPersonalCode(personalCode, encryptionSecret);

      const { error: pendingError } = await deps.adminClient.rpc(
        'upsert_pending_parent_registration',
        {
          p_user_id: userId,
          p_school_id: validation.school_id,
          p_invitation_id: validation.invitation_id,
          p_school_code: schoolCode,
          p_encrypted_personal_code: encryptedCode,
          p_expires_at: validation.expires_at,
        },
      );

      if (pendingError) {
        console.error('register-parent pending creation error');
        await deps.adminClient.auth.admin.deleteUser(userId).catch(() => {});
        return jsonResponse(
          { error: GENERIC_REGISTRATION_ERROR_MESSAGE },
          500,
          corsHeaders,
        );
      }
    }

    await clearRateLimitBuckets(
      deps.adminClient,
      rateRules
        .filter((rule) => rule.key.startsWith('reg:ip_school:'))
        .map((rule) => rule.key),
    ).catch(() => {});

    return jsonResponse(
      {
        ok: true,
        status: 'verification_pending',
        email,
      },
      200,
      corsHeaders,
    );
  } catch {
    console.error('register-parent unexpected error');
    return jsonResponse(
      { error: GENERIC_REGISTRATION_ERROR_MESSAGE },
      500,
      corsHeaders,
    );
  }
}
