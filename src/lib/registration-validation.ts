export const UNIFORM_INVALID_CODES_MESSAGE =
  'Los códigos introducidos no son válidos o han caducado';

export const PASSWORD_MIN_LENGTH = 10;
export const PASSWORD_MAX_LENGTH = 128;

export interface PasswordRequirements {
  minLength: boolean;
  maxLength: boolean;
  hasUppercase: boolean;
  hasLowercase: boolean;
  hasNumber: boolean;
  notContainsEmail: boolean;
  isValid: boolean;
  error: string | null;
}

export function normalizeSchoolCode(value: string): string {
  return value.trim().toUpperCase();
}

export function normalizePersonalCode(value: string): string {
  return value.trim().toUpperCase().replace(/[\s-]+/g, '');
}

export function normalizeEmail(value: string): string {
  return value.trim().toLowerCase();
}

export function isValidEmail(email: string): boolean {
  const normalized = normalizeEmail(email);
  if (!normalized || normalized.length > 254) return false;
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(normalized);
}

export function getPasswordRequirements(
  password: string,
  email = '',
): PasswordRequirements {
  const minLength = password.length >= PASSWORD_MIN_LENGTH;
  const maxLength = password.length <= PASSWORD_MAX_LENGTH;
  const hasUppercase = /[A-Z]/.test(password);
  const hasLowercase = /[a-z]/.test(password);
  const hasNumber = /[0-9]/.test(password);

  const localPart = normalizeEmail(email).split('@')[0]?.trim() ?? '';
  const notContainsEmail =
    localPart.length < 4 || !password.toLowerCase().includes(localPart);

  let error: string | null = null;
  if (!minLength || !maxLength) {
    error = `La contraseña debe tener entre ${PASSWORD_MIN_LENGTH} y ${PASSWORD_MAX_LENGTH} caracteres.`;
  } else if (!hasUppercase || !hasLowercase || !hasNumber) {
    error =
      'La contraseña debe incluir al menos una mayúscula, una minúscula y un número.';
  } else if (!notContainsEmail) {
    error = 'La contraseña no puede contener tu dirección de correo.';
  }

  return {
    minLength,
    maxLength,
    hasUppercase,
    hasLowercase,
    hasNumber,
    notContainsEmail,
    isValid: error === null,
    error,
  };
}

export interface RegistrationFormValues {
  schoolCode: string;
  personalCode: string;
  email: string;
  password: string;
  confirmPassword: string;
}

export function validateRegistrationForm(
  values: RegistrationFormValues,
): string | null {
  if (!normalizeSchoolCode(values.schoolCode) || !normalizePersonalCode(values.personalCode)) {
    return UNIFORM_INVALID_CODES_MESSAGE;
  }

  if (!isValidEmail(values.email)) {
    return 'Introduce un correo electrónico válido.';
  }

  const passwordCheck = getPasswordRequirements(values.password, values.email);
  if (!passwordCheck.isValid) {
    return passwordCheck.error;
  }

  if (values.password !== values.confirmPassword) {
    return 'Las contraseñas no coinciden.';
  }

  return null;
}

export function validateLinkChildForm(values: {
  schoolCode: string;
  personalCode: string;
}): string | null {
  if (!normalizeSchoolCode(values.schoolCode) || !normalizePersonalCode(values.personalCode)) {
    return UNIFORM_INVALID_CODES_MESSAGE;
  }
  return null;
}
