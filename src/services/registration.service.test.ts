import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const { mockGetSession, mockRpc, mockVerifyOtp } = vi.hoisted(() => ({
  mockGetSession: vi.fn(),
  mockRpc: vi.fn(),
  mockVerifyOtp: vi.fn(),
}));

vi.mock('../lib/supabase', () => ({
  supabase: {
    auth: {
      getSession: mockGetSession,
      verifyOtp: mockVerifyOtp,
    },
    rpc: mockRpc,
  },
}));

import {
  RegistrationApiError,
  RegistrationService,
} from './registration.service';

describe('RegistrationService', () => {
  const originalFetch = globalThis.fetch;

  beforeEach(() => {
    vi.clearAllMocks();
    vi.stubEnv('VITE_SUPABASE_URL', 'https://example.supabase.co');
    vi.stubEnv('VITE_SUPABASE_ANON_KEY', 'anon-test-key');
  });

  afterEach(() => {
    globalThis.fetch = originalFetch;
    vi.unstubAllEnvs();
  });

  it('normaliza códigos y correo al invocar register-parent sin exponer service_role', async () => {
    const fetchMock = vi.fn().mockResolvedValue(
      new Response(
        JSON.stringify({
          ok: true,
          status: 'verification_pending',
          email: 'madre@ejemplo.es',
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      ),
    );
    globalThis.fetch = fetchMock;

    const result = await RegistrationService.registerParent({
      schoolCode: ' ceip-sol-26 ',
      personalCode: ' a7b9-k2m4-p8 ',
      email: '  Madre@Ejemplo.ES ',
      password: 'ComedorSeguro2026',
    });

    expect(result).toEqual({
      ok: true,
      status: 'verification_pending',
      email: 'madre@ejemplo.es',
    });

    expect(fetchMock).toHaveBeenCalledWith(
      'https://example.supabase.co/functions/v1/register-parent',
      expect.objectContaining({
        method: 'POST',
        headers: expect.objectContaining({
          apikey: 'anon-test-key',
          Authorization: 'Bearer anon-test-key',
        }),
        body: JSON.stringify({
          schoolCode: 'CEIP-SOL-26',
          personalCode: 'A7B9K2M4P8',
          email: 'madre@ejemplo.es',
          password: 'ComedorSeguro2026',
        }),
      }),
    );
  });

  it('propaga errores uniformes y códigos HTTP de Edge Functions', async () => {
    globalThis.fetch = vi.fn().mockResolvedValue(
      new Response(
        JSON.stringify({
          error: 'Los códigos introducidos no son válidos o han caducado',
        }),
        { status: 400, headers: { 'Content-Type': 'application/json' } },
      ),
    );

    await expect(
      RegistrationService.registerParent({
        schoolCode: 'CEIP-SOL-26',
        personalCode: 'INVALID000',
        email: 'madre@ejemplo.es',
        password: 'ComedorSeguro2026',
      }),
    ).rejects.toMatchObject({
      name: 'RegistrationApiError',
      status: 400,
      message: 'Los códigos introducidos no son válidos o han caducado',
    });
  });

  it('envía el token de sesión del usuario autenticado al vincular un hijo adicional', async () => {
    mockGetSession.mockResolvedValue({
      data: { session: { access_token: 'user-jwt-123' } },
      error: null,
    });
    const fetchMock = vi.fn().mockResolvedValue(
      new Response(
        JSON.stringify({ ok: true, childId: 'child-2', schoolId: 'school-1' }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      ),
    );
    globalThis.fetch = fetchMock;

    const result = await RegistrationService.linkChild({
      schoolCode: 'ceip-sol-26',
      personalCode: 'k9m2-p4q7-r8',
    });

    expect(result).toEqual({
      ok: true,
      childId: 'child-2',
      schoolId: 'school-1',
    });
    expect(fetchMock).toHaveBeenCalledWith(
      'https://example.supabase.co/functions/v1/link-child',
      expect.objectContaining({
        headers: expect.objectContaining({
          Authorization: 'Bearer user-jwt-123',
        }),
      }),
    );
  });

  it('rechaza vinculación si no existe sesión activa', async () => {
    mockGetSession.mockResolvedValue({
      data: { session: null },
      error: null,
    });

    await expect(
      RegistrationService.linkChild({
        schoolCode: 'CEIP-SOL-26',
        personalCode: 'K9M2P4Q7R8',
      }),
    ).rejects.toBeInstanceOf(RegistrationApiError);
  });

  it('consulta has_pending_parent_registration por RPC y devuelve false ante error', async () => {
    mockRpc.mockResolvedValueOnce({ data: true, error: null });
    await expect(RegistrationService.hasPendingRegistration()).resolves.toBe(true);

    mockRpc.mockResolvedValueOnce({ data: null, error: { message: 'RPC error' } });
    await expect(RegistrationService.hasPendingRegistration()).resolves.toBe(false);
  });

  it('verifica correo con token_hash mediante verifyOtp', async () => {
    mockVerifyOtp.mockResolvedValueOnce({ error: null });
    await expect(
      RegistrationService.verifyEmailWithTokenHash('token-hash-123'),
    ).resolves.toBeUndefined();
    expect(mockVerifyOtp).toHaveBeenCalledWith({
      token_hash: 'token-hash-123',
      type: 'signup',
    });
  });
});
