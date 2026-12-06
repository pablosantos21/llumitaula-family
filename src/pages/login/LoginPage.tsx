import { useState } from 'react';
import { Link, Navigate, useNavigate, useSearchParams } from 'react-router-dom';
import { useAuth } from '../../contexts/AuthContext';
import { getLoginErrorMessage } from '../../services/auth.service';
import { RegistrationService } from '../../services/registration.service';
import { Button } from '../../components/ui/button';
import { Input } from '../../components/ui/input';
import { Label } from '../../components/ui/label';
import {
    Card,
    CardContent,
    CardDescription,
    CardFooter,
    CardHeader,
    CardTitle,
} from '../../components/ui/card';
import { CheckCircle2, Heart } from 'lucide-react';

export default function LoginPage() {
    const [email, setEmail] = useState('');
    const [password, setPassword] = useState('');
    const [error, setError] = useState('');
    const { login, isLoading, isAuthenticated } = useAuth();
    const navigate = useNavigate();
    const [searchParams] = useSearchParams();
    const isVerifiedRedirect = searchParams.get('verificado') === '1';

    if (isAuthenticated) {
        return <Navigate to="/children" replace />;
    }

    const handleSubmit = async (e: React.FormEvent) => {
        e.preventDefault();
        setError('');

        try {
            await login(email, password);

            let nextState: Record<string, unknown> | undefined;
            try {
                const hasPending = await RegistrationService.hasPendingRegistration();
                if (hasPending) {
                    const result = await RegistrationService.finalizePendingRegistration();
                    if (result.status === 'consumed') {
                        nextState = {
                            linkedChildId: result.childId,
                            linkSuccess: true,
                        };
                    }
                }
            } catch (finalizeErr) {
                nextState = {
                    pendingLinkError:
                        finalizeErr instanceof Error
                            ? finalizeErr.message
                            : 'No se pudo completar la vinculación inicial.',
                };
            }

            navigate('/children', { state: nextState });
        } catch (err) {
            setError(getLoginErrorMessage(err));
        }
    };

    return (
        <div className="min-h-screen flex items-center justify-center bg-gradient-to-br from-primary-100 to-primary-50 px-4">
            <Card className="w-full max-w-md">
                <CardHeader className="space-y-1 text-center">
                    <div className="flex justify-center mb-4">
                        <div className="bg-primary-100 p-3 rounded-full">
                            <Heart className="h-8 w-8 text-primary-600" />
                        </div>
                    </div>
                    <CardTitle className="text-2xl font-bold text-gray-900">
                        Llum i Taula
                    </CardTitle>
                    <CardDescription>
                        Acceso para familias - Consulta la información de tus hijos
                    </CardDescription>
                </CardHeader>
                <form onSubmit={handleSubmit}>
                    <CardContent className="space-y-4">
                        {isVerifiedRedirect && !error && (
                            <div className="flex items-start gap-2 bg-primary-50 text-primary-800 text-sm p-3 rounded-md border border-primary-200">
                                <CheckCircle2 className="h-4 w-4 shrink-0 mt-0.5" aria-hidden="true" />
                                <span>
                                    Correo verificado correctamente. Inicia sesión para acceder a tu cuenta.
                                </span>
                            </div>
                        )}
                        {error && (
                            <div className="bg-red-50 text-red-600 text-sm p-3 rounded-md border border-red-100">
                                {error}
                            </div>
                        )}
                        <div className="space-y-2">
                            <Label htmlFor="email">Correo electrónico</Label>
                            <Input
                                id="email"
                                type="email"
                                placeholder="nombre@correo.com"
                                value={email}
                                onChange={(e) => setEmail(e.target.value)}
                                required
                            />
                        </div>
                        <div className="space-y-2">
                            <div className="flex items-center justify-between">
                                <Label htmlFor="password">Contraseña</Label>
                            </div>
                            <Input
                                id="password"
                                type="password"
                                value={password}
                                onChange={(e) => setPassword(e.target.value)}
                                required
                            />
                        </div>
                    </CardContent>
                    <CardFooter className="flex flex-col gap-3">
                        <Button
                            type="submit"
                            className="w-full"
                            disabled={isLoading}
                        >
                            {isLoading ? 'Iniciando sesión...' : 'Iniciar sesión'}
                        </Button>
                        <p className="text-sm text-center text-gray-600">
                            ¿Primera vez con códigos del colegio?{' '}
                            <Link
                                to="/registro"
                                className="font-medium text-primary-700 hover:text-primary-800 hover:underline"
                            >
                                Regístrate aquí
                            </Link>
                        </p>
                    </CardFooter>
                </form>
            </Card>
        </div>
    );
}
