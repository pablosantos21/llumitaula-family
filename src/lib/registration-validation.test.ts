import { describe, expect, it } from 'vitest';
import {
  getPasswordRequirements,
  isValidEmail,
  normalizeEmail,
  normalizePersonalCode,
  normalizeSchoolCode,
  UNIFORM_INVALID_CODES_MESSAGE,
  validateLinkChildForm,
  validateRegistrationForm,
} from './registration-validation';

describe('registration-validation', () => {
  it('normaliza códigos de colegio, códigos personales y correos', () => {
    expect(normalizeSchoolCode('  ceip-sol-26 ')).toBe('CEIP-SOL-26');
    expect(normalizePersonalCode(' abcd-efgh 23 ')).toBe('ABCDEFGH23');
    expect(normalizeEmail('  Familia@Ejemplo.COM ')).toBe('familia@ejemplo.com');
  });

  it('valida formatos de correo electrónico', () => {
    expect(isValidEmail('madre@ejemplo.es')).toBe(true);
    expect(isValidEmail('sin-arroba.es')).toBe(false);
    expect(isValidEmail('usuario@')).toBe(false);
  });

  it('exige política de contraseña segura y distinta del correo', () => {
    expect(getPasswordRequirements('corta1A', 'familia@ejemplo.com').isValid).toBe(
      false,
    );
    expect(
      getPasswordRequirements('sinmayusculas123', 'familia@ejemplo.com').isValid,
    ).toBe(false);
    expect(
      getPasswordRequirements('SINMINUSCULAS123', 'familia@ejemplo.com').isValid,
    ).toBe(false);
    expect(
      getPasswordRequirements('SinNumerosSeguro', 'familia@ejemplo.com').isValid,
    ).toBe(false);
    expect(
      getPasswordRequirements('Familia2026Clave', 'familia@ejemplo.com').isValid,
    ).toBe(false);
    expect(
      getPasswordRequirements('ComedorSeguro2026', 'familia@ejemplo.com').isValid,
    ).toBe(true);
  });

  it('devuelve el mensaje uniforme si falta cualquiera de los dos códigos', () => {
    expect(
      validateRegistrationForm({
        schoolCode: '',
        personalCode: 'A7B9K2M4P8',
        email: 'madre@ejemplo.es',
        password: 'ComedorSeguro2026',
        confirmPassword: 'ComedorSeguro2026',
      }),
    ).toBe(UNIFORM_INVALID_CODES_MESSAGE);

    expect(
      validateRegistrationForm({
        schoolCode: 'CEIP-SOL-26',
        personalCode: '   ',
        email: 'madre@ejemplo.es',
        password: 'ComedorSeguro2026',
        confirmPassword: 'ComedorSeguro2026',
      }),
    ).toBe(UNIFORM_INVALID_CODES_MESSAGE);

    expect(
      validateLinkChildForm({
        schoolCode: 'CEIP-SOL-26',
        personalCode: '',
      }),
    ).toBe(UNIFORM_INVALID_CODES_MESSAGE);
  });

  it('comprueba coincidencia de contraseñas en el formulario de registro', () => {
    expect(
      validateRegistrationForm({
        schoolCode: 'CEIP-SOL-26',
        personalCode: 'A7B9K2M4P8',
        email: 'madre@ejemplo.es',
        password: 'ComedorSeguro2026',
        confirmPassword: 'OtraPassword2026',
      }),
    ).toBe('Las contraseñas no coinciden.');

    expect(
      validateRegistrationForm({
        schoolCode: 'CEIP-SOL-26',
        personalCode: 'A7B9K2M4P8',
        email: 'madre@ejemplo.es',
        password: 'ComedorSeguro2026',
        confirmPassword: 'ComedorSeguro2026',
      }),
    ).toBeNull();
  });
});
