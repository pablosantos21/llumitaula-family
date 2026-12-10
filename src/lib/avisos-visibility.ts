export type AvisoSlug =
    | 'dieta'
    | 'ausencia'
    | 'menu-especial'
    | 'fuera-de-hora';

/**
 * Avisos ocultos temporalmente en la UI.
 * Se conservan sus formularios, rutas y validaciones sin eliminar código.
 */
export const HIDDEN_AVISO_SLUGS: ReadonlySet<string> = new Set<AvisoSlug>([
    'dieta',
    'ausencia',
    'fuera-de-hora',
]);

/** Indica si un tipo de aviso debe mostrarse y ser accesible en la aplicación. */
export function isAvisoVisible(slug: string): boolean {
    return !HIDDEN_AVISO_SLUGS.has(slug);
}
