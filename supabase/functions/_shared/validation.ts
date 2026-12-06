import type { EnvGetter } from './cors.ts';

export const UNIFORM_INVALID_CODES_MESSAGE =
  'Los códigos introducidos no son válidos o han caducado';

export const RATE_LIMIT_MESSAGE =
  'Demasiados intentos fallidos. Espera unos minutos antes de intentarlo de nuevo.';

export const EMAIL_VERIFICATION_REQUIRED_MESSAGE =
  'Debes verificar tu correo electrónico antes de continuar.';

export const ACCOUNT_ALREADY_EXISTS_MESSAGE =
  'Ya existe una cuenta registrada con este correo. Si ya tienes cuenta de familia, inicia sesión y usa «Vincular otro hijo/a».';

export const INVALID_EMAIL_MESSAGE = 'Introduce un correo electrónico válido.';

export const GENERIC_REGISTRATION_ERROR_MESSAGE =
  'No se pudo completar el registro en este momento. Inténtalo de nuevo más tarde.';

export const GENERIC_LINK_ERROR_MESSAGE =
  'No se pudo completar la vinculación en este momento. Inténtalo de nuevo más tarde.';

export const UNAUTHORIZED_MESSAGE = 'Sesión no válida o expirada.';

export const FORBIDDEN_PARENT_MESSAGE =
  'Acceso restringido a cuentas de familia activas y verificadas.';

export function normalizeSchoolCode(value: unknown): string {
  return typeof value === 'string' ? value.trim().toUpperCase() : '';
}

export function normalizePersonalCode(value: unknown): string {
  return typeof value === 'string'
    ? value.trim().toUpperCase().replace(/[\s-]+/g, '')
    : '';
}

export function normalizeEmail(value: unknown): string {
  return typeof value === 'string' ? value.trim().toLowerCase() : '';
}

export function isValidEmail(email: string): boolean {
  if (!email || email.length > 254) return false;
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email);
}

export function validatePasswordPolicy(
  password: unknown,
  email?: string,
): { valid: boolean; error?: string } {
  if (typeof password !== 'string') {
    return {
      valid: false,
      error: 'La contraseña debe tener al menos 10 caracteres.',
    };
  }
  if (password.length < 10 || password.length > 128) {
    return {
      valid: false,
      error: 'La contraseña debe tener entre 10 y 128 caracteres.',
    };
  }
  if (!/[A-Z]/.test(password) || !/[a-z]/.test(password) || !/[0-9]/.test(password)) {
    return {
      valid: false,
      error:
        'La contraseña debe incluir al menos una mayúscula, una minúscula y un número.',
    };
  }
  if (email) {
    const localPart = email.split('@')[0]?.trim().toLowerCase();
    if (localPart && localPart.length >= 4 && password.toLowerCase().includes(localPart)) {
      return {
        valid: false,
        error: 'La contraseña no puede contener tu dirección de correo.',
      };
    }
  }
  return { valid: true };
}

function isSafeRedirectOrigin(candidate: string): boolean {
  try {
    const parsed = new URL(candidate);
    if (parsed.protocol === 'https:') return true;
    if (
      parsed.protocol === 'http:' &&
      (parsed.hostname === 'localhost' || parsed.hostname === '127.0.0.1')
    ) {
      return true;
    }
    return false;
  } catch {
    return false;
  }
}

/**
 * Resuelve la URL de redirección post-verificación únicamente desde variables de
 * entorno/allowlist del servidor; nunca confía en redirectTo enviado por el cliente.
 */
export function resolveAllowedEmailRedirectTo(
  requestOrigin: string | null,
  env: EnvGetter,
): string | undefined {
  const publicUrl = env('APP_PUBLIC_URL')?.trim().replace(/\/+$/, '');
  if (publicUrl && isSafeRedirectOrigin(publicUrl)) {
    return `${publicUrl}/registro/verificado`;
  }

  const allowedOrigins = (env('ALLOWED_APP_ORIGINS') ?? '')
    .split(',')
    .map((item) => item.trim().replace(/\/+$/, ''))
    .filter((item) => item.length > 0 && isSafeRedirectOrigin(item));

  if (allowedOrigins.length === 0) {
    return undefined;
  }

  const normalizedOrigin = requestOrigin?.trim().replace(/\/+$/, '') ?? '';
  if (normalizedOrigin && allowedOrigins.includes(normalizedOrigin)) {
    return `${normalizedOrigin}/registro/verificado`;
  }

  return `${allowedOrigins[0]}/registro/verificado`;
}
