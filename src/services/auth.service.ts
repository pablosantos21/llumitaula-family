import { supabase } from '../lib/supabase';

export type UserRole = 'admin' | 'monitor' | 'parent' | 'worker' | 'supervisor';

export interface User {
    id: string;
    name: string;
    email: string;
    role: UserRole;
}

type AuthUser = NonNullable<Awaited<ReturnType<typeof supabase.auth.getUser>>['data']['user']>;

const VALID_ROLES: UserRole[] = ['admin', 'monitor', 'parent', 'worker', 'supervisor'];

export const RESTRICTED_ACCESS_MESSAGE =
    'Acceso restringido: esta aplicación es solo para familias.';
export const EMAIL_NOT_CONFIRMED_MESSAGE =
    'Debes verificar tu correo electrónico antes de iniciar sesión. Revisa tu bandeja de entrada.';
export const PROFILE_LOAD_ERROR_MESSAGE =
    'No se pudo verificar el perfil del usuario. Comprueba tu conexión e inténtalo de nuevo.';
export const SESSION_INTERRUPTED_MESSAGE =
    'La sesión se ha cerrado durante el inicio de sesión. Inténtalo de nuevo.';
export const CONNECTION_ERROR_MESSAGE =
    'Error de conexión. Comprueba tu conexión e inténtalo de nuevo.';
export const INVALID_CREDENTIALS_MESSAGE = 'Credenciales incorrectas';

/** Traduce errores de autenticación y perfil a mensajes comprensibles en español. */
export function getLoginErrorMessage(error: unknown): string {
    const message =
        error instanceof Error
            ? error.message
            : typeof error === 'object' &&
                error !== null &&
                'message' in error &&
                typeof (error as { message: unknown }).message === 'string'
              ? (error as { message: string }).message
              : typeof error === 'string'
                ? error
                : '';

    if (
        message === RESTRICTED_ACCESS_MESSAGE ||
        message === SESSION_INTERRUPTED_MESSAGE ||
        message === EMAIL_NOT_CONFIRMED_MESSAGE
    ) {
        return message;
    }

    if (/email not confirmed/i.test(message)) {
        return EMAIL_NOT_CONFIRMED_MESSAGE;
    }

    if (
        message === PROFILE_LOAD_ERROR_MESSAGE ||
        /failed to fetch|network|fetch|timeout|econnrefused|connection/i.test(message)
    ) {
        return CONNECTION_ERROR_MESSAGE;
    }

    return INVALID_CREDENTIALS_MESSAGE;
}

interface Profile {
    role: UserRole | null;
    fullName: string | null;
    active: boolean;
}

async function loadProfile(userId: string): Promise<Profile> {
    const { data, error } = await supabase
        .from('users')
        .select('role, full_name, active')
        .eq('id', userId)
        .maybeSingle();

    if (error) {
        console.error('Error fetching user profile:', error);
        throw new Error(PROFILE_LOAD_ERROR_MESSAGE);
    }

    const role = data && VALID_ROLES.includes(data.role as UserRole) ? (data.role as UserRole) : null;

    return { role, fullName: data?.full_name ?? null, active: data?.active === true };
}

/** Solo las cuentas parent activas y con correo verificado pueden usar la app (mismo criterio que RLS). */
async function getParentUser(authUser: AuthUser): Promise<User | null> {
    if (!authUser.email_confirmed_at) return null;

    const profile = await loadProfile(authUser.id);
    if (profile.role !== 'parent' || !profile.active) return null;

    return {
        id: authUser.id,
        name: profile.fullName || authUser.user_metadata?.name || authUser.email?.split('@')[0] || 'User',
        email: authUser.email || '',
        role: profile.role,
    };
}

function isTransientGetUserError(error: { name?: string; status?: number; message?: string }): boolean {
    if (error.name === 'AuthRetryableFetchError' || error.name === 'AuthUnknownError') {
        return true;
    }
    if (typeof error.status === 'number' && error.status >= 500) {
        return true;
    }
    return /failed to fetch|network|fetch|timeout|econnrefused|connection/i.test(error.message ?? '');
}

/**
 * Verifica una sesión ya establecida: si deja de corresponder a un parent activo
 * (rol revocado o cuenta desactivada) se cierra para no conservar tokens en localStorage.
 * Los errores al leer el perfil se propagan sin cerrar sesión (fallo transitorio).
 */
async function verifyParentSession(authUser: AuthUser): Promise<User | null> {
    const user = await getParentUser(authUser);
    if (!user) await supabase.auth.signOut();
    return user;
}

let authEpoch = 0;
let loginSeq = 0;
let signOutSeq = 0;
let pendingPasswordSignIns = 0;
const verifiedListeners = new Set<(user: User | null) => void>();

export const AuthService = {
    login: async (email: string, password: string): Promise<User> => {
        ++authEpoch;
        const currentLoginSeq = ++loginSeq;
        const startSignOutSeq = signOutSeq;
        pendingPasswordSignIns++;
        const { data, error } = await supabase.auth
            .signInWithPassword({
                email,
                password,
            })
            .finally(() => {
                pendingPasswordSignIns--;
            });

        if (error) {
            console.error('Login error:', error);
            throw new Error(error.message);
        }

        if (!data.user) {
            throw new Error('Login failed: No user returned');
        }

        // Solo un logout/SIGNED_OUT concurrente o un login posterior invalidan este intento;
        // eventos previos como INITIAL_SESSION nulo no deben cancelar el inicio de sesión.
        if (currentLoginSeq !== loginSeq || signOutSeq !== startSignOutSeq) {
            if (signOutSeq !== startSignOutSeq && currentLoginSeq === loginSeq) {
                await supabase.auth.signOut();
            }
            throw new Error(SESSION_INTERRUPTED_MESSAGE);
        }

        if (!data.user.email_confirmed_at) {
            await supabase.auth.signOut();
            throw new Error(EMAIL_NOT_CONFIRMED_MESSAGE);
        }

        const user = await verifyParentSession(data.user);
        if (!user) {
            throw new Error(RESTRICTED_ACCESS_MESSAGE);
        }

        if (currentLoginSeq !== loginSeq || signOutSeq !== startSignOutSeq) {
            throw new Error(SESSION_INTERRUPTED_MESSAGE);
        }

        for (const notify of verifiedListeners) {
            notify(user);
        }

        return user;
    },

    logout: async () => {
        ++authEpoch;
        ++signOutSeq;
        const { error } = await supabase.auth.signOut();
        if (error) {
            throw new Error(error.message);
        }
    },

    getCurrentUser: async (): Promise<User | null> => {
        const { data: { user }, error } = await supabase.auth.getUser();

        if (error) {
            // Sin sesión persistida (o session_not_found ya limpiado por GoTrue): nada que cerrar.
            if (
                error.name === 'AuthSessionMissingError' ||
                error.name === 'AuthRefreshDiscardedError'
            ) {
                return null;
            }
            if (isTransientGetUserError(error)) {
                console.error('Error verifying auth session:', error);
                throw new Error(PROFILE_LOAD_ERROR_MESSAGE);
            }
            // Token rechazado definitivamente (p. ej. 401/403 user_banned): purgar localStorage.
            await supabase.auth.signOut();
            return null;
        }

        if (!user) return null;

        return verifyParentSession(user);
    },

    /**
     * Emite el usuario parent verificado en cada cambio de sesión (incluido INITIAL_SESSION).
     * No confía en `session.user` local: revalida contra el servidor y public.users.
     * Comparte época con `login()` y `logout()` para descartar comprobaciones obsoletas
     * y evitar carreras con el `SIGNED_IN` intermedio de `signInWithPassword`.
     */
    onAuthStateChange: (
        callback: (user: User | null) => void,
        onError: (error: unknown) => void,
    ) => {
        let active = true;
        const notifyVerified = (user: User | null) => {
            if (active) callback(user);
        };
        verifiedListeners.add(notifyVerified);

        const { data: { subscription } } = supabase.auth.onAuthStateChange((event, session) => {
            if (event === 'SIGNED_IN' && pendingPasswordSignIns > 0) {
                return;
            }

            if (event === 'SIGNED_OUT') {
                ++signOutSeq;
            }

            const current = ++authEpoch;
            const isCurrent = () => active && current === authEpoch;

            if (!session?.user) {
                if (active && !(event === 'INITIAL_SESSION' && pendingPasswordSignIns > 0)) {
                    callback(null);
                }
                return;
            }

            void AuthService.getCurrentUser()
                .then((user) => {
                    if (isCurrent()) callback(user);
                })
                .catch((err: unknown) => {
                    if (isCurrent()) onError(err);
                });
        });

        return {
            data: {
                subscription: {
                    ...subscription,
                    unsubscribe: () => {
                        active = false;
                        verifiedListeners.delete(notifyVerified);
                        subscription.unsubscribe();
                    },
                },
            },
        };
    },
};
