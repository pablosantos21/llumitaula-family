-- Family #41: endurecimiento de seguridad.
--  1. private.family_meal_records_enabled_for_child pasa a ser fail-closed y comprueba
--     autorización dentro de la propia función SECURITY DEFINER.
--  2. family_requests: límites de tamaño/esquema de payload, dirección válida en
--     fuera_de_hora y rango de fecha acotado para inserciones de familias (PostgREST directo).

-- 1. Capacidad de registros de comidas -------------------------------------------------
-- Antes: cualquier authenticated podía resolver la capacidad de cualquier alumno (oráculo
-- de existencia/configuración entre centros) y el COALESCE final devolvía true incluso si
-- el alumno no existía. Ahora devuelve false salvo usuario activo con acceso al alumno.
-- Para un alumno autorizado se mantiene la resolución de negocio:
-- override del aula > valor del colegio > default del catálogo > habilitado.
CREATE OR REPLACE FUNCTION private.family_meal_records_enabled_for_child(p_child_id uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $function$
  SELECT CASE
    WHEN p_child_id IS NULL
      OR NOT COALESCE(public.current_user_active(), false)
      OR NOT COALESCE(private.current_user_can_access_child(p_child_id), false)
      OR NOT EXISTS (SELECT 1 FROM public.children ch WHERE ch.id = p_child_id)
    THEN false
    ELSE COALESCE(
      (
        SELECT o.enabled
          FROM public.class_capability_overrides o
          JOIN public.children ch ON ch.class_id = o.class_id
         WHERE ch.id = p_child_id
           AND o.capability = 'family_meal_records'
      ),
      (
        SELECT s.enabled
          FROM public.school_capabilities s
          JOIN public.children ch ON ch.id = p_child_id
          JOIN public.classes c ON c.id = ch.class_id
         WHERE s.school_id = c.school_id
           AND s.capability = 'family_meal_records'
      ),
      (
        SELECT k.default_enabled
          FROM public.capability_catalog k
         WHERE k.capability = 'family_meal_records'
      ),
      true
    )
  END
$function$;

REVOKE ALL ON FUNCTION private.family_meal_records_enabled_for_child(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION private.family_meal_records_enabled_for_child(uuid) TO authenticated;

-- 2. Integridad de family_requests -----------------------------------------------------
-- NOT VALID: se aplican a filas nuevas/actualizadas sin bloquear la migración por datos
-- históricos. Validar después con ALTER TABLE ... VALIDATE CONSTRAINT si procede.
ALTER TABLE public.family_requests
  DROP CONSTRAINT IF EXISTS family_requests_payload_shape_chk;
ALTER TABLE public.family_requests
  ADD CONSTRAINT family_requests_payload_shape_chk
  CHECK (
    jsonb_typeof(payload) = 'object'
    AND octet_length(payload::text) <= 2048
  ) NOT VALID;

ALTER TABLE public.family_requests
  DROP CONSTRAINT IF EXISTS family_requests_fuera_de_hora_payload_chk;
ALTER TABLE public.family_requests
  ADD CONSTRAINT family_requests_fuera_de_hora_payload_chk
  CHECK (
    request_type <> 'fuera_de_hora'
    OR (
      payload - 'direction' - 'estimated_time' = '{}'::jsonb
      AND jsonb_typeof(payload->'direction') = 'string'
      AND payload->>'direction' IN ('antes', 'despues')
      AND (
        jsonb_typeof(payload->'estimated_time') IS NULL
        OR jsonb_typeof(payload->'estimated_time') = 'null'
        OR (
          jsonb_typeof(payload->'estimated_time') = 'string'
          AND char_length(payload->>'estimated_time') = 5
          AND payload->>'estimated_time' ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$'
        )
      )
    )
  ) NOT VALID;

-- El rango depende de la fecha actual, así que no puede ser un CHECK (debe ser inmutable):
-- se valida con trigger al insertar. Solo aplica a familias; el personal no se ve afectado.
-- Ventana amplia respecto a la UI (hoy..~4 meses) con 1 día de margen por zona horaria.
CREATE OR REPLACE FUNCTION private.family_requests_guard_parent_date()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = ''
AS $function$
DECLARE
  v_today date := (now() AT TIME ZONE 'Europe/Madrid')::date;
BEGIN
  IF public.current_user_role() = 'parent'
    AND (NEW.date < v_today - 1 OR NEW.date > v_today + 366)
  THEN
    RAISE EXCEPTION 'family_requests.date fuera del rango permitido'
      USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END;
$function$;

REVOKE ALL ON FUNCTION private.family_requests_guard_parent_date() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS family_requests_guard_parent_date ON public.family_requests;
CREATE TRIGGER family_requests_guard_parent_date
  BEFORE INSERT OR UPDATE OF date ON public.family_requests
  FOR EACH ROW
  EXECUTE FUNCTION private.family_requests_guard_parent_date();
