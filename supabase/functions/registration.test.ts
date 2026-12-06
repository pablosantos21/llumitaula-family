import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { decryptPersonalCode, encryptPersonalCode } from './_shared/crypto.ts';
import {
  ACCOUNT_ALREADY_EXISTS_MESSAGE,
  EMAIL_VERIFICATION_REQUIRED_MESSAGE,
  FORBIDDEN_PARENT_MESSAGE,
  RATE_LIMIT_MESSAGE,
  resolveAllowedEmailRedirectTo,
  UNAUTHORIZED_MESSAGE,
  UNIFORM_INVALID_CODES_MESSAGE,
} from './_shared/validation.ts';
import { handleRegisterParent } from './register-parent/handler.ts';
import {
  handleResendParentVerification,
  UNIFORM_RESEND_MESSAGE,
} from './resend-parent-verification/handler.ts';
import { handleFinalizeParentRegistration } from './finalize-parent-registration/handler.ts';
import { handleLinkChild } from './link-child/handler.ts';

interface RateBucket {
  count: number;
  lockedUntil: number | null;
}

function createTestEnv(overrides: Record<string, string> = {}) {
  const vars: Record<string, string> = {
    SUPABASE_URL: 'https://example.supabase.co',
    SUPABASE_SERVICE_ROLE_KEY: 'test-service-role-secret-key-32-chars',
    SUPABASE_ANON_KEY: 'test-anon-key',
    REGISTRATION_ENCRYPTION_KEY: 'test-encryption-secret-key-32-chars',
    RATE_LIMIT_PEPPER: 'test-rate-limit-pepper',
    APP_PUBLIC_URL: 'https://familia.llumitaula.es',
    ALLOWED_APP_ORIGINS: 'https://familia.llumitaula.es',
    ...overrides,
  };
  return (name: string) => vars[name];
}

function createFakeStore() {
  const rateBuckets = new Map<string, RateBucket>();
  const pendingRegistrations = new Map<
    string,
    {
      user_id: string;
      school_id: string;
      invitation_id: string;
      school_code: string;
      encrypted_personal_code: string;
      expires_at: string;
    }
  >();
  const authUsers = new Map<
    string,
    {
      id: string;
      email: string;
      email_confirmed_at: string | null;
      password: string;
    }
  >();
  const publicUsers = new Map<string, { role: string; active: boolean }>();
  const parentsChildren = new Set<string>();
  const invitations = new Map<
    string,
    {
      id: string;
      school_code: string;
      school_id: string;
      personal_code: string;
      child_id: string;
      status: 'pending' | 'consumed' | 'revoked';
      expires_at: string;
    }
  >();

  invitations.set('CEIP-SOL-26:A7B9K2M4P8', {
    id: 'inv-1',
    school_code: 'CEIP-SOL-26',
    school_id: 'school-1',
    personal_code: 'A7B9K2M4P8',
    child_id: 'child-1',
    status: 'pending',
    expires_at: new Date(Date.now() + 7 * 24 * 3600 * 1000).toISOString(),
  });
  invitations.set('CEIP-SOL-26:K9M2P4Q7R8', {
    id: 'inv-2',
    school_code: 'CEIP-SOL-26',
    school_id: 'school-1',
    personal_code: 'K9M2P4Q7R8',
    child_id: 'child-2',
    status: 'pending',
    expires_at: new Date(Date.now() + 7 * 24 * 3600 * 1000).toISOString(),
  });
  invitations.set('CEIP-SOL-26:EXPIRED123', {
    id: 'inv-exp',
    school_code: 'CEIP-SOL-26',
    school_id: 'school-1',
    personal_code: 'EXPIRED123',
    child_id: 'child-3',
    status: 'pending',
    expires_at: new Date(Date.now() - 3600 * 1000).toISOString(),
  });

  const resendCalls: Array<{ email: string; emailRedirectTo?: string }> = [];
  const signUpCalls: Array<{ email: string; emailRedirectTo?: string }> = [];

  const adminClient = {
    rpc: vi.fn(async (fn: string, args: Record<string, unknown> = {}) => {
      const now = Date.now();
      if (fn === 'check_registration_rate_limit') {
        const rules = (args.p_keys as Array<{ key: string; max_attempts: number }>) ?? [];
        let retry = 0;
        for (const rule of rules) {
          const bucket = rateBuckets.get(rule.key);
          if (!bucket) continue;
          if (bucket.lockedUntil && bucket.lockedUntil > now) {
            retry = Math.max(retry, Math.ceil((bucket.lockedUntil - now) / 1000));
          } else if (bucket.count >= rule.max_attempts) {
            retry = Math.max(retry, 900);
          }
        }
        return { data: { allowed: retry === 0, retry_after_seconds: retry }, error: null };
      }

      if (fn === 'record_registration_failure') {
        const rules =
          (args.p_keys as Array<{
            key: string;
            max_attempts: number;
            lock_seconds: number;
          }>) ?? [];
        let retry = 0;
        for (const rule of rules) {
          const prev = rateBuckets.get(rule.key) ?? { count: 0, lockedUntil: null };
          const nextCount = prev.count + 1;
          const lockedUntil =
            nextCount >= rule.max_attempts
              ? now + rule.lock_seconds * 1000
              : prev.lockedUntil;
          rateBuckets.set(rule.key, { count: nextCount, lockedUntil });
          if (lockedUntil && lockedUntil > now) {
            retry = Math.max(retry, Math.ceil((lockedUntil - now) / 1000));
          }
        }
        return { data: { locked: retry > 0, retry_after_seconds: retry }, error: null };
      }

      if (fn === 'clear_registration_rate_limit') {
        const keys = (args.p_keys as string[]) ?? [];
        for (const k of keys) rateBuckets.delete(k);
        return { data: null, error: null };
      }

      if (fn === 'validate_parent_invitation_codes') {
        const key = `${String(args.p_school_code)}:${String(args.p_personal_code)}`;
        const inv = invitations.get(key);
        if (!inv || inv.status !== 'pending' || new Date(inv.expires_at).getTime() <= now) {
          return { data: { valid: false }, error: null };
        }
        return {
          data: {
            valid: true,
            school_id: inv.school_id,
            invitation_id: inv.id,
            expires_at: inv.expires_at,
          },
          error: null,
        };
      }

      if (fn === 'get_auth_user_status_by_email') {
        const email = String(args.p_email ?? '').toLowerCase();
        for (const u of authUsers.values()) {
          if (u.email === email) {
            return {
              data: {
                found: true,
                user_id: u.id,
                email_confirmed: Boolean(u.email_confirmed_at),
              },
              error: null,
            };
          }
        }
        return { data: { found: false }, error: null };
      }

      if (fn === 'upsert_pending_parent_registration') {
        const userId = String(args.p_user_id);
        pendingRegistrations.set(userId, {
          user_id: userId,
          school_id: String(args.p_school_id),
          invitation_id: String(args.p_invitation_id),
          school_code: String(args.p_school_code),
          encrypted_personal_code: String(args.p_encrypted_personal_code),
          expires_at: String(args.p_expires_at),
        });
        return { data: null, error: null };
      }

      if (fn === 'get_pending_parent_registration') {
        const pending = pendingRegistrations.get(String(args.p_user_id));
        if (!pending) return { data: { found: false }, error: null };
        return { data: { found: true, ...pending }, error: null };
      }

      if (fn === 'delete_pending_parent_registration') {
        pendingRegistrations.delete(String(args.p_user_id));
        return { data: null, error: null };
      }

      if (fn === 'consume_parent_invitation') {
        const key = `${String(args.p_school_code)}:${String(args.p_personal_code)}`;
        const parentUserId = String(args.p_parent_user_id);
        const inv = invitations.get(key);
        if (
          !inv ||
          inv.status !== 'pending' ||
          new Date(inv.expires_at).getTime() <= now ||
          !authUsers.has(parentUserId)
        ) {
          return { data: { ok: false }, error: null };
        }
        inv.status = 'consumed';
        parentsChildren.add(`${parentUserId}:${inv.child_id}`);
        return {
          data: {
            ok: true,
            invitation_id: inv.id,
            school_id: inv.school_id,
            child_id: inv.child_id,
          },
          error: null,
        };
      }

      return { data: null, error: { message: `Unknown RPC: ${fn}` } };
    }),
    from: (table: string) => ({
      select: () => ({
        eq: (_col: string, id: string) => ({
          maybeSingle: async () => {
            if (table === 'users') {
              return { data: publicUsers.get(id) ?? null, error: null };
            }
            return { data: null, error: null };
          },
        }),
      }),
      upsert: async (values: Record<string, unknown>) => {
        if (table === 'users') {
          publicUsers.set(String(values.id), {
            role: String(values.role),
            active: Boolean(values.active),
          });
        }
        return { error: null };
      },
    }),
    auth: {
      getUser: vi.fn(async (jwt: string) => {
        const user = authUsers.get(jwt);
        if (!user) return { data: { user: null }, error: { message: 'Invalid JWT' } };
        return {
          data: {
            user: {
              id: user.id,
              email: user.email,
              email_confirmed_at: user.email_confirmed_at,
            },
          },
          error: null,
        };
      }),
      admin: {
        updateUserById: vi.fn(async (id: string, attrs: { password?: string }) => {
          const user = authUsers.get(id);
          if (user && attrs.password) user.password = attrs.password;
          return { error: null };
        }),
        deleteUser: vi.fn(async (id: string) => {
          authUsers.delete(id);
          return { error: null };
        }),
      },
    },
  };

  let nextUserSeq = 1;
  const authClient = {
    auth: {
      signUp: vi.fn(
        async ({
          email,
          password,
          options,
        }: {
          email: string;
          password: string;
          options?: { emailRedirectTo?: string };
        }) => {
          const id = `user-${nextUserSeq++}`;
          authUsers.set(id, {
            id,
            email,
            email_confirmed_at: null,
            password,
          });
          signUpCalls.push({ email, emailRedirectTo: options?.emailRedirectTo });
          return {
            data: { user: { id, identities: [{}] } },
            error: null,
          };
        },
      ),
      resend: vi.fn(
        async ({
          email,
          options,
        }: {
          type: 'signup';
          email: string;
          options?: { emailRedirectTo?: string };
        }) => {
          resendCalls.push({ email, emailRedirectTo: options?.emailRedirectTo });
          return { error: null };
        },
      ),
    },
  };

  return {
    adminClient,
    authClient,
    authUsers,
    publicUsers,
    pendingRegistrations,
    parentsChildren,
    invitations,
    signUpCalls,
    resendCalls,
  };
}

describe('Edge Functions de registro y vinculación', () => {
  let consoleErrorSpy: ReturnType<typeof vi.spyOn>;

  beforeEach(() => {
    consoleErrorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
  });

  afterEach(() => {
    consoleErrorSpy.mockRestore();
  });

  it('cifra y descifra códigos personales con AES-256-GCM y rechaza manipulación', async () => {
    const secret = 'server-only-secret-key-for-tests';
    const encrypted = await encryptPersonalCode('A7B9K2M4P8', secret);
    expect(encrypted).not.toContain('A7B9K2M4P8');
    await expect(decryptPersonalCode(encrypted, secret)).resolves.toBe('A7B9K2M4P8');

    const parts = encrypted.split(':');
    const cipherChars = parts[2].split('');
    cipherChars[5] = cipherChars[5] === 'A' ? 'B' : 'A';
    const tampered = `${parts[0]}:${parts[1]}:${cipherChars.join('')}`;
    await expect(decryptPersonalCode(tampered, secret)).rejects.toThrow();
  });

  it('resuelve emailRedirectTo solo desde allowlist de servidor e ignora orígenes no permitidos', () => {
    const env = createTestEnv({ APP_PUBLIC_URL: '' });
    expect(
      resolveAllowedEmailRedirectTo('https://attacker.example', env),
    ).toBe('https://familia.llumitaula.es/registro/verificado');
  });

  it('completa el ciclo registro -> verificación de correo -> consumo atómico sin guardar el código en claro', async () => {
    const store = createFakeStore();
    const env = createTestEnv();

    const regReq = new Request('https://example.supabase.co/functions/v1/register-parent', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        origin: 'https://familia.llumitaula.es',
        'x-forwarded-for': '203.0.113.10',
      },
      body: JSON.stringify({
        schoolCode: 'ceip-sol-26',
        personalCode: 'a7b9-k2m4-p8',
        email: 'Madre@Ejemplo.es',
        password: 'ComedorSeguro2026',
        redirectTo: 'https://evil.example/steal',
      }),
    });

    const regRes = await handleRegisterParent(regReq, {
      adminClient: store.adminClient,
      authClient: store.authClient,
      env,
    });
    expect(regRes.status).toBe(200);
    await expect(regRes.json()).resolves.toEqual({
      ok: true,
      status: 'verification_pending',
      email: 'madre@ejemplo.es',
    });

    // No se consumió aún la invitación ni se creó vínculo en parents_children
    expect(store.invitations.get('CEIP-SOL-26:A7B9K2M4P8')?.status).toBe('pending');
    expect(store.parentsChildren.size).toBe(0);
    expect(store.signUpCalls[0]?.emailRedirectTo).toBe(
      'https://familia.llumitaula.es/registro/verificado',
    );

    // El código personal en pending_parent_registrations está cifrado (nunca en claro)
    const pending = store.pendingRegistrations.get('user-1');
    expect(pending).toBeDefined();
    expect(pending?.encrypted_personal_code).not.toContain('A7B9K2M4P8');

    // Antes de verificar el correo, finalize-parent-registration debe denegar (403)
    const unverifiedFinalizeReq = new Request(
      'https://example.supabase.co/functions/v1/finalize-parent-registration',
      {
        method: 'POST',
        headers: { Authorization: 'Bearer user-1' },
      },
    );
    const unverifiedFinalizeRes = await handleFinalizeParentRegistration(
      unverifiedFinalizeReq,
      { adminClient: store.adminClient, env },
    );
    expect(unverifiedFinalizeRes.status).toBe(403);
    await expect(unverifiedFinalizeRes.json()).resolves.toEqual({
      error: EMAIL_VERIFICATION_REQUIRED_MESSAGE,
    });
    expect(store.parentsChildren.size).toBe(0);

    // Simular confirmación de correo y finalizar consumo atómico
    const authUser = store.authUsers.get('user-1')!;
    authUser.email_confirmed_at = new Date().toISOString();

    const finalizeReq = new Request(
      'https://example.supabase.co/functions/v1/finalize-parent-registration',
      {
        method: 'POST',
        headers: { Authorization: 'Bearer user-1' },
      },
    );
    const finalizeRes = await handleFinalizeParentRegistration(finalizeReq, {
      adminClient: store.adminClient,
      env,
    });
    expect(finalizeRes.status).toBe(200);
    await expect(finalizeRes.json()).resolves.toEqual({
      ok: true,
      status: 'consumed',
      schoolId: 'school-1',
      childId: 'child-1',
    });

    expect(store.invitations.get('CEIP-SOL-26:A7B9K2M4P8')?.status).toBe('consumed');
    expect(store.parentsChildren.has('user-1:child-1')).toBe(true);
    expect(store.pendingRegistrations.has('user-1')).toBe(false);
  });

  it('devuelve errores uniformes sin enumeración y bloquea tras intentos fallidos en register-parent', async () => {
    const store = createFakeStore();
    const env = createTestEnv();

    const badAttempts = [
      { schoolCode: 'NO-EXISTE', personalCode: 'A7B9K2M4P8' },
      { schoolCode: 'CEIP-SOL-26', personalCode: 'INCORRECTO1' },
      { schoolCode: 'CEIP-SOL-26', personalCode: 'EXPIRED123' },
      { schoolCode: 'CEIP-SOL-26', personalCode: 'INCORRECTO2' },
      { schoolCode: 'CEIP-SOL-26', personalCode: 'INCORRECTO3' },
    ];

    for (const attempt of badAttempts) {
      const req = new Request('https://example.supabase.co/functions/v1/register-parent', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-forwarded-for': '203.0.113.55',
        },
        body: JSON.stringify({
          ...attempt,
          email: 'familia@ejemplo.es',
          password: 'ComedorSeguro2026',
        }),
      });
      const res = await handleRegisterParent(req, {
        adminClient: store.adminClient,
        authClient: store.authClient,
        env,
      });
      expect(res.status).toBe(400);
      await expect(res.json()).resolves.toEqual({
        error: UNIFORM_INVALID_CODES_MESSAGE,
      });
    }

    // 5º intento fallido contra el mismo colegio/IP dispara bloqueo (429)
    const fifthReq = new Request(
      'https://example.supabase.co/functions/v1/register-parent',
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-forwarded-for': '203.0.113.55',
        },
        body: JSON.stringify({
          schoolCode: 'CEIP-SOL-26',
          personalCode: 'INCORRECTO5',
          email: 'familia@ejemplo.es',
          password: 'ComedorSeguro2026',
        }),
      },
    );
    const fifthRes = await handleRegisterParent(fifthReq, {
      adminClient: store.adminClient,
      authClient: store.authClient,
      env,
    });
    expect(fifthRes.status).toBe(429);
    expect(fifthRes.headers.get('Retry-After')).toBeTruthy();
    await expect(fifthRes.json()).resolves.toEqual({
      error: RATE_LIMIT_MESSAGE,
    });

    // Ningún log debe contener códigos ni contraseñas
    const loggedText = consoleErrorSpy.mock.calls.flat().join(' ');
    expect(loggedText).not.toContain('A7B9K2M4P8');
    expect(loggedText).not.toContain('ComedorSeguro2026');
  });

  it('impide registrar de nuevo un correo ya confirmado sin sobrescribir la cuenta', async () => {
    const store = createFakeStore();
    const env = createTestEnv();
    store.authUsers.set('user-existing', {
      id: 'user-existing',
      email: 'ya@ejemplo.es',
      email_confirmed_at: new Date().toISOString(),
      password: 'OldPassword123',
    });
    store.publicUsers.set('user-existing', { role: 'parent', active: true });

    const req = new Request('https://example.supabase.co/functions/v1/register-parent', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-forwarded-for': '203.0.113.70',
      },
      body: JSON.stringify({
        schoolCode: 'CEIP-SOL-26',
        personalCode: 'A7B9K2M4P8',
        email: 'ya@ejemplo.es',
        password: 'ComedorSeguro2026',
      }),
    });

    const res = await handleRegisterParent(req, {
      adminClient: store.adminClient,
      authClient: store.authClient,
      env,
    });
    expect(res.status).toBe(409);
    await expect(res.json()).resolves.toEqual({
      error: ACCOUNT_ALREADY_EXISTS_MESSAGE,
    });
    expect(store.authUsers.get('user-existing')?.password).toBe('OldPassword123');
  });

  it('resend-parent-verification responde de forma uniforme y aplica rate limiting', async () => {
    const store = createFakeStore();
    const env = createTestEnv();

    for (let i = 0; i < 3; i++) {
      const req = new Request(
        'https://example.supabase.co/functions/v1/resend-parent-verification',
        {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'x-forwarded-for': '203.0.113.80',
          },
          body: JSON.stringify({ email: 'desconocido@ejemplo.es' }),
        },
      );
      const res = await handleResendParentVerification(req, {
        adminClient: store.adminClient,
        authClient: store.authClient,
        env,
      });
      expect(res.status).toBe(200);
      await expect(res.json()).resolves.toEqual({
        ok: true,
        message: UNIFORM_RESEND_MESSAGE,
      });
    }

    const fourthReq = new Request(
      'https://example.supabase.co/functions/v1/resend-parent-verification',
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-forwarded-for': '203.0.113.80',
        },
        body: JSON.stringify({ email: 'desconocido@ejemplo.es' }),
      },
    );
    const fourthRes = await handleResendParentVerification(fourthReq, {
      adminClient: store.adminClient,
      authClient: store.authClient,
      env,
    });
    expect(fourthRes.status).toBe(429);
    expect(store.resendCalls).toHaveLength(0);
  });

  it('link-child exige sesión verificada y activa, aplica rate limit y vincula hijos adicionales', async () => {
    const store = createFakeStore();
    const env = createTestEnv();

    // Sin JWT -> 401
    const unauthRes = await handleLinkChild(
      new Request('https://example.supabase.co/functions/v1/link-child', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          schoolCode: 'CEIP-SOL-26',
          personalCode: 'K9M2P4Q7R8',
        }),
      }),
      { adminClient: store.adminClient, env },
    );
    expect(unauthRes.status).toBe(401);
    await expect(unauthRes.json()).resolves.toEqual({ error: UNAUTHORIZED_MESSAGE });

    // Usuario sin correo verificado -> 403
    store.authUsers.set('jwt-unverified', {
      id: 'jwt-unverified',
      email: 'unverified@ejemplo.es',
      email_confirmed_at: null,
      password: 'Password1234',
    });
    store.publicUsers.set('jwt-unverified', { role: 'parent', active: true });

    const unverifiedRes = await handleLinkChild(
      new Request('https://example.supabase.co/functions/v1/link-child', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: 'Bearer jwt-unverified',
        },
        body: JSON.stringify({
          schoolCode: 'CEIP-SOL-26',
          personalCode: 'K9M2P4Q7R8',
        }),
      }),
      { adminClient: store.adminClient, env },
    );
    expect(unverifiedRes.status).toBe(403);
    await expect(unverifiedRes.json()).resolves.toEqual({
      error: EMAIL_VERIFICATION_REQUIRED_MESSAGE,
    });

    // Usuario desactivado o no parent -> 403
    store.authUsers.set('jwt-inactive', {
      id: 'jwt-inactive',
      email: 'inactive@ejemplo.es',
      email_confirmed_at: new Date().toISOString(),
      password: 'Password1234',
    });
    store.publicUsers.set('jwt-inactive', { role: 'parent', active: false });

    const inactiveRes = await handleLinkChild(
      new Request('https://example.supabase.co/functions/v1/link-child', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: 'Bearer jwt-inactive',
        },
        body: JSON.stringify({
          schoolCode: 'CEIP-SOL-26',
          personalCode: 'K9M2P4Q7R8',
        }),
      }),
      { adminClient: store.adminClient, env },
    );
    expect(inactiveRes.status).toBe(403);
    await expect(inactiveRes.json()).resolves.toEqual({
      error: FORBIDDEN_PARENT_MESSAGE,
    });

    // Padre verificado y activo vincula segundo hijo con éxito
    store.authUsers.set('jwt-parent', {
      id: 'jwt-parent',
      email: 'parent@ejemplo.es',
      email_confirmed_at: new Date().toISOString(),
      password: 'Password1234',
    });
    store.publicUsers.set('jwt-parent', { role: 'parent', active: true });

    const okRes = await handleLinkChild(
      new Request('https://example.supabase.co/functions/v1/link-child', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: 'Bearer jwt-parent',
          'x-forwarded-for': '203.0.113.99',
        },
        body: JSON.stringify({
          schoolCode: 'ceip-sol-26',
          personalCode: 'k9m2-p4q7-r8',
        }),
      }),
      { adminClient: store.adminClient, env },
    );
    expect(okRes.status).toBe(200);
    await expect(okRes.json()).resolves.toEqual({
      ok: true,
      schoolId: 'school-1',
      childId: 'child-2',
    });
    expect(store.parentsChildren.has('jwt-parent:child-2')).toBe(true);

    // Reintentar el mismo código (ya consumido) y acumular intentos fallidos hasta bloqueo (429)
    for (let i = 0; i < 4; i++) {
      const failRes = await handleLinkChild(
        new Request('https://example.supabase.co/functions/v1/link-child', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: 'Bearer jwt-parent',
            'x-forwarded-for': '203.0.113.99',
          },
          body: JSON.stringify({
            schoolCode: 'CEIP-SOL-26',
            personalCode: 'K9M2P4Q7R8',
          }),
        }),
        { adminClient: store.adminClient, env },
      );
      expect(failRes.status).toBe(400);
      await expect(failRes.json()).resolves.toEqual({
        error: UNIFORM_INVALID_CODES_MESSAGE,
      });
    }

    const lockedRes = await handleLinkChild(
      new Request('https://example.supabase.co/functions/v1/link-child', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: 'Bearer jwt-parent',
          'x-forwarded-for': '203.0.113.99',
        },
        body: JSON.stringify({
          schoolCode: 'CEIP-SOL-26',
          personalCode: 'OTROFALLO1',
        }),
      }),
      { adminClient: store.adminClient, env },
    );
    expect(lockedRes.status).toBe(429);
    await expect(lockedRes.json()).resolves.toEqual({ error: RATE_LIMIT_MESSAGE });
  });
});
