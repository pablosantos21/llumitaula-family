import { useEffect, useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { AlertCircle, CheckCircle2, Loader2 } from 'lucide-react';
import { useAuth } from '@/contexts/AuthContext';
import { RegistrationService } from '@/services/registration.service';
import { Button } from '@/components/ui/button';
import {
  Card,
  CardContent,
  CardDescription,
  CardFooter,
  CardHeader,
  CardTitle,
} from '@/components/ui/card';

export default function VerifyEmailPage() {
  const [searchParams] = useSearchParams();
  const navigate = useNavigate();
  const { isAuthenticated, isLoading: authLoading } = useAuth();

  const tokenHash = searchParams.get('token_hash');
  const type = searchParams.get('type');
  const hasInvalidType = Boolean(tokenHash && type && type !== 'signup');

  const [status, setStatus] = useState<'verifying' | 'verified' | 'error'>(() => {
    if (hasInvalidType) return 'error';
    return tokenHash ? 'verifying' : 'verified';
  });
  const [errorMessage, setErrorMessage] = useState<string>(() =>
    hasInvalidType ? 'El enlace de verificación no es válido.' : '',
  );

  useEffect(() => {
    if (!tokenHash || hasInvalidType) return;

    let cancelled = false;

    const verify = async () => {
      try {
        await RegistrationService.verifyEmailWithTokenHash(tokenHash);
        if (cancelled) return;

        try {
          const result = await RegistrationService.finalizePendingRegistration();
          if (cancelled) return;
          if (result.status === 'consumed') {
            navigate('/children', {
              replace: true,
              state: { linkedChildId: result.childId, linkSuccess: true },
            });
            return;
          }
        } catch {
          // Si aún no hay sesión local activa, el usuario completará el canje al iniciar sesión.
        }

        setStatus('verified');
      } catch (err) {
        if (!cancelled) {
          setStatus('error');
          setErrorMessage(
            err instanceof Error
              ? err.message
              : 'El enlace de verificación no es válido o ha caducado.',
          );
        }
      }
    };

    void verify();

    return () => {
      cancelled = true;
    };
  }, [tokenHash, hasInvalidType, navigate]);

  useEffect(() => {
    if (tokenHash || authLoading || !isAuthenticated) return;

    let cancelled = false;
    void RegistrationService.finalizePendingRegistration()
      .then((result) => {
        if (cancelled) return;
        navigate('/children', {
          replace: true,
          state:
            result.status === 'consumed'
              ? { linkedChildId: result.childId, linkSuccess: true }
              : undefined,
        });
      })
      .catch(() => {
        if (!cancelled) {
          navigate('/children', { replace: true });
        }
      });

    return () => {
      cancelled = true;
    };
  }, [tokenHash, authLoading, isAuthenticated, navigate]);

  if (status === 'verifying') {
    return (
      <div className="min-h-screen flex items-center justify-center bg-gradient-to-br from-primary-100 to-primary-50 px-4">
        <Card className="w-full max-w-md text-center">
          <CardContent className="py-12 space-y-4">
            <Loader2
              className="h-10 w-10 animate-spin text-primary-600 mx-auto"
              aria-hidden="true"
            />
            <p className="text-sm text-gray-600">
              Verificando tu dirección de correo electrónico...
            </p>
          </CardContent>
        </Card>
      </div>
    );
  }

  if (status === 'error') {
    return (
      <div className="min-h-screen flex items-center justify-center bg-gradient-to-br from-primary-100 to-primary-50 px-4">
        <Card className="w-full max-w-md">
          <CardHeader className="text-center space-y-1">
            <div className="flex justify-center mb-3">
              <div className="bg-red-100 p-3 rounded-full">
                <AlertCircle className="h-8 w-8 text-red-600" aria-hidden="true" />
              </div>
            </div>
            <CardTitle className="text-xl font-bold text-gray-900">
              No se pudo verificar el correo
            </CardTitle>
            <CardDescription>{errorMessage}</CardDescription>
          </CardHeader>
          <CardFooter className="flex flex-col gap-3">
            <Link to="/login" className="w-full">
              <Button type="button" className="w-full">
                Ir a iniciar sesión
              </Button>
            </Link>
            <Link to="/registro" className="w-full">
              <Button type="button" variant="outline" className="w-full">
                Volver al registro
              </Button>
            </Link>
          </CardFooter>
        </Card>
      </div>
    );
  }

  return (
    <div className="min-h-screen flex items-center justify-center bg-gradient-to-br from-primary-100 to-primary-50 px-4">
      <Card className="w-full max-w-md">
        <CardHeader className="text-center space-y-1">
          <div className="flex justify-center mb-3">
            <div className="bg-primary-100 p-3 rounded-full">
              <CheckCircle2
                className="h-8 w-8 text-primary-600"
                aria-hidden="true"
              />
            </div>
          </div>
          <CardTitle className="text-2xl font-bold text-gray-900">
            Correo verificado
          </CardTitle>
          <CardDescription>
            Tu dirección de correo electrónico ha sido confirmada correctamente.
          </CardDescription>
        </CardHeader>
        <CardContent className="text-sm text-gray-600 text-center">
          Inicia sesión con tu correo y contraseña para completar la vinculación y
          acceder a la información escolar de tu hijo/a.
        </CardContent>
        <CardFooter>
          <Link to="/login?verificado=1" className="w-full">
            <Button type="button" className="w-full">
              Iniciar sesión
            </Button>
          </Link>
        </CardFooter>
      </Card>
    </div>
  );
}
