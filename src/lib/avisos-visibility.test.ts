import { describe, expect, it } from 'vitest';
import { HIDDEN_AVISO_SLUGS, isAvisoVisible } from './avisos-visibility';

describe('avisos-visibility', () => {
    it('mantiene visible únicamente Menú Especial', () => {
        expect(isAvisoVisible('menu-especial')).toBe(true);
    });

    it('oculta ausencia, dieta y fuera de hora', () => {
        expect(isAvisoVisible('ausencia')).toBe(false);
        expect(isAvisoVisible('dieta')).toBe(false);
        expect(isAvisoVisible('fuera-de-hora')).toBe(false);
    });

    it('contiene exactamente los tres avisos ocultos esperados', () => {
        expect([...HIDDEN_AVISO_SLUGS].sort()).toEqual([
            'ausencia',
            'dieta',
            'fuera-de-hora',
        ]);
    });
});
