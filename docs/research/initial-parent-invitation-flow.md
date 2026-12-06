# Flujo inicial de alta de padres mediante doble código (colegio + código personal)

**Fecha de consulta inicial:** 17 de septiembre de 2026  
**Última actualización:** 6 de diciembre de 2026  
**Alcance:** definición y evaluación del patrón de alta de familias en España/UE mediante dos códigos entregados por vías separadas: un código genérico de centro y un código personal por invitación/progenitor asociado al alumno. Este documento no sustituye una revisión jurídica del responsable del tratamiento, del DPD ni una DPIA cuando proceda.

## Conclusión

El alta mediante **dos códigos entregados por canales separados** (código genérico del colegio + código personal individual para un alumno y progenitor) es viable como mecanismo de auto-registro controlado si el código personal se trata como un **secreto de un solo uso, con caducidad acotada, alta protección frente a fuerza bruta y control posterior del colegio sobre las cuentas vinculadas**.

Al no existir una lista previa de correos obligatoria en el momento del canje (el padre/madre introduce el correo que elija junto con correo y contraseña), **la seguridad del alta recae críticamente en**:

- **Separación real de canales:** el código del colegio y el código personal nunca deben viajar juntos ni entregarse por la misma vía (por ejemplo, código de centro por email/app o circular general y código personal en mano en papel o por SMS).
- **Código personal individual por progenitor/invitación:** si un alumno tiene dos progenitores o tutores, se emite un código personal distinto de un solo uso para cada uno, nunca un único código reutilizable sin trazabilidad.
- **Formato legible pero protegido contra adivinación:** código personal alfanumérico de **8–10 caracteres sin caracteres ambiguos** (p. ej. sin `0/O`, `1/I`), almacenado solo como hash en servidor, con caducidad (7–30 días), revocable y protegido con rate limiting estricto, bloqueo tras intentos fallidos y respuestas de error uniformes.
- **Verificación de correo y trazabilidad para el centro:** el padre/madre crea su cuenta con correo y contraseña y debe **verificar su correo electrónico** antes de acceder a los datos del menor; el colegio debe poder consultar qué cuentas están vinculadas a cada alumno, recibir o consultar el registro de canje y revocar el acceso de inmediato.
- **Vinculación posterior de más hijos:** una vez registrado con un primer alumno, el padre/madre puede vincular otros hijos desde dentro de la aplicación autenticada introduciendo nuevos pares de códigos (código del colegio + código personal del nuevo hijo).

Para datos especialmente sensibles, conflictos de custodia o cuentas con capacidades sensibles, los códigos por sí solos no prueban la patria potestad: el colegio mantiene la decisión de autorización y debe disponer de un procedimiento ágil de revocación y revisión. No se recomienda pedir un documento de identidad por defecto: aumenta el riesgo y la retención, y debe justificarse por necesidad y proporcionalidad.

## Modelo de flujo recomendado

### 1. Emisión y entrega de códigos (colegio)

1. Cada centro dispone de un **código de colegio** legible y fijo o renovable por curso escolar (p. ej. `CEIP-SOL-26`), comunicado por un canal general del centro (circular, correo informativo, app o secretaría). Este código no es un secreto individual: únicamente identifica al colegio/tenant y actúa como primer factor de contexto. En el esquema compartido (`llumitaula-admin#34`) se almacena en `public.school_registration_codes` (4–32 caracteres `A-Z`, `0-9` y guiones simples, con flag `active`).
2. Un administrador o supervisor autorizado del colegio genera desde el panel administrativo un **código personal de invitación** ligado a un alumno concreto y a una plaza/invitación de progenitor (`slot_label`, p. ej. *«Tutor 1»*, *«Tutor 2»*).
3. El servidor (`public.issue_parent_invitation`) genera un código alfanumérico aleatorio de **10 caracteres** (dentro del rango definido de 8–10) mediante CSPRNG (`extensions.gen_random_bytes` con *rejection sampling*) sobre el alfabeto legible sin caracteres ambiguos `23456789ABCDEFGHJKMNPQRSTUVWXYZ` (sin `0`, `O`, `1`, `I`, `L`), guarda únicamente su **hash SHA-256** en `public.parent_invitations.code_hash`, el `school_id`, `child_id`, `slot_label`, estado (`pending`, `consumed`, `revoked`, `expired`), fecha de expiración (`expires_at`, configurable entre 7 y 30 días) y metadatos mínimos de emisión.
4. El colegio entrega el código personal por un **canal distinto** al utilizado para el código del colegio (p. ej. carta/papel entregado en mano o SMS individual, si el código del colegio fue por email/app). El código personal no incluye datos clínicos ni más información del menor de la estrictamente necesaria.

### 2. Registro inicial del padre/madre

1. El padre/madre accede a la pantalla de registro de la aplicación e introduce:
   - Código del colegio.
   - Código personal del alumno.
   - Correo electrónico de su elección y contraseña (sujeta a política segura).
2. El cliente envía la solicitud a un endpoint de servidor confiable (Edge Function / backend, nunca lógica privilegiada ni service key en el navegador).
3. El servidor aplica rate limiting por IP, por código de colegio y por intento de código, valida de forma uniforme ambos códigos y crea el usuario en Supabase Auth con correo y contraseña junto con su perfil en `public.users` (`role = 'parent'`, `active = true`, requerido por `AuthService` y las políticas RLS), dejando pendiente la **verificación del correo electrónico** (sin crear aún el vínculo en `public.parents_children` ni otorgar acceso a los datos del menor).
4. Al verificar el correo electrónico (o completar el paso de confirmación en servidor), el backend invoca `public.consume_parent_invitation(p_school_code, p_personal_code, p_parent_user_id, p_parent_email)` con `service_role`: consume de forma **atómica** el código personal (`pending` -> `consumed`), registra `consumed_by_user_id` y `consumed_by_email` para trazabilidad del centro e inserta la relación autorizada en `public.parents_children`.
5. A partir de ese momento, el padre/madre inicia sesión con su correo y contraseña y accede únicamente a los datos autorizados de ese alumno según las políticas RLS.

### 3. Vinculación de hijos adicionales

1. Un padre/madre ya autenticado, activo en `public.users` (`role = 'parent'`, `active = true`) y con correo verificado puede abrir la opción **"Vincular otro hijo/a"** dentro de la aplicación.
2. Introduce el **código del colegio** (puede pertenecer al mismo centro o a otro que use la plataforma) y el **nuevo código personal** emitido para el segundo hijo/a.
3. El endpoint de servidor verifica la sesión activa del usuario (`auth.uid()` y correo verificado), aplica el mismo rate limiting y validación uniforme, invoca `public.consume_parent_invitation` con el `user_id` y correo autenticados y añade la nueva relación en `public.parents_children`.

### 4. Revocación y soporte

- El colegio puede **revocar** en cualquier momento tanto códigos personales pendientes (`public.revoke_parent_invitation`) como relaciones padre/alumno ya activas (`public.revoke_parent_child_link`, que elimina la fila de `public.parents_children` y registra `link_revoked_at` en `parent_invitations`). Si además se desactiva la cuenta en `public.users` (`active = false`), `AuthService` cierra la sesión y purga los tokens inmediatamente.
- Emitir un nuevo código personal para la misma plaza (`slot_label`) invalida automáticamente el código pendiente anterior correspondiente a esa invitación (`revoked` o `expired`).

## Riesgos principales

| Riesgo | Consecuencia | Tratamiento requerido |
| --- | --- | --- |
| Código personal interceptado, perdido o entregado por el mismo canal que el del colegio | Alta de una persona no autorizada con un correo propio y acceso a datos del menor | Separación obligatoria de canales, caducidad (7–30 días), un solo uso, verificación de correo, aviso/auditoría visible para el colegio y revocación inmediata |
| Fuerza bruta o enumeración sobre el código personal (8–10 chars tiene menor entropía que un token de 128 bits) | Adivinación de códigos válidos de un colegio cuyo código genérico es conocido | Rate limiting estricto por IP y centro, bloqueo/invalidación temporal tras pocos fallos, respuestas de error uniformes (no revelar si falló el código del colegio o el personal) y alfabeto legible con suficiente longitud (mín. 8–10 chars CSPRNG) |
| Código compartido o reenviado entre varios progenitores | Imposibilidad de distinguir quién activó la cuenta o de revocar a un solo progenitor | Emitir un código personal único e intransferible (1 uso) por cada progenitor/tutor autorizado |
| Un atacante bloquea/quema un código personal antes de que el usuario verifique su correo | Denegación de servicio al padre legítimo o condición de carrera | Consumo atómico ligado al flujo completo de verificación o reserva temporal acotada, más reemisión sencilla desde secretaría invalidando el anterior |
| El alta con códigos se interpreta como prueba de patria potestad | Acceso indebido en casos de custodia conflictiva o separación | El colegio controla la emisión y revocación; el producto no infiere patria potestad ni permite editar relaciones desde el cliente |
| El padre/madre usa un correo erróneo o comparte dispositivo | Pérdida de acceso o persistencia de sesión | Verificación obligatoria del correo antes de dar acceso, cierre de sesión explícito y gestión de recuperación/revocación desde el centro |
| IDOR o RLS incompleta al vincular hijos o consultar datos | Un padre ve alumnos de otra familia o colegio | Autorización en cada operación usando `auth.uid()` y la tabla de relación padre/alumno, aislamiento por colegio, RLS y pruebas allow/deny |
| Clave administrativa de Supabase expuesta | Lectura/escritura total y bypass de RLS | Canje de códigos y alta solo en servidor confiable (Edge Function / backend); secret key nunca en navegador, logs ni repositorio |
| Sesiones largas o tokens vulnerables a XSS | Robo de sesión o acceso persistente en dispositivo compartido | Transporte HTTPS/TLS, expiración/rotación adecuada, evitar exponer secretos y proteger estrictamente frente a XSS (o patrón BFF con cookies `HttpOnly`, `Secure`, `SameSite` si aplica) |
| Datos excesivos en el registro | Incumplimiento de minimización y mayor impacto ante brecha | Recoger solo los 2 códigos, correo y contraseña (y nombre visible solo si es necesario); no pedir DNI, domicilio, teléfono ni datos de salud |
| Proveedor de correo, SMS o nube sin garantías | Encargado o transferencia internacional no documentada | DPA, subencargados, ubicación y mecanismo válido de transferencia revisados antes de producción |

## Controles obligatorios o exigibles por cumplimiento

“Obligatorio” aquí significa exigido por el RGPD/LOPDGDD según los hechos y roles concretos, no que la ley imponga una implementación técnica única.

### Gobernanza y base jurídica

- Identificar quién es el responsable del tratamiento: en un centro público normalmente la Administración educativa competente; en un centro concertado o privado, el centro según sus fines y medios. Determinar por separado si la aplicación actúa como encargado y formalizar el contrato del artículo 28 RGPD.
- Documentar cada finalidad y su base jurídica conforme al artículo 6 RGPD. Para operar un portal escolar necesario para la relación educativa, la base suele analizarse como obligación legal o misión de interés público en el caso público, o contrato/otra base aplicable en el caso privado; no debe marcarse “consentimiento” por comodidad.
- Mantener separadas las finalidades opcionales. Marketing, publicidad, publicación de imágenes o usos no necesarios requieren su propia base y, cuando sea consentimiento, una acción afirmativa, específica, informada, demostrable y tan fácil de retirar como de dar. No condicionar el acceso básico a ese consentimiento.
- Aplicar los principios de licitud, lealtad, transparencia, limitación de finalidad, minimización, exactitud, limitación de conservación, integridad/confidencialidad y responsabilidad proactiva del artículo 5 RGPD.

### Información y derechos

- Proporcionar información clara y accesible sobre responsable, DPD, finalidad, base jurídica, categorías de datos, destinatarios, transferencias, conservación, derechos, reclamación ante la autoridad de control y consecuencias de no facilitar los datos. Como el correo y la contraseña se recaban directamente del padre/madre en el registro, debe mostrarse la información del **artículo 13 RGPD** antes de completar el alta (y contemplar el artículo 14 si el centro cargó previamente datos identificativos de contexto).
- Facilitar acceso, rectificación, supresión, limitación, oposición y, cuando aplique, portabilidad; mantener un canal que permita verificar la identidad sin pedir más datos de los necesarios.
- Si se tratan datos del menor sobre la base de consentimiento, aplicar el artículo 8 RGPD y el artículo 7 LOPDGDD: en España el consentimiento propio para servicios de la sociedad de la información se sitúa en 14 años; por debajo deben intervenir los titulares de patria potestad o tutela. La tenencia de dos códigos no convierte el alta en prueba automática de esa titularidad.
- Los centros docentes están entre los supuestos de designación obligatoria de DPD. El contacto del DPD debe ser fácilmente accesible para familias y profesionales.

### Seguridad, privacidad desde el diseño y evaluación de riesgo

- Aplicar protección de datos desde el diseño y por defecto: la cuenta empieza sin acceso hasta verificar el correo y completar el canje válido, el perfil no es público y el alumno queda limitado al alcance autorizado.
- Realizar y documentar análisis de riesgos conforme al artículo 32 RGPD. El nivel debe considerar que hay datos de menores y posibles datos de salud, alergias/dietas u otras categorías especiales. Si el tratamiento probablemente entraña alto riesgo, realizar una evaluación de impacto antes de ponerlo en producción y consultar al DPD.
- Usar medidas apropiadas al riesgo: confidencialidad, integridad, disponibilidad, restauración, control de accesos, gestión de secretos, trazabilidad, pruebas y revisión periódica. Para Administraciones Públicas debe considerarse además el Esquema Nacional de Seguridad según la orientación de la AEPD.
- Tener un procedimiento de brechas. El responsable debe documentar toda violación; si es probable que suponga riesgo, notificar a la autoridad de control sin dilación indebida y, en principio, dentro de 72 horas desde que tiene constancia; si el riesgo es alto, comunicarla también a las personas afectadas.
- Revisar las transferencias internacionales y los encargados: contrato de tratamiento, confidencialidad, subencargados, ubicación, medidas y mecanismo válido de transferencia cuando los datos salgan del EEE.

## Controles de seguridad recomendados

### Códigos de colegio y códigos personales

- **Código de colegio:** formato legible (ej. `CEIP-SOL-26`), asociado a un único `school_id`, renovable o rotatorio por curso escolar y validado únicamente en servidor. No debe usarse como único secreto de autorización.
- **Código personal:** generado con CSPRNG (`extensions.gen_random_bytes` con *rejection sampling*), longitud de **10 caracteres** (rango 8–10) sobre el alfabeto sin caracteres ambiguos `23456789ABCDEFGHJKMNPQRSTUVWXYZ` (~50 bits de entropía), sin contener PII (nombre, fecha, ID de alumno ni correo).
- **Almacenamiento seguro:** guardar únicamente un hash criptográfico (**SHA-256** en `public.parent_invitations.code_hash`, o HMAC-SHA256 con secreto de servidor si se endurece en el futuro de forma coordinada entre `issue_parent_invitation` y `consume_parent_invitation`), nunca el código en claro, junto con su estado (`pending/consumed/revoked/expired`), fecha de expiración (7–30 días) y referencia interna (`school_id`, `child_id`, `slot_label`). En `parent_invitations`, la columna `code_hash` queda excluida incluso de los `GRANT SELECT` para usuarios autenticados.
- **Consumo atómico y un solo uso:** un código personal solo puede activar **una** cuenta/relación; al completarse, pasa atómicamente a `consumed`. Si hay dos progenitores, se emiten dos códigos personales independientes.
- **Anti-fuerza bruta y no enumeración:**
  - Rate limiting estricto por IP, por identificador de sesión/dispositivo y por código de colegio.
  - Umbral de intentos fallidos sobre un código personal o sobre un mismo colegio/IP con bloqueo temporal o invalidación y alerta al centro si hay picos anómalos.
  - Mensaje de error genérico en el cliente (*«Los códigos introducidos no son válidos o han caducado»*), sin revelar si existe el colegio o si solo falló uno de los dos códigos.
  - Nunca registrar códigos en claro en logs de aplicación, analítica o trazas de error.

### Alta, credenciales y sesión

- **Correo y contraseña:** exigir contraseña robusta, comprobación contra contraseñas comprometidas (si se habilita en Supabase Auth / servidor) y almacenamiento exclusivo mediante Supabase Auth (algoritmo lento y memory-hard); nunca almacenar ni registrar contraseñas en claro.
- **Verificación de correo obligatoria:** no conceder acceso a los datos del alumno hasta que el correo esté verificado. El enlace/código de verificación de correo debe usar HTTPS, URL de redirección en allowlist estricta y caducidad acotada.
- **Notificación y visibilidad:** notificar al usuario la creación de la cuenta, verificación, cambio de contraseña y vinculación de nuevos hijos. Permitir al centro ver el correo vinculado tras el canje para detectar altas indebidas y poder revocarlas.
- **Sesión y vinculación adicional:** exigir sesión autenticada y activa para usar la pantalla de *«Vincular otro hijo/a»*; aplicar los mismos límites de intentos en ese endpoint autenticado para evitar que un padre ya registrado intente adivinar códigos de otros alumnos del colegio.
- **Transporte y almacenamiento de sesión:** exigir HTTPS en todo el flujo, definir expiración, cierre explícito y revocación. Cuando el rol deje de ser `parent` o `active = false`, cerrar la sesión y purgar tokens inmediatamente (como ya aplica `AuthService`).

### Supabase Auth y RLS

- El canje de los dos códigos y la creación de la relación padre/alumno deben ejecutarse en un **entorno de servidor confiable** (Edge Function / backend con secret key llamando a `public.consume_parent_invitation`), nunca directamente desde el cliente contra tablas ni exponiendo la secret key en el navegador. La RPC `consume_parent_invitation` está restringida exclusivamente a `service_role` y devuelve `{ "ok": false }` de forma uniforme ante código inválido/caducado/inactivo, pero **no implementa rate limiting en SQL**, por lo que la Edge Function debe aplicar el control anti-fuerza bruta antes de invocarla.
- Configurar solo URLs de redirección permitidas en Supabase Auth; no confiar en un `redirectTo` arbitrario enviado por el cliente.
- No usar `user_metadata` para decidir autorización: Supabase documenta que el usuario puede editarlo. Mantener `role` y `active` en `public.users` (como ya valida `AuthService`) y la relación padre/alumno en `public.parents_children`, protegidas por RLS.
- Activar RLS en todas las tablas expuestas (incluidas `public.school_registration_codes`, `public.parent_invitations` y `public.parents_children`, que no deben ser legibles ni mutables directamente por `anon` ni por familias autenticadas salvo lo estrictamente necesario).

### Contrato compartido ya disponible en Supabase (`llumitaula-admin#34`)

El panel de administración ya desplegó la parte de base de datos que consumirá `llumitaula-family`:

- **`public.school_registration_codes`:** código legible único por colegio (`school_id`, `code`, `active`, `rotated_at`).
- **`public.parent_invitations`:** invitaciones con `slot_label`, `code_hash` (SHA-256 hex), `status` (`pending`, `consumed`, `revoked`, `expired`), `expires_at` (7–30 días), `consumed_at`, `consumed_by_user_id`, `consumed_by_email`, `revoked_at` y `link_revoked_at`.
- **`public.consume_parent_invitation(p_school_code, p_personal_code, p_parent_user_id, p_parent_email)`:** RPC `SECURITY DEFINER` ejecutable solo por `service_role` que valida que el colegio esté activo y el código personal esté `pending` y vigente, marca la invitación como `consumed` atómicamente, guarda el correo en `consumed_by_email` e inserta `(parent_id, child_id)` en `public.parents_children`. Requiere que `p_parent_user_id` exista previamente en `auth.users` (y que la app cree/mantenga la fila correspondiente en `public.users` con `role = 'parent'`).
- Expresar las policies con `to authenticated`/`to anon` explícitos, comprobar `auth.uid()` y filtrar por la relación autorizada y el colegio. Definir políticas separadas para `select`, `insert`, `update` y `delete`, incluyendo `with check`.
- Probar RLS con casos allow/deny: padre del alumno, padre de otro alumno del mismo colegio, padre de otro colegio, usuario con cuenta sin verificar o revocada, usuario no autenticado, intentos de brute-force en vinculación adicional y funciones `security definer`.

## Datos mínimos

### Necesarios para emitir y consumir los códigos

- Código genérico del colegio (`school_id` y código legible de centro vigente).
- Código personal: identificador de invitación, hash del código personal, `school_id`, `child_id`, etiqueta opcional de invitación para gestión del centro (p. ej. *«Tutor 1»* / *«Tutor 2»*), estado, fechas de creación, expiración, consumo y revocación.
- Identificador del operador del colegio que emite o revoca, y metadatos mínimos de auditoría de seguridad (sin guardar el código en claro).

### Necesarios para la cuenta activa

- Correo electrónico verificado elegido por el padre/madre, `user_id` y credenciales gestionadas por Supabase Auth.
- Nombre visible solo si la experiencia lo requiere.
- Relación autorizada padre/alumno (`user_id`, `child_id`, estado activo/revocado) vinculada al canje realizado.
- Preferencias de comunicación solo si son necesarias y separadas de la autorización.

### Evitar por defecto

- DNI/NIE, copia de documento, fecha de nacimiento del padre, domicilio, teléfono (salvo que sea el canal separado elegido exclusivamente para enviar el SMS con el código), datos bancarios, información de custodia o datos de salud en el registro.
- Enviar ambos códigos en el mismo mensaje o incluir datos detallados del alumno junto al código personal.
- Campos enviados por el cliente para elegir directamente `child_id`, `school_id` o `role` al margen del canje validado en servidor.
- Datos de analítica, publicidad o perfiles no necesarios para prestar el servicio.

Si el servicio llega a tratar alergias graves, dietas médicas, necesidades educativas especiales u otra categoría del artículo 9 RGPD, hace falta un análisis específico de excepción/base, necesidad, acceso restringido y posible DPIA. El alta por códigos no autoriza por sí misma tratamientos opcionales.

## Retención y borrado

No existe un plazo único del RGPD para todas las cuentas escolares: el responsable debe fijar y justificar plazos por finalidad, aplicar limitación de conservación y documentarlos.

- **Código personal no canjeado:** caducar automáticamente al vencer (7–30 días); borrar o anonimizar el registro tras el plazo operativo mínimo para soporte y auditoría. Nunca conservar el código en claro.
- **Código personal canjeado:** marcarlo como `consumed` y eliminar el hash cuando ya no sea necesario para trazabilidad; conservar solo el vínculo padre/alumno y un evento mínimo de auditoría si existe una finalidad de seguridad o defensa de reclamaciones.
- **Código personal o relación revocados:** invalidar inmediatamente el código y el acceso; conservar solo la evidencia mínima de revocación durante el plazo documentado.
- **Cuenta activa:** conservar los datos mientras sean necesarios para la relación educativa y las obligaciones legales, no por defecto indefinidamente.
- **Baja o fin de relación:** revocar membresías y sesiones, suprimir o anonimizar el perfil y la relación cuando ya no exista finalidad; conservar únicamente lo exigido por obligaciones legales o defensa de reclamaciones, con acceso restringido.
- **Logs y seguridad:** definir una retención independiente, limitada y justificada; enmascarar correo, IP y user-agent cuando no sean necesarios. Nunca registrar los códigos introducidos en claro.
- **Copias de seguridad:** incluir el borrado en el ciclo de rotación y documentar la ventana residual; impedir que una restauración reanime códigos o relaciones revocadas.
- **Derecho de supresión:** atenderlo sin perjuicio de excepciones del artículo 17.3 RGPD. La supresión del padre no debe borrar por accidente el expediente que el colegio debe conservar, ni mantener su acceso operativo.

## Consentimiento y base jurídica

El alta y la autenticación son mecanismos de acceso, no necesariamente un tratamiento basado en consentimiento. La decisión debe separar:

| Tratamiento | Análisis inicial |
| --- | --- |
| Mantener datos de alumno/familia para la función educativa | Normalmente obligación legal o misión de interés público en centros públicos, o la base contractual/legal que corresponda en centros privados/concertados; debe validarlo el responsable |
| Emitir y entregar el código de colegio y el código personal por vías separadas | Necesario para habilitar de forma segura el acceso autorizado al portal, sujeto a información y base principal del servicio; no mezclarlo con publicidad |
| Crear cuenta (correo + contraseña) y vincular hijos posteriores | Necesario para prestar el portal, con minimización y seguridad; no pedir consentimiento si otra base lo hace necesario y adecuado |
| Noticias, promociones, publicidad, perfilado o usos secundarios | Finalidad separada; consentimiento cuando sea la base elegida, específico, demostrable y revocable, o la base alternativa válida que proceda |
| Imágenes, publicaciones o difusión pública | No asumir que la base del servicio educativo cubre la difusión; informar de alcance, audiencia y retirada, y obtener la base específica que proceda |

Si se elige consentimiento, el responsable debe poder demostrarlo, presentarlo de forma clara y separada, no usar casillas premarcadas, y permitir retirarlo con la misma facilidad. El alta de un progenitor con su código no equivale automáticamente al consentimiento del otro progenitor ni resuelve un desacuerdo sobre representación del menor.

## Checklist de aceptación para la issue

### Decisión y cumplimiento

- [ ] El responsable del tratamiento, encargado, DPD y contacto de privacidad están identificados.
- [ ] Cada finalidad tiene una base jurídica documentada; el acceso básico no depende de consentimiento opcional.
- [ ] La información del artículo 13 RGPD (y 14 cuando proceda) se muestra de forma clara en la pantalla de registro.
- [ ] El registro de actividades, contratos con encargados/subencargados y transferencias internacionales están revisados.
- [ ] El análisis de riesgo está aprobado (incluyendo el riesgo de canje con correo abierto) y se ha decidido documentadamente si hace falta DPIA.
- [ ] Existe procedimiento operativo para entrega por canales separados, reemisión, revocación, custodia conflictiva y brechas (72 horas).

### Doble código (colegio + personal)

- [ ] Solo personal autorizado del centro puede configurar/rotar el código del colegio y emitir, reenviar o revocar códigos personales.
- [ ] El código del colegio y el código personal se entregan por canales separados (regla operativa documentada).
- [ ] Se emite un código personal independiente (un solo uso) por cada progenitor/tutor autorizado y por cada alumno.
- [ ] El código personal tiene formato legible de 8–10 caracteres sin caracteres ambiguos, generado con CSPRNG, sin PII, guardado como hash y con caducidad de 7–30 días.
- [ ] El consumo es atómico; reemitir un código para la misma invitación invalida el código pendiente anterior.
- [ ] El endpoint de registro y el de vinculación adicional aplican rate limiting estricto, bloqueo por intentos fallidos y respuestas de error uniformes sin enumeración.
- [ ] No se registran códigos personales, contraseñas ni secretos en logs, analítica o errores.

### Autenticación, autorización y vinculación de hijos

- [ ] El registro solicita código de colegio, código personal, correo electrónico y contraseña, y exige verificación del correo antes de dar acceso a datos del menor.
- [ ] El usuario ya autenticado puede vincular hijos adicionales desde la app introduciendo un nuevo par de códigos (colegio + personal), con los mismos controles de servidor.
- [ ] El colegio puede consultar qué correo ha activado cada código personal y revocar la relación padre/alumno de inmediato.
- [ ] Cada lectura y escritura comprueba sesión, `auth.uid()`, usuario activo, colegio, relación y alcance; no se confía en `school_id` ni `child_id` enviados por el cliente.
- [ ] Todas las tablas (incluidas las de códigos y relaciones) tienen RLS, grants mínimos y policies explícitas por operación.
- [ ] Hay pruebas de aislamiento entre padres, alumnos, colegios, cuentas sin verificar, usuarios revocados, usuarios no autenticados e intentos de fuerza bruta sobre códigos.
- [ ] La secret key/service role de Supabase solo existe en servidor seguro y nunca en el cliente.

### Datos y ciclo de vida

- [ ] Se recogen solo los códigos, correo, credenciales gestionadas por Auth, relación/alcance y auditoría mínima necesarios.
- [ ] No se piden DNI, salud, custodia u otros datos sensibles en el alta sin necesidad, base y control específicos.
- [ ] Hay plazos aprobados para códigos pendientes/consumidos, cuentas, relaciones, logs y copias de seguridad.
- [ ] La baja elimina o anonimiza según el plazo, revoca permisos y no permite reutilizar códigos antiguos.
- [ ] Se han probado exportación, supresión, rectificación, oposición/limitación y propagación a encargados cuando corresponda.

## Fuentes primarias consultadas

### Normativa y autoridades españolas

- [Reglamento (UE) 2016/679, texto consolidado en EUR-Lex](https://eur-lex.europa.eu/legal-content/EN/TXT/HTML/?uri=CELEX:02016R0679-20160504), especialmente artículos 5, 6, 7, 8, 9, 12-14, 17, 25, 28, 32-35, 37 y 44-49. La versión HTML consolidada es una herramienta de documentación; el texto auténtico es el publicado en el Diario Oficial, según el propio EUR-Lex.
- [AEPD: Criterios para el tratamiento de datos personales en centros educativos](https://www.aepd.es/infografias/criterios-tratamiento-datos-personales-centros-educativos.pdf), sobre responsable, información a familias, DPD y consentimiento expreso.
- [AEPD: Guía para centros educativos](https://www.aepd.es/guias/guia-centros-educativos.pdf), sobre menores, legitimación, transparencia, seguridad, encargados y transferencias en el entorno educativo.
- [AEPD: Seguridad de los tratamientos](https://www.aepd.es/derechos-y-deberes/cumple-tus-deberes/medidas-de-cumplimiento/seguridad-de-los-tratamientos), sobre el enfoque basado en riesgo del artículo 32 y la referencia al ENS para Administraciones Públicas.
- [AEPD: Notificación de brechas de datos personales](https://www.aepd.es/derechos-y-deberes/cumple-tus-deberes/medidas-de-cumplimiento/brechas-de-datos-personales-notificacion), sobre documentación, evaluación de riesgo y notificación en 72 horas.
- [BOE: Ley Orgánica 3/2018, texto consolidado](https://www.boe.es/eli/es/lo/2018/12/05/3/con), especialmente artículo 7 sobre consentimiento de menores y edad de 14 años en España.

### Seguridad de aplicaciones

- [OWASP Forgot Password Cheat Sheet](https://cheatsheetseries.owasp.org/cheatsheets/Forgot_Password_Cheat_Sheet.html), usado por analogía para el canje de códigos y el control antiabuso: respuestas uniformes, rate limiting, CSPRNG, almacenamiento mediante hash, un solo uso y expiración.
- [OWASP Session Management Cheat Sheet](https://cheatsheetseries.owasp.org/cheatsheets/Session_Management_Cheat_Sheet.html), sobre entropía, significado mínimo del identificador, TLS, cookies `Secure`/`HttpOnly`/`SameSite`, renovación tras cambios de privilegio y expiración.
- [OWASP Authentication Cheat Sheet](https://cheatsheetseries.owasp.org/cheatsheets/Authentication_Cheat_Sheet.html), sobre autenticación, verificación de correo, contraseñas y reautenticación tras eventos de riesgo.
- [OWASP Password Storage Cheat Sheet](https://cheatsheetseries.owasp.org/cheatsheets/Password_Storage_Cheat_Sheet.html), sobre algoritmos lentos y memory-hard y la prohibición práctica de almacenar contraseñas en claro.

### Supabase Auth y autorización

- [Supabase Auth: Users, invitaciones y usuarios](https://supabase.com/docs/guides/auth/users), sobre acciones administrativas de servidor, secret key, allowlist de redirecciones y metadatos editables por el usuario.
- [Supabase Auth: Passwordless email logins](https://supabase.com/docs/guides/auth/auth-email-passwordless), sobre verificación por correo y caducidad configurable.
- [Supabase Auth: Overview](https://supabase.com/docs/guides/auth/overview), sobre JWT de autenticación y su integración con RLS.
- [Supabase: Row Level Security](https://supabase.com/docs/guides/database/postgres/row-level-security), sobre activar RLS en tablas expuestas, combinar policies con grants, `auth.uid()`, `with check`, pruebas allow/deny y el bypass de RLS de la secret key.
