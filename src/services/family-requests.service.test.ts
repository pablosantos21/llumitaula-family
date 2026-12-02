import { beforeEach, describe, expect, it, vi } from 'vitest';

const { mockInsert, mockFrom } = vi.hoisted(() => ({
    mockInsert: vi.fn(),
    mockFrom: vi.fn(),
}));

vi.mock('../lib/supabase', () => ({
    supabase: { from: mockFrom },
}));

import { FamilyRequestService, type FamilyRequestInput } from './family-requests.service';

describe('FamilyRequestService.create', () => {
    beforeEach(() => {
        vi.clearAllMocks();
        mockInsert.mockResolvedValue({ error: null });
        mockFrom.mockReturnValue({ insert: mockInsert });
    });

    it('inserta solo las columnas permitidas aunque la entrada traiga campos extra', async () => {
        const input = {
            child_id: 'child-1',
            request_type: 'fuera_de_hora',
            date: '2026-12-03',
            message: 'Salida antes del horario habitual',
            payload: { direction: 'antes', estimated_time: '15:30' },
            id: 'forged-id',
            created_at: '2000-01-01T00:00:00Z',
            status: 'approved',
        } as FamilyRequestInput;

        await FamilyRequestService.create(input);

        expect(mockFrom).toHaveBeenCalledWith('family_requests');
        expect(mockInsert).toHaveBeenCalledWith({
            child_id: 'child-1',
            request_type: 'fuera_de_hora',
            date: '2026-12-03',
            message: 'Salida antes del horario habitual',
            contact_method: null,
            contact_detail: null,
            payload: { direction: 'antes', estimated_time: '15:30' },
        });
    });
});
