import { supabase } from '../lib/supabase';
import {
  normalizeEmail,
  normalizePersonalCode,
  normalizeSchoolCode,
} from '../lib/registration-validation';

export interface RegisterParentInput {
  schoolCode: string;
  personalCode: string;
  email: string;
  password: string;
}

export interface RegisterParentResult {
  ok: true;
  status: 'verification_pending';
  email: string;
}

export interface LinkChildInput {
  schoolCode: string;
  personalCode: string;
}

export interface LinkChildResult {
  ok: true;
  childId: string;
  schoolId: string;
}

export interface FinalizeRegistrationResult {
  ok: true;
  status: 'none' | 'consumed';
  childId?: string;
  schoolId?: string;
}

const DEFAULT_ERROR_MESSAGE =
  'No se pudo completar la operación. Comprueba tu conexión e inténtalo de nuevo.';

export class RegistrationApiError extends Error {
  readonly status: number;

  constructor(message: string, status: number) {
    super(message);
    this.name = 'RegistrationApiError';
    this.status = status;
  }
}

function getSupabaseEnv(): { url: string; anonKey: string } {
  const url = (import.meta.env.VITE_SUPABASE_URL as string | undefined)?.trim().replace(/\/+$/, '');
  const anonKey = (import.meta.env.VITE_SUPABASE_ANON_KEY as string | undefined)?.trim();

  if (!url || !anonKey) {
    throw new RegistrationApiError(
      'Servicio no configurado correctamente. Contacta con el centro.',
      500,
    );
  }

  return { url, anonKey };
}

async function callEdgeFunction<T>(
  functionName: string,
  payload: Record<string, unknown>,
  accessToken?: string,
): Promise<T> {
  const { url, anonKey } = getSupabaseEnv();
  const bearer = accessToken || anonKey;

  let response: Response;
  try {
    response = await fetch(`${url}/functions/v1/${functionName}`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        apikey: anonKey,
        Authorization: `Bearer ${bearer}`,
      },
      body: JSON.stringify(payload),
    });
  } catch {
    throw new RegistrationApiError(
      'Error de conexión. Comprueba tu conexión e inténtalo de nuevo.',
      0,
    );
  }

  let data: Record<string, unknown> | null = null;
  try {
    data = (await response.json()) as Record<string, unknown>;
  } catch {
    data = null;
  }

  if (!response.ok) {
    const serverMessage =
      data && typeof data.error === 'string' && data.error.trim().length > 0
        ? data.error
        : DEFAULT_ERROR_MESSAGE;
    throw new RegistrationApiError(serverMessage, response.status);
  }

  return (data ?? {}) as T;
}

async function getActiveAccessToken(): Promise<string> {
  const { data, error } = await supabase.auth.getSession();
  const token = data.session?.access_token;
  if (error || !token) {
    throw new RegistrationApiError(
      'Tu sesión ha caducado. Inicia sesión de nuevo.',
      401,
    );
  }
  return token;
}

export const RegistrationService = {
  registerParent: async (
    input: RegisterParentInput,
  ): Promise<RegisterParentResult> => {
    return callEdgeFunction<RegisterParentResult>('register-parent', {
      schoolCode: normalizeSchoolCode(input.schoolCode),
      personalCode: normalizePersonalCode(input.personalCode),
      email: normalizeEmail(input.email),
      password: input.password,
    });
  },

  resendVerificationEmail: async (
    email: string,
  ): Promise<{ ok: boolean; message: string }> => {
    return callEdgeFunction<{ ok: boolean; message: string }>(
      'resend-parent-verification',
      {
        email: normalizeEmail(email),
      },
    );
  },

  hasPendingRegistration: async (): Promise<boolean> => {
    const { data, error } = await supabase.rpc('has_pending_parent_registration');
    if (error) {
      return false;
    }
    return Boolean(data);
  },

  finalizePendingRegistration: async (): Promise<FinalizeRegistrationResult> => {
    const accessToken = await getActiveAccessToken();
    return callEdgeFunction<FinalizeRegistrationResult>(
      'finalize-parent-registration',
      {},
      accessToken,
    );
  },

  linkChild: async (input: LinkChildInput): Promise<LinkChildResult> => {
    const accessToken = await getActiveAccessToken();
    return callEdgeFunction<LinkChildResult>(
      'link-child',
      {
        schoolCode: normalizeSchoolCode(input.schoolCode),
        personalCode: normalizePersonalCode(input.personalCode),
      },
      accessToken,
    );
  },

  verifyEmailWithTokenHash: async (tokenHash: string): Promise<void> => {
    const { error } = await supabase.auth.verifyOtp({
      token_hash: tokenHash,
      type: 'signup',
    });
    if (error) {
      throw new RegistrationApiError(
        'El enlace de verificación no es válido o ha caducado.',
        400,
      );
    }
  },
};
