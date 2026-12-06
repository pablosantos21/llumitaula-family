export type EnvGetter = (name: string) => string | undefined;

export function buildCorsHeaders(
  requestOrigin: string | null,
  allowedOriginsEnv?: string,
): Record<string, string> {
  const configured = (allowedOriginsEnv ?? '')
    .split(',')
    .map((origin) => origin.trim())
    .filter(Boolean);

  let allowOrigin = '*';
  if (configured.length > 0) {
    allowOrigin =
      requestOrigin && configured.includes(requestOrigin)
        ? requestOrigin
        : configured[0];
  }

  return {
    'Access-Control-Allow-Origin': allowOrigin,
    'Access-Control-Allow-Headers':
      'authorization, x-client-info, apikey, content-type',
    'Access-Control-Allow-Methods': 'POST, OPTIONS',
    Vary: 'Origin',
  };
}

export function jsonResponse(
  body: unknown,
  status: number,
  corsHeaders: Record<string, string>,
  extraHeaders?: Record<string, string>,
): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      ...corsHeaders,
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'no-store',
      ...extraHeaders,
    },
  });
}
