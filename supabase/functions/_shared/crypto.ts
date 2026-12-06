import type { EnvGetter } from './cors.ts';

const encoder = new TextEncoder();
const decoder = new TextDecoder();

function toBase64Url(bytes: Uint8Array): string {
  let binary = '';
  for (const byte of bytes) {
    binary += String.fromCharCode(byte);
  }
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');
}

function fromBase64Url(encoded: string): Uint8Array {
  const padded = encoded.replace(/-/g, '+').replace(/_/g, '/');
  const padLen = (4 - (padded.length % 4)) % 4;
  const binary = atob(padded + '='.repeat(padLen));
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

function toHex(bytes: ArrayBuffer | Uint8Array): string {
  const view = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  return Array.from(view, (b) => b.toString(16).padStart(2, '0')).join('');
}

async function deriveAesKey(secret: string): Promise<CryptoKey> {
  const baseKey = await crypto.subtle.importKey(
    'raw',
    encoder.encode(secret),
    'HKDF',
    false,
    ['deriveKey'],
  );

  return crypto.subtle.deriveKey(
    {
      name: 'HKDF',
      hash: 'SHA-256',
      salt: encoder.encode('llumitaula-family-registration-salt-v1'),
      info: encoder.encode('llumitaula-pending-personal-code-v1'),
    },
    baseKey,
    { name: 'AES-GCM', length: 256 },
    false,
    ['encrypt', 'decrypt'],
  );
}

export async function hmacSha256Hex(secret: string, value: string): Promise<string> {
  const key = await crypto.subtle.importKey(
    'raw',
    encoder.encode(secret),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign'],
  );
  const signature = await crypto.subtle.sign('HMAC', key, encoder.encode(value));
  return toHex(signature);
}

export async function encryptPersonalCode(
  plaintext: string,
  secret: string,
): Promise<string> {
  if (!secret) {
    throw new Error('Missing server encryption secret');
  }
  const key = await deriveAesKey(secret);
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const ciphertext = await crypto.subtle.encrypt(
    { name: 'AES-GCM', iv },
    key,
    encoder.encode(plaintext),
  );
  return `v1:${toBase64Url(iv)}:${toBase64Url(new Uint8Array(ciphertext))}`;
}

export async function decryptPersonalCode(
  payload: string,
  secret: string,
): Promise<string> {
  if (!secret) {
    throw new Error('Missing server encryption secret');
  }
  const parts = payload.split(':');
  if (parts.length !== 3 || parts[0] !== 'v1') {
    throw new Error('Invalid encrypted payload format');
  }
  const iv = fromBase64Url(parts[1]);
  const ciphertext = fromBase64Url(parts[2]);
  const key = await deriveAesKey(secret);
  const plaintext = await crypto.subtle.decrypt(
    { name: 'AES-GCM', iv },
    key,
    ciphertext,
  );
  return decoder.decode(plaintext);
}

export function getEncryptionSecret(env: EnvGetter): string {
  const secret =
    env('REGISTRATION_ENCRYPTION_KEY')?.trim() ||
    env('SUPABASE_SERVICE_ROLE_KEY')?.trim() ||
    '';
  if (!secret) {
    throw new Error('Server encryption secret is not configured');
  }
  return secret;
}

export function getRateLimitPepper(env: EnvGetter): string {
  const pepper =
    env('RATE_LIMIT_PEPPER')?.trim() ||
    env('REGISTRATION_ENCRYPTION_KEY')?.trim() ||
    env('SUPABASE_SERVICE_ROLE_KEY')?.trim() ||
    '';
  if (!pepper) {
    throw new Error('Server rate-limit pepper is not configured');
  }
  return pepper;
}
