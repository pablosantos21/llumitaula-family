-- Family #43: Soporte en servidor para registro de padres con doble código,
-- rate limiting persistente, estado pendiente de verificación de correo y
-- bloqueo RLS para cuentas sin correo verificado.

CREATE SCHEMA IF NOT EXISTS private;

-- ── 1. Almacenamiento interno de rate limiting (solo service_role) ──────────

CREATE TABLE IF NOT EXISTS private.auth_rate_limits (
  bucket_key text PRIMARY KEY,
  attempt_count int NOT NULL DEFAULT 0,
  window_started_at timestamptz NOT NULL DEFAULT now(),
  locked_until timestamptz,
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT auth_rate_limits_attempt_count_chk CHECK (attempt_count >= 0)
);

ALTER TABLE private.auth_rate_limits ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON TABLE private.auth_rate_limits FROM PUBLIC, anon, authenticated;

-- ── 2. Estado pendiente de verificación de correo (solo service_role) ───────
-- Nunca guarda el código personal en claro: `encrypted_personal_code` contiene
-- texto cifrado AEAD (AES-256-GCM) con clave exclusiva del entorno servidor.

CREATE TABLE IF NOT EXISTS private.pending_parent_registrations (
  user_id uuid PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,
  school_id uuid NOT NULL REFERENCES public.schools(id) ON DELETE CASCADE,
  invitation_id uuid NOT NULL REFERENCES public.parent_invitations(id) ON DELETE CASCADE,
  school_code text NOT NULL,
  encrypted_personal_code text NOT NULL,
  expires_at timestamptz NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT pending_parent_registrations_school_code_chk CHECK (
    char_length(btrim(school_code)) BETWEEN 4 AND 32
  ),
  CONSTRAINT pending_parent_registrations_encrypted_chk CHECK (
    char_length(encrypted_personal_code) BETWEEN 16 AND 512
  )
);

CREATE INDEX IF NOT EXISTS pending_parent_registrations_expires_idx
  ON private.pending_parent_registrations (expires_at);

ALTER TABLE private.pending_parent_registrations ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON TABLE private.pending_parent_registrations FROM PUBLIC, anon, authenticated;

-- ── 3. Endurecimiento RLS: cuentas parent sin correo verificado bloqueadas ──

CREATE OR REPLACE FUNCTION public.current_user_active()
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp, auth
AS $$
  SELECT coalesce((
    SELECT u.active
       AND (
         u.role::text <> 'parent'
         OR EXISTS (
           SELECT 1
             FROM auth.users au
            WHERE au.id = u.id
              AND au.email_confirmed_at IS NOT NULL
         )
       )
      FROM public.users u
     WHERE u.id = auth.uid()
  ), false);
$$;

CREATE OR REPLACE FUNCTION public.current_user_role()
RETURNS text
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp, auth
AS $$
  SELECT CASE
    WHEN public.current_user_active() THEN (
      SELECT u.role::text
        FROM public.users u
       WHERE u.id = auth.uid()
         AND u.active
    )
    ELSE NULL
  END;
$$;

REVOKE ALL ON FUNCTION public.current_user_active() FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.current_user_role() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.current_user_active() TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.current_user_role() TO authenticated, service_role;

-- ── 4. RPCs de rate limiting (exclusivas de service_role) ───────────────────

CREATE OR REPLACE FUNCTION public.check_registration_rate_limit(p_keys jsonb)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public, private, pg_temp
AS $$
DECLARE
  v_now timestamptz := now();
  v_item jsonb;
  v_key text;
  v_max_attempts int;
  v_window_seconds int;
  v_row private.auth_rate_limits%ROWTYPE;
  v_retry_after int := 0;
  v_candidate_retry int;
BEGIN
  IF p_keys IS NULL OR jsonb_typeof(p_keys) <> 'array' THEN
    RETURN jsonb_build_object('allowed', true, 'retry_after_seconds', 0);
  END IF;

  FOR v_item IN SELECT value FROM jsonb_array_elements(p_keys)
  LOOP
    v_key := btrim(coalesce(v_item->>'key', ''));
    v_max_attempts := greatest(coalesce((v_item->>'max_attempts')::int, 5), 1);
    v_window_seconds := greatest(coalesce((v_item->>'window_seconds')::int, 900), 1);

    IF v_key = '' THEN
      CONTINUE;
    END IF;

    SELECT *
      INTO v_row
      FROM private.auth_rate_limits rl
     WHERE rl.bucket_key = v_key;

    IF NOT FOUND THEN
      CONTINUE;
    END IF;

    IF v_row.locked_until IS NOT NULL AND v_row.locked_until > v_now THEN
      v_candidate_retry := ceil(extract(epoch FROM (v_row.locked_until - v_now)))::int;
      v_retry_after := greatest(v_retry_after, v_candidate_retry);
    ELSIF v_row.window_started_at + (v_window_seconds * interval '1 second') > v_now
      AND v_row.attempt_count >= v_max_attempts THEN
      v_candidate_retry := ceil(extract(epoch FROM ((v_row.window_started_at + (v_window_seconds * interval '1 second')) - v_now)))::int;
      v_retry_after := greatest(v_retry_after, v_candidate_retry);
    END IF;
  END LOOP;

  RETURN jsonb_build_object(
    'allowed', v_retry_after = 0,
    'retry_after_seconds', v_retry_after
  );
END;
$$;

CREATE OR REPLACE FUNCTION public.record_registration_failure(p_keys jsonb)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public, private, pg_temp
AS $$
DECLARE
  v_now timestamptz := now();
  v_item jsonb;
  v_key text;
  v_max_attempts int;
  v_window_seconds int;
  v_lock_seconds int;
  v_row private.auth_rate_limits%ROWTYPE;
  v_next_count int;
  v_locked_until timestamptz;
  v_retry_after int := 0;
BEGIN
  IF p_keys IS NULL OR jsonb_typeof(p_keys) <> 'array' THEN
    RETURN jsonb_build_object('locked', false, 'retry_after_seconds', 0);
  END IF;

  FOR v_item IN SELECT value FROM jsonb_array_elements(p_keys)
  LOOP
    v_key := btrim(coalesce(v_item->>'key', ''));
    v_max_attempts := greatest(coalesce((v_item->>'max_attempts')::int, 5), 1);
    v_window_seconds := greatest(coalesce((v_item->>'window_seconds')::int, 900), 1);
    v_lock_seconds := greatest(coalesce((v_item->>'lock_seconds')::int, 900), 1);

    IF v_key = '' THEN
      CONTINUE;
    END IF;

    INSERT INTO private.auth_rate_limits (
      bucket_key,
      attempt_count,
      window_started_at,
      locked_until,
      updated_at
    )
    VALUES (
      v_key,
      0,
      v_now,
      NULL,
      v_now
    )
    ON CONFLICT (bucket_key) DO NOTHING;

    SELECT *
      INTO v_row
      FROM private.auth_rate_limits rl
     WHERE rl.bucket_key = v_key
     FOR UPDATE;

    IF v_row.locked_until IS NOT NULL AND v_row.locked_until > v_now THEN
      v_next_count := v_row.attempt_count + 1;
      v_locked_until := v_row.locked_until;
    ELSIF v_row.window_started_at + (v_window_seconds * interval '1 second') <= v_now THEN
      v_next_count := 1;
      v_locked_until := CASE
        WHEN v_next_count >= v_max_attempts THEN v_now + (v_lock_seconds * interval '1 second')
        ELSE NULL
      END;

      UPDATE private.auth_rate_limits
         SET attempt_count = v_next_count,
             window_started_at = v_now,
             locked_until = v_locked_until,
             updated_at = v_now
       WHERE bucket_key = v_key;

      IF v_locked_until IS NOT NULL THEN
        v_retry_after := greatest(v_retry_after, v_lock_seconds);
      END IF;
      CONTINUE;
    ELSE
      v_next_count := v_row.attempt_count + 1;
      v_locked_until := CASE
        WHEN v_next_count >= v_max_attempts THEN v_now + (v_lock_seconds * interval '1 second')
        ELSE NULL
      END;
    END IF;

    UPDATE private.auth_rate_limits
       SET attempt_count = v_next_count,
           locked_until = v_locked_until,
           updated_at = v_now
     WHERE bucket_key = v_key;

    IF v_locked_until IS NOT NULL AND v_locked_until > v_now THEN
      v_retry_after := greatest(
        v_retry_after,
        ceil(extract(epoch FROM (v_locked_until - v_now)))::int
      );
    END IF;
  END LOOP;

  RETURN jsonb_build_object(
    'locked', v_retry_after > 0,
    'retry_after_seconds', v_retry_after
  );
END;
$$;

CREATE OR REPLACE FUNCTION public.clear_registration_rate_limit(p_keys text[])
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public, private, pg_temp
AS $$
BEGIN
  IF p_keys IS NULL OR cardinality(p_keys) = 0 THEN
    RETURN;
  END IF;

  DELETE FROM private.auth_rate_limits
   WHERE bucket_key = ANY(p_keys);
END;
$$;

-- ── 5. RPCs de validación y estado pendiente de registro ────────────────────

CREATE OR REPLACE FUNCTION public.validate_parent_invitation_codes(
  p_school_code text,
  p_personal_code text
)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog, public, extensions, pg_temp
AS $$
DECLARE
  v_school_code text := upper(btrim(coalesce(p_school_code, '')));
  v_personal_code text := upper(regexp_replace(btrim(coalesce(p_personal_code, '')), '[\s-]+', '', 'g'));
  v_school_id uuid;
  v_code_hash text;
  v_invitation_id uuid;
  v_expires_at timestamptz;
BEGIN
  IF v_school_code = '' OR v_personal_code = '' THEN
    RETURN jsonb_build_object('valid', false);
  END IF;

  SELECT r.school_id
    INTO v_school_id
    FROM public.school_registration_codes r
   WHERE upper(r.code) = v_school_code
     AND r.active = true;

  IF v_school_id IS NULL THEN
    RETURN jsonb_build_object('valid', false);
  END IF;

  v_code_hash := encode(extensions.digest(v_personal_code, 'sha256'), 'hex');

  SELECT i.id, i.expires_at
    INTO v_invitation_id, v_expires_at
    FROM public.parent_invitations i
   WHERE i.school_id = v_school_id
     AND i.code_hash = v_code_hash
     AND i.status = 'pending'
     AND i.expires_at > now();

  IF v_invitation_id IS NULL THEN
    RETURN jsonb_build_object('valid', false);
  END IF;

  RETURN jsonb_build_object(
    'valid', true,
    'school_id', v_school_id,
    'invitation_id', v_invitation_id,
    'expires_at', v_expires_at
  );
END;
$$;

CREATE OR REPLACE FUNCTION public.upsert_pending_parent_registration(
  p_user_id uuid,
  p_school_id uuid,
  p_invitation_id uuid,
  p_school_code text,
  p_encrypted_personal_code text,
  p_expires_at timestamptz
)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public, private, pg_temp
AS $$
BEGIN
  INSERT INTO private.pending_parent_registrations (
    user_id,
    school_id,
    invitation_id,
    school_code,
    encrypted_personal_code,
    expires_at,
    created_at,
    updated_at
  )
  VALUES (
    p_user_id,
    p_school_id,
    p_invitation_id,
    upper(btrim(p_school_code)),
    p_encrypted_personal_code,
    p_expires_at,
    now(),
    now()
  )
  ON CONFLICT (user_id) DO UPDATE
    SET school_id = EXCLUDED.school_id,
        invitation_id = EXCLUDED.invitation_id,
        school_code = EXCLUDED.school_code,
        encrypted_personal_code = EXCLUDED.encrypted_personal_code,
        expires_at = EXCLUDED.expires_at,
        updated_at = now();
END;
$$;

CREATE OR REPLACE FUNCTION public.get_pending_parent_registration(p_user_id uuid)
RETURNS jsonb
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog, public, private, pg_temp
AS $$
  SELECT CASE
    WHEN EXISTS (
      SELECT 1
        FROM private.pending_parent_registrations p
       WHERE p.user_id = p_user_id
    ) THEN (
      SELECT jsonb_build_object(
        'found', true,
        'user_id', p.user_id,
        'school_id', p.school_id,
        'invitation_id', p.invitation_id,
        'school_code', p.school_code,
        'encrypted_personal_code', p.encrypted_personal_code,
        'expires_at', p.expires_at
      )
      FROM private.pending_parent_registrations p
      WHERE p.user_id = p_user_id
    )
    ELSE jsonb_build_object('found', false)
  END;
$$;

CREATE OR REPLACE FUNCTION public.delete_pending_parent_registration(p_user_id uuid)
RETURNS void
LANGUAGE sql
SECURITY DEFINER
SET search_path = pg_catalog, public, private, pg_temp
AS $$
  DELETE FROM private.pending_parent_registrations
   WHERE user_id = p_user_id;
$$;

CREATE OR REPLACE FUNCTION public.get_auth_user_status_by_email(p_email text)
RETURNS jsonb
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog, public, auth, pg_temp
AS $$
  SELECT CASE
    WHEN nullif(btrim(coalesce(p_email, '')), '') IS NULL THEN
      jsonb_build_object('found', false)
    WHEN EXISTS (
      SELECT 1
        FROM auth.users au
       WHERE lower(au.email) = lower(btrim(p_email))
    ) THEN (
      SELECT jsonb_build_object(
        'found', true,
        'user_id', au.id,
        'email_confirmed', au.email_confirmed_at IS NOT NULL
      )
      FROM auth.users au
      WHERE lower(au.email) = lower(btrim(p_email))
      ORDER BY au.created_at ASC
      LIMIT 1
    )
    ELSE jsonb_build_object('found', false)
  END;
$$;

CREATE OR REPLACE FUNCTION public.has_pending_parent_registration()
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog, public, private, pg_temp
AS $$
  SELECT public.current_user_active()
     AND public.current_user_role() = 'parent'
     AND EXISTS (
       SELECT 1
         FROM private.pending_parent_registrations p
        WHERE p.user_id = auth.uid()
          AND p.expires_at > now()
     );
$$;

-- ── 6. Privilegios mínimos explícitos ───────────────────────────────────────

REVOKE ALL ON FUNCTION public.check_registration_rate_limit(jsonb) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.record_registration_failure(jsonb) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.clear_registration_rate_limit(text[]) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.validate_parent_invitation_codes(text, text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.upsert_pending_parent_registration(uuid, uuid, uuid, text, text, timestamptz) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.get_pending_parent_registration(uuid) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.delete_pending_parent_registration(uuid) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.get_auth_user_status_by_email(text) FROM PUBLIC, anon, authenticated;

GRANT EXECUTE ON FUNCTION public.check_registration_rate_limit(jsonb) TO service_role;
GRANT EXECUTE ON FUNCTION public.record_registration_failure(jsonb) TO service_role;
GRANT EXECUTE ON FUNCTION public.clear_registration_rate_limit(text[]) TO service_role;
GRANT EXECUTE ON FUNCTION public.validate_parent_invitation_codes(text, text) TO service_role;
GRANT EXECUTE ON FUNCTION public.upsert_pending_parent_registration(uuid, uuid, uuid, text, text, timestamptz) TO service_role;
GRANT EXECUTE ON FUNCTION public.get_pending_parent_registration(uuid) TO service_role;
GRANT EXECUTE ON FUNCTION public.delete_pending_parent_registration(uuid) TO service_role;
GRANT EXECUTE ON FUNCTION public.get_auth_user_status_by_email(text) TO service_role;

REVOKE ALL ON FUNCTION public.has_pending_parent_registration() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.has_pending_parent_registration() TO authenticated;
