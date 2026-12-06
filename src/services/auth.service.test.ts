import { beforeEach, describe, expect, it, vi } from 'vitest';

const { mockSignInWithPassword, mockSignOut, mockGetUser, mockOnAuthStateChange, mockFrom } =
    vi.hoisted(() => ({
        mockSignInWithPassword: vi.fn(),
        mockSignOut: vi.fn(),
        mockGetUser: vi.fn(),
        mockOnAuthStateChange: vi.fn(),
        mockFrom: vi.fn(),
    }));

vi.mock('../lib/supabase', () => ({
    supabase: {
        auth: {
            signInWithPassword: mockSignInWithPassword,
            signOut: mockSignOut,
            getUser: mockGetUser,
            onAuthStateChange: mockOnAuthStateChange,
        },
        from: mockFrom,
    },
}));

import {
    AuthService,
    CONNECTION_ERROR_MESSAGE,
    EMAIL_NOT_CONFIRMED_MESSAGE,
    getLoginErrorMessage,
    INVALID_CREDENTIALS_MESSAGE,
    PROFILE_LOAD_ERROR_MESSAGE,
    RESTRICTED_ACCESS_MESSAGE,
    SESSION_INTERRUPTED_MESSAGE,
} from './auth.service';

function mockProfileQuery(result: { data: unknown; error: unknown }) {
    const maybeSingle = vi.fn().mockResolvedValue(result);
    const eq = vi.fn().mockReturnValue({ maybeSingle });
    const select = vi.fn().mockReturnValue({ eq });
    mockFrom.mockReturnValue({ select });
}

describe('getLoginErrorMessage', () => {
    it('distingue acceso restringido, fallos de red y credenciales inválidas', () => {
        expect(getLoginErrorMessage(new Error(RESTRICTED_ACCESS_MESSAGE))).toBe(
            RESTRICTED_ACCESS_MESSAGE,
        );
        expect(getLoginErrorMessage(new Error(PROFILE_LOAD_ERROR_MESSAGE))).toBe(
            CONNECTION_ERROR_MESSAGE,
        );
        expect(getLoginErrorMessage(new TypeError('Failed to fetch'))).toBe(
            CONNECTION_ERROR_MESSAGE,
        );
        expect(getLoginErrorMessage(new Error('Invalid login credentials'))).toBe(
            INVALID_CREDENTIALS_MESSAGE,
        );
        expect(getLoginErrorMessage(new Error('Email not confirmed'))).toBe(
            EMAIL_NOT_CONFIRMED_MESSAGE,
        );
        expect(getLoginErrorMessage(new Error(SESSION_INTERRUPTED_MESSAGE))).toBe(
            SESSION_INTERRUPTED_MESSAGE,
        );
        expect(getLoginErrorMessage(null)).toBe(INVALID_CREDENTIALS_MESSAGE);
    });
});

describe('AuthService.login', () => {
    beforeEach(() => {
        vi.clearAllMocks();
        mockSignOut.mockResolvedValue({ error: null });
    });

    it('inicia sesión correctamente para una cuenta con rol parent', async () => {
        mockSignInWithPassword.mockResolvedValue({
            data: {
                user: {
                    id: 'user-1',
                    email: 'familia@ejemplo.com',
                    email_confirmed_at: '2026-12-06T10:00:00Z',
                    user_metadata: {},
                },
            },
            error: null,
        });
        mockProfileQuery({
            data: { role: 'parent', full_name: 'María López', active: true },
            error: null,
        });

        const user = await AuthService.login('familia@ejemplo.com', 'secret');

        expect(user).toEqual({
            id: 'user-1',
            name: 'María López',
            email: 'familia@ejemplo.com',
            role: 'parent',
        });
        expect(mockSignOut).not.toHaveBeenCalled();
    });

    it('cierra sesión y bloquea el acceso si la cuenta parent no tiene correo verificado', async () => {
        mockSignInWithPassword.mockResolvedValue({
            data: {
                user: {
                    id: 'user-unverified',
                    email: 'pendiente@ejemplo.com',
                    email_confirmed_at: null,
                    user_metadata: {},
                },
            },
            error: null,
        });

        await expect(
            AuthService.login('pendiente@ejemplo.com', 'secret'),
        ).rejects.toThrow(EMAIL_NOT_CONFIRMED_MESSAGE);
        expect(mockSignOut).toHaveBeenCalledTimes(1);
        expect(mockFrom).not.toHaveBeenCalled();
    });

    it('cierra sesión y lanza acceso restringido cuando el usuario no es parent', async () => {
        mockSignInWithPassword.mockResolvedValue({
            data: {
                user: {
                    id: 'user-2',
                    email: 'monitor@ejemplo.com',
                    email_confirmed_at: '2026-12-06T10:00:00Z',
                    user_metadata: {},
                },
            },
            error: null,
        });
        mockProfileQuery({
            data: { role: 'monitor', full_name: 'Monitor' },
            error: null,
        });

        await expect(
            AuthService.login('monitor@ejemplo.com', 'secret'),
        ).rejects.toThrow(RESTRICTED_ACCESS_MESSAGE);
        expect(mockSignOut).toHaveBeenCalledTimes(1);
    });

    it('cierra sesión y lanza acceso restringido cuando la cuenta parent está desactivada', async () => {
        mockSignInWithPassword.mockResolvedValue({
            data: {
                user: {
                    id: 'user-3',
                    email: 'baja@ejemplo.com',
                    email_confirmed_at: '2026-12-06T10:00:00Z',
                    user_metadata: {},
                },
            },
            error: null,
        });
        mockProfileQuery({
            data: { role: 'parent', full_name: 'Familia de baja', active: false },
            error: null,
        });

        await expect(
            AuthService.login('baja@ejemplo.com', 'secret'),
        ).rejects.toThrow(RESTRICTED_ACCESS_MESSAGE);
        expect(mockSignOut).toHaveBeenCalledTimes(1);
    });

    it('no confunde un error de red al leer el perfil con acceso restringido ni destruye la sesión', async () => {
        mockSignInWithPassword.mockResolvedValue({
            data: {
                user: {
                    id: 'user-1',
                    email: 'familia@ejemplo.com',
                    email_confirmed_at: '2026-12-06T10:00:00Z',
                    user_metadata: {},
                },
            },
            error: null,
        });
        mockProfileQuery({
            data: null,
            error: { message: 'Failed to fetch' },
        });

        await expect(
            AuthService.login('familia@ejemplo.com', 'secret'),
        ).rejects.toThrow(PROFILE_LOAD_ERROR_MESSAGE);
        expect(mockSignOut).not.toHaveBeenCalled();
    });

    it('propaga el error de credenciales incorrectas cuando falla signInWithPassword', async () => {
        mockSignInWithPassword.mockResolvedValue({
            data: { user: null },
            error: { message: 'Invalid login credentials' },
        });

        await expect(
            AuthService.login('familia@ejemplo.com', 'wrong'),
        ).rejects.toThrow('Invalid login credentials');
        expect(mockFrom).not.toHaveBeenCalled();
    });
});

describe('AuthService.getCurrentUser', () => {
    const persistedUser = {
        id: 'user-1',
        email: 'familia@ejemplo.com',
        email_confirmed_at: '2026-12-06T10:00:00Z',
        user_metadata: {},
    };

    beforeEach(() => {
        vi.clearAllMocks();
        mockSignOut.mockResolvedValue({ error: null });
        mockGetUser.mockResolvedValue({ data: { user: persistedUser }, error: null });
    });

    it('devuelve la familia cuando la sesión persistida sigue siendo parent activo', async () => {
        mockProfileQuery({
            data: { role: 'parent', full_name: 'María López', active: true },
            error: null,
        });

        await expect(AuthService.getCurrentUser()).resolves.toEqual({
            id: 'user-1',
            name: 'María López',
            email: 'familia@ejemplo.com',
            role: 'parent',
        });
        expect(mockSignOut).not.toHaveBeenCalled();
    });

    it('devuelve null y cierra sesión si la sesión persistida no tiene correo verificado', async () => {
        mockGetUser.mockResolvedValue({
            data: {
                user: {
                    id: 'user-unverified',
                    email: 'pendiente@ejemplo.com',
                    email_confirmed_at: null,
                    user_metadata: {},
                },
            },
            error: null,
        });

        await expect(AuthService.getCurrentUser()).resolves.toBeNull();
        expect(mockSignOut).toHaveBeenCalledTimes(1);
    });

    it('cierra la sesión persistida cuando la cuenta ha sido desactivada', async () => {
        mockProfileQuery({
            data: { role: 'parent', full_name: 'María López', active: false },
            error: null,
        });

        await expect(AuthService.getCurrentUser()).resolves.toBeNull();
        expect(mockSignOut).toHaveBeenCalledTimes(1);
    });

    it('cierra la sesión persistida cuando se ha revocado el rol parent', async () => {
        mockProfileQuery({
            data: { role: 'monitor', full_name: 'María López', active: true },
            error: null,
        });

        await expect(AuthService.getCurrentUser()).resolves.toBeNull();
        expect(mockSignOut).toHaveBeenCalledTimes(1);
    });

    it('no destruye la sesión ante un error de red al leer el perfil', async () => {
        mockProfileQuery({ data: null, error: { message: 'Failed to fetch' } });

        await expect(AuthService.getCurrentUser()).rejects.toThrow(PROFILE_LOAD_ERROR_MESSAGE);
        expect(mockSignOut).not.toHaveBeenCalled();
    });

    it('no destruye la sesión ni emite usuario nulo si getUser falla por red transitoria', async () => {
        mockGetUser.mockResolvedValue({
            data: { user: null },
            error: { name: 'AuthRetryableFetchError', status: 0, message: 'Load failed' },
        });

        await expect(AuthService.getCurrentUser()).rejects.toThrow(PROFILE_LOAD_ERROR_MESSAGE);
        expect(mockSignOut).not.toHaveBeenCalled();
    });

    it('cierra la sesión local si getUser rechaza el token (p. ej. usuario baneado o revocado)', async () => {
        mockGetUser.mockResolvedValue({
            data: { user: null },
            error: { name: 'AuthApiError', status: 403, message: 'User is banned' },
        });

        await expect(AuthService.getCurrentUser()).resolves.toBeNull();
        expect(mockSignOut).toHaveBeenCalledTimes(1);
    });

    it('devuelve null sin llamar a signOut cuando no hay sesión activa (AuthSessionMissingError)', async () => {
        mockGetUser.mockResolvedValue({
            data: { user: null },
            error: { name: 'AuthSessionMissingError', status: 400, message: 'Auth session missing!' },
        });

        await expect(AuthService.getCurrentUser()).resolves.toBeNull();
        expect(mockSignOut).not.toHaveBeenCalled();
    });
});

describe('AuthService.onAuthStateChange', () => {
    type Handler = (event: string, session: { user: unknown } | null) => void;
    const sessionUser = {
        id: 'user-1',
        email: 'familia@ejemplo.com',
        email_confirmed_at: '2026-12-06T10:00:00Z',
        user_metadata: {},
    };

    function subscribe() {
        const callback = vi.fn();
        const onError = vi.fn();
        const result = AuthService.onAuthStateChange(callback, onError);
        const handler = mockOnAuthStateChange.mock.calls[0][0] as Handler;
        return { handler, callback, onError, unsubscribe: () => result.data.subscription.unsubscribe() };
    }

    const flush = () => new Promise((resolve) => setTimeout(resolve, 0));

    beforeEach(() => {
        vi.clearAllMocks();
        mockSignOut.mockResolvedValue({ error: null });
        mockGetUser.mockResolvedValue({ data: { user: sessionUser }, error: null });
        mockOnAuthStateChange.mockReturnValue({ data: { subscription: { unsubscribe: vi.fn() } } });
    });

    it('emite la familia verificada cuando hay sesión de un parent activo', async () => {
        mockProfileQuery({
            data: { role: 'parent', full_name: 'María López', active: true },
            error: null,
        });
        const { handler, callback } = subscribe();

        handler('INITIAL_SESSION', { user: sessionUser });
        await flush();

        expect(callback).toHaveBeenCalledTimes(1);
        expect(callback).toHaveBeenCalledWith(expect.objectContaining({ id: 'user-1', role: 'parent' }));
    });

    it('cierra la sesión y emite null cuando la cuenta ha sido desactivada', async () => {
        mockProfileQuery({
            data: { role: 'parent', full_name: 'María López', active: false },
            error: null,
        });
        const { handler, callback } = subscribe();

        handler('TOKEN_REFRESHED', { user: sessionUser });
        await flush();

        expect(mockSignOut).toHaveBeenCalledTimes(1);
        expect(callback).toHaveBeenLastCalledWith(null);
    });

    it('descarta la verificación obsoleta si llega un cierre de sesión mientras se resolvía', async () => {
        let resolveProfile: (value: unknown) => void = () => {};
        const maybeSingle = vi.fn(() => new Promise((resolve) => { resolveProfile = resolve; }));
        mockFrom.mockReturnValue({ select: () => ({ eq: () => ({ maybeSingle }) }) });
        const { handler, callback } = subscribe();

        handler('SIGNED_IN', { user: sessionUser });
        await flush();
        handler('SIGNED_OUT', null);
        resolveProfile({ data: { role: 'parent', full_name: 'María López', active: true }, error: null });
        await flush();

        expect(callback).toHaveBeenCalledTimes(1);
        expect(callback).toHaveBeenCalledWith(null);
    });

    it('notifica el error sin cerrar sesión si falla la lectura del perfil', async () => {
        mockProfileQuery({ data: null, error: { message: 'Failed to fetch' } });
        const { handler, callback, onError } = subscribe();

        handler('INITIAL_SESSION', { user: sessionUser });
        await flush();

        expect(callback).not.toHaveBeenCalled();
        expect(onError).toHaveBeenCalledTimes(1);
        expect(mockSignOut).not.toHaveBeenCalled();
    });

    it('no invoca callback ni onError tras unsubscribe si había una verificación en vuelo', async () => {
        let resolveProfile: (value: unknown) => void = () => {};
        const maybeSingle = vi.fn(() => new Promise((resolve) => { resolveProfile = resolve; }));
        mockFrom.mockReturnValue({ select: () => ({ eq: () => ({ maybeSingle }) }) });
        const { handler, callback, onError, unsubscribe } = subscribe();

        handler('INITIAL_SESSION', { user: sessionUser });
        await flush();
        unsubscribe();
        resolveProfile({ data: { role: 'parent', full_name: 'María López', active: true }, error: null });
        await flush();

        expect(callback).not.toHaveBeenCalled();
        expect(onError).not.toHaveBeenCalled();
    });

    it('serializa login() con el SIGNED_IN emitido por signInWithPassword sin duplicar lecturas ni adelantar estado', async () => {
        let resolveProfile: (value: unknown) => void = () => {};
        const maybeSingle = vi.fn(() => new Promise((resolve) => { resolveProfile = resolve; }));
        mockFrom.mockReturnValue({ select: () => ({ eq: () => ({ maybeSingle }) }) });
        const { handler, callback } = subscribe();

        mockSignInWithPassword.mockImplementation(async () => {
            handler('SIGNED_IN', { user: sessionUser });
            return { data: { user: sessionUser }, error: null };
        });

        const loginPromise = AuthService.login('familia@ejemplo.com', 'secret');
        await flush();

        expect(callback).not.toHaveBeenCalled();
        expect(mockGetUser).not.toHaveBeenCalled();
        expect(maybeSingle).toHaveBeenCalledTimes(1);

        resolveProfile({ data: { role: 'parent', full_name: 'María López', active: true }, error: null });
        const loggedInUser = await loginPromise;

        expect(loggedInUser).toEqual(expect.objectContaining({ id: 'user-1', role: 'parent' }));
        expect(callback).toHaveBeenCalledTimes(1);
        expect(callback).toHaveBeenCalledWith(loggedInUser);
    });

    it('cancela login() y no revive la sesión si llega SIGNED_OUT mientras se verifica el perfil', async () => {
        let resolveProfile: (value: unknown) => void = () => {};
        const maybeSingle = vi.fn(() => new Promise((resolve) => { resolveProfile = resolve; }));
        mockFrom.mockReturnValue({ select: () => ({ eq: () => ({ maybeSingle }) }) });
        const { handler, callback } = subscribe();

        mockSignInWithPassword.mockImplementation(async () => {
            handler('SIGNED_IN', { user: sessionUser });
            return { data: { user: sessionUser }, error: null };
        });

        const loginPromise = AuthService.login('familia@ejemplo.com', 'secret');
        await flush();
        handler('SIGNED_OUT', null);
        resolveProfile({ data: { role: 'parent', full_name: 'María López', active: true }, error: null });

        await expect(loginPromise).rejects.toThrow(SESSION_INTERRUPTED_MESSAGE);
        expect(callback).toHaveBeenCalledTimes(1);
        expect(callback).toHaveBeenCalledWith(null);
    });

    it('no cancela login() si INITIAL_SESSION nulo llega mientras signInWithPassword está en curso', async () => {
        let resolveSignIn: (value: unknown) => void = () => {};
        mockSignInWithPassword.mockImplementation(
            () => new Promise((resolve) => { resolveSignIn = resolve; }),
        );
        mockProfileQuery({
            data: { role: 'parent', full_name: 'María López', active: true },
            error: null,
        });
        const { handler, callback } = subscribe();

        const loginPromise = AuthService.login('familia@ejemplo.com', 'secret');
        handler('INITIAL_SESSION', null);
        await flush();

        resolveSignIn({ data: { user: sessionUser }, error: null });
        const loggedInUser = await loginPromise;

        expect(loggedInUser).toEqual(expect.objectContaining({ id: 'user-1', role: 'parent' }));
        expect(mockSignOut).not.toHaveBeenCalled();
        expect(callback).toHaveBeenLastCalledWith(loggedInUser);
    });
});
