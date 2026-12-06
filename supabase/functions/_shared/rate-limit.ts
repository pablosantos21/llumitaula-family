import { hmacSha256Hex } from './crypto.ts';

export interface RateLimitRule {
  key: string;
  max_attempts: number;
  window_seconds: number;
  lock_seconds: number;
}

export interface RateLimitRpcClient {
  rpc: (
    fn: string,
    args?: Record<string, unknown>,
  ) => Promise<{ data: unknown; error: { message?: string } | null }>;
}

export function extractClientIp(req: Request): string {
  const cfIp = req.headers.get('cf-connecting-ip')?.trim();
  if (cfIp) return cfIp;

  const forwarded = req.headers.get('x-forwarded-for');
  if (forwarded) {
    const first = forwarded.split(',')[0]?.trim();
    if (first) return first;
  }

  const realIp = req.headers.get('x-real-ip')?.trim();
  if (realIp) return realIp;

  return 'unknown';
}

export async function buildRegistrationRateLimitKeys(
  ip: string,
  schoolCode: string,
  pepper: string,
): Promise<RateLimitRule[]> {
  const ipHash = await hmacSha256Hex(pepper, `ip:${ip}`);
  const rules: RateLimitRule[] = [
    {
      key: `reg:ip:${ipHash}`,
      max_attempts: 10,
      window_seconds: 900,
      lock_seconds: 900,
    },
  ];

  const normalizedSchool = schoolCode.trim().toUpperCase();
  const ipSchoolHash = await hmacSha256Hex(
    pepper,
    `ip_school:${ip}:${normalizedSchool || '_empty'}`,
  );
  rules.push({
    key: `reg:ip_school:${ipSchoolHash}`,
    max_attempts: 5,
    window_seconds: 900,
    lock_seconds: 900,
  });

  if (normalizedSchool) {
    const schoolHash = await hmacSha256Hex(pepper, `school:${normalizedSchool}`);
    rules.push({
      key: `reg:school:${schoolHash}`,
      max_attempts: 25,
      window_seconds: 900,
      lock_seconds: 900,
    });
  }

  return rules;
}

export async function buildLinkChildRateLimitKeys(
  userId: string,
  ip: string,
  schoolCode: string,
  pepper: string,
): Promise<RateLimitRule[]> {
  const ipHash = await hmacSha256Hex(pepper, `ip:${ip}`);
  const userHash = await hmacSha256Hex(pepper, `user:${userId}`);
  const normalizedSchool = schoolCode.trim().toUpperCase();
  const userSchoolHash = await hmacSha256Hex(
    pepper,
    `user_school:${userId}:${normalizedSchool || '_empty'}`,
  );

  const rules: RateLimitRule[] = [
    {
      key: `link:user:${userHash}`,
      max_attempts: 5,
      window_seconds: 900,
      lock_seconds: 900,
    },
    {
      key: `link:ip:${ipHash}`,
      max_attempts: 10,
      window_seconds: 900,
      lock_seconds: 900,
    },
    {
      key: `link:user_school:${userSchoolHash}`,
      max_attempts: 5,
      window_seconds: 900,
      lock_seconds: 900,
    },
  ];

  if (normalizedSchool) {
    const schoolHash = await hmacSha256Hex(pepper, `school:${normalizedSchool}`);
    rules.push({
      key: `link:school:${schoolHash}`,
      max_attempts: 25,
      window_seconds: 900,
      lock_seconds: 900,
    });
  }

  return rules;
}

export async function buildResendRateLimitKeys(
  ip: string,
  email: string,
  pepper: string,
): Promise<RateLimitRule[]> {
  const ipHash = await hmacSha256Hex(pepper, `ip:${ip}`);
  const emailHash = await hmacSha256Hex(pepper, `email:${email}`);

  return [
    {
      key: `resend:email:${emailHash}`,
      max_attempts: 3,
      window_seconds: 900,
      lock_seconds: 900,
    },
    {
      key: `resend:ip:${ipHash}`,
      max_attempts: 10,
      window_seconds: 900,
      lock_seconds: 900,
    },
  ];
}

export async function checkRateLimit(
  client: RateLimitRpcClient,
  rules: RateLimitRule[],
): Promise<{ allowed: boolean; retryAfterSeconds: number }> {
  const { data, error } = await client.rpc('check_registration_rate_limit', {
    p_keys: rules,
  });
  if (error) {
    throw new Error('Rate limit check failed');
  }

  const parsed = (data ?? {}) as {
    allowed?: boolean;
    retry_after_seconds?: number;
  };
  return {
    allowed: parsed.allowed !== false,
    retryAfterSeconds: Number(parsed.retry_after_seconds ?? 0),
  };
}

export async function recordRateLimitFailure(
  client: RateLimitRpcClient,
  rules: RateLimitRule[],
): Promise<{ locked: boolean; retryAfterSeconds: number }> {
  const { data, error } = await client.rpc('record_registration_failure', {
    p_keys: rules,
  });
  if (error) {
    throw new Error('Rate limit record failed');
  }

  const parsed = (data ?? {}) as {
    locked?: boolean;
    retry_after_seconds?: number;
  };
  return {
    locked: Boolean(parsed.locked),
    retryAfterSeconds: Number(parsed.retry_after_seconds ?? 0),
  };
}

export async function clearRateLimitBuckets(
  client: RateLimitRpcClient,
  keys: string[],
): Promise<void> {
  if (keys.length === 0) return;
  await client.rpc('clear_registration_rate_limit', { p_keys: keys });
}
