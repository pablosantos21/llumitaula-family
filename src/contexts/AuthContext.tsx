import { createContext, useContext, useState, useEffect, useRef } from 'react';
import type { ReactNode } from 'react';
import type { User } from '../services/auth.service';
import { AuthService } from '../services/auth.service';

interface AuthContextType {
    user: User | null;
    isLoading: boolean;
    login: (email: string, password: string) => Promise<void>;
    logout: () => Promise<void>;
    isAuthenticated: boolean;
}

const AuthContext = createContext<AuthContextType | undefined>(undefined);

export function AuthProvider({ children }: { children: ReactNode }) {
    const [user, setUser] = useState<User | null>(null);
    const [isLoading, setIsLoading] = useState(true);
    const mountedRef = useRef(true);

    useEffect(() => {
        mountedRef.current = true;
        let cancelled = false;

        // Fuente única serializada: emite INITIAL_SESSION al suscribirse y comparte época
        // con login()/logout(), evitando carreras entre lecturas de sesión concurrentes.
        const { data: { subscription } } = AuthService.onAuthStateChange(
            (nextUser) => {
                if (cancelled) return;
                setUser(nextUser);
                setIsLoading(false);
            },
            (error) => {
                if (cancelled) return;
                console.error('Error fetching current user:', error);
                setIsLoading(false);
            },
        );

        return () => {
            cancelled = true;
            mountedRef.current = false;
            subscription.unsubscribe();
        };
    }, []);

    const login = async (email: string, password: string) => {
        setIsLoading(true);
        try {
            const loggedInUser = await AuthService.login(email, password);
            if (mountedRef.current) setUser(loggedInUser);
        } finally {
            if (mountedRef.current) setIsLoading(false);
        }
    };

    const logout = async () => {
        setIsLoading(true);
        try {
            await AuthService.logout();
            if (mountedRef.current) setUser(null);
        } finally {
            if (mountedRef.current) setIsLoading(false);
        }
    };

    return (
        <AuthContext.Provider value={{ user, isLoading, login, logout, isAuthenticated: !!user }}>
            {children}
        </AuthContext.Provider>
    );
}

// eslint-disable-next-line react-refresh/only-export-components
export function useAuth() {
    const context = useContext(AuthContext);
    if (context === undefined) {
        throw new Error('useAuth must be used within an AuthProvider');
    }
    return context;
}
