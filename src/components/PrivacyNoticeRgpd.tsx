import { useState } from 'react';
import { ChevronDown, ChevronUp, ShieldCheck } from 'lucide-react';

export function PrivacyNoticeRgpd() {
  const [expanded, setExpanded] = useState(false);

  return (
    <section
      aria-label="Información sobre protección de datos"
      className="rounded-lg border border-primary-200 bg-primary-50/60 p-3.5 text-xs text-gray-700 space-y-2"
    >
      <div className="flex items-start gap-2">
        <ShieldCheck
          className="h-4 w-4 text-primary-700 shrink-0 mt-0.5"
          aria-hidden="true"
        />
        <div className="space-y-1 flex-1">
          <p className="font-semibold text-gray-900">
            Información básica sobre protección de datos (art. 13 RGPD)
          </p>
          <p>
            <strong>Responsable:</strong> el centro educativo titular (y, en
            centros públicos, la Administración educativa competente).{' '}
            <strong>Finalidad:</strong> gestionar tu cuenta familiar y la
            comunicación sobre menús, comedor e incidencias escolares del menor
            vinculado.
          </p>
          <p>
            <strong>Base jurídica:</strong> cumplimiento de una misión de interés
            público / obligación legal o relación educativa con el centro (no se
            solicita consentimiento opcional ni se realizan usos comerciales).
          </p>
        </div>
      </div>

      <button
        type="button"
        onClick={() => setExpanded((prev) => !prev)}
        aria-expanded={expanded}
        className="inline-flex items-center gap-1 font-medium text-primary-700 hover:text-primary-800 focus-visible:outline-none focus-visible:underline"
      >
        {expanded ? (
          <>
            Ocultar detalle informativo
            <ChevronUp className="h-3.5 w-3.5" aria-hidden="true" />
          </>
        ) : (
          <>
            Ver información completa (DPD, conservación y derechos)
            <ChevronDown className="h-3.5 w-3.5" aria-hidden="true" />
          </>
        )}
      </button>

      {expanded && (
        <div className="pt-2 border-t border-primary-200/80 space-y-1.5 text-gray-600">
          <p>
            <strong>Datos tratados y minimización:</strong> únicamente código del
            centro, código personal de un solo uso, correo electrónico y
            contraseña cifrada. No se recaban DNI/NIE ni datos bancarios.
          </p>
          <p>
            <strong>Destinatarios y encargados:</strong> personal autorizado del
            centro educativo y proveedores tecnológicos necesarios bajo contrato
            de encargo del art. 28 RGPD. El acceso a datos del menor permanece
            bloqueado hasta verificar tu correo electrónico.
          </p>
          <p>
            <strong>Conservación:</strong> durante la relación educativa activa y
            los plazos legales aplicables; el centro puede revocar el acceso en
            cualquier momento.
          </p>
          <p>
            <strong>Derechos y DPD:</strong> puedes ejercer acceso,
            rectificación, supresión, limitación, oposición y portabilidad ante el
            centro educativo o su Delegado de Protección de Datos (DPD), así como
            reclamar ante la Agencia Española de Protección de Datos (
            <span className="font-medium">www.aepd.es</span>).
          </p>
        </div>
      )}
    </section>
  );
}
