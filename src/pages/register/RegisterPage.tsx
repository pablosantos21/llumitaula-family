import { useState } from 'react';
import { Link, Navigate } from 'react-router-dom';
import {
  CheckCircle2,
  Circle,
  Heart,
  KeyRound,
  MailCheck,
  School,
} from 'lucide-react';
import { useAuth } from '@/contexts/AuthContext';
import {
  getPasswordRequirements,
  normalizeEmail,
  validateRegistrationForm,
} from '@/lib/registration-validation';
import {
  RegistrationApiError,
  RegistrationService,
} from '@/services/registration.service';
import { PrivacyNoticeRgpd } from '@/components/PrivacyNoticeRgpd';
import { Button } from '@/components/ui/button';
import {
  Card,
  CardContent,
  CardDescription,
  CardFooter,
  CardHeader,
  CardTitle,
} from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';

export default function RegisterPage() {
  const { isAuthenticated } = useAuth();

  const [schoolCode, setSchoolCode] = useState('');
  const [personalCode, setPersonalCode] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [error, setError] = useState('');
  const [isSubmitting, setIsSubmitting] = useState(false);

  const [pendingEmail, setPendingEmail] = useState<string | null>(null);
  const [resendStatus, setResendStatus] = useState<string | null>(null);
  const [resendError, setResendError] = useState<string | null>(null);
  const [isResending, setIsResending] = useState(false);

  if (isAuthenticated) {
    return <Navigate to="/children" replace />;
  }

  const passwordChecks = getPasswordRequirements(password, email);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');

    const validationError = validateRegistrationForm({
      schoolCode,
      personalCode,
      email,
      password,
      confirmPassword,
    });

    if (validationError) {
      setError(validationError);
      return;
    }

    setIsSubmitting(true);
    try {
      const result = await RegistrationService.registerParent({
        schoolCode,
        personalCode,
        email,
        password,
      });
      setPendingEmail(result.email);
      setPassword('');
      setConfirmPassword('');
      setPersonalCode('');
    } catch (err) {
      setError(
        err instanceof RegistrationApiError || err instanceof Error
          ? err.message
          : 'No se pudo completar el registro.',
      );
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleResend = async () => {
    if (!pendingEmail) return;
    setResendStatus(null);
    setResendError(null);
    setIsResending(true);

    try {
      const response = await RegistrationService.resendVerificationEmail(pendingEmail);
      setResendStatus(response.message);
    } catch (err) {
      setResendError(
        err instanceof Error
          ? err.message
          : 'No se pudo reenviar el correo de verificación.',
      );
    } finally {
      setIsResending(false);
    }
  };

  if (pendingEmail) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-gradient-to-br from-primary-100 to-primary-50 px-4 py-8">
        <Card className="w-full max-w-md">
          <CardHeader className="space-y-1 text-center">
            <div className="flex justify-center mb-3">
              <div className="bg-primary-100 p-3 rounded-full">
                <MailCheck className="h-8 w-8 text-primary-600" aria-hidden="true" />
              </div>
            </div>
            <CardTitle className="text-2xl font-bold text-gray-900">
              Verifica tu correo electrónico
            </CardTitle>
            <CardDescription>
              Hemos enviado un enlace de confirmación a{' '}
              <span className="font-medium text-gray-900">{pendingEmail}</span>
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-4 text-sm text-gray-600">
            <div className="rounded-lg bg-amber-50 border border-amber-200 p-3.5 text-amber-900">
              El acceso a los datos del menor permanecerá bloqueado hasta que
              confirmes tu correo electrónico e inicies sesión.
            </div>
            <p>
              Abre el mensaje que hemos enviado a tu correo, pulsa el enlace de
              verificación y después inicia sesión con tu correo y contraseña.
            </p>
            {resendStatus && (
              <div className="rounded-md bg-primary-50 border border-primary-200 p-3 text-primary-800">
                {resendStatus}
              </div>
            )}
            {resendError && (
              <div className="rounded-md bg-red-50 border border-red-100 p-3 text-red-600">
                {resendError}
              </div>
            )}
          </CardContent>
          <CardFooter className="flex flex-col gap-3">
            <Link to="/login" className="w-full">
              <Button type="button" className="w-full">
                Ir a iniciar sesión
              </Button>
            </Link>
            <Button
              type="button"
              variant="outline"
              className="w-full"
              disabled={isResending}
              onClick={handleResend}
            >
              {isResending
                ? 'Reenviando correo...'
                : 'Reenviar correo de verificación'}
            </Button>
          </CardFooter>
        </Card>
      </div>
    );
  }

  return (
    <div className="min-h-screen flex items-center justify-center bg-gradient-to-br from-primary-100 to-primary-50 px-4 py-8">
      <Card className="w-full max-w-lg">
        <CardHeader className="space-y-1 text-center">
          <div className="flex justify-center mb-3">
            <div className="bg-primary-100 p-3 rounded-full">
              <Heart className="h-8 w-8 text-primary-600" aria-hidden="true" />
            </div>
          </div>
          <CardTitle className="text-2xl font-bold text-gray-900">
            Registro de familias
          </CardTitle>
          <CardDescription>
            Introduce el código del centro y el código personal entregado por tu
            colegio
          </CardDescription>
        </CardHeader>

        <form onSubmit={handleSubmit} noValidate>
          <CardContent className="space-y-4">
            {error && (
              <div
                role="alert"
                className="bg-red-50 text-red-600 text-sm p-3 rounded-md border border-red-100"
              >
                {error}
              </div>
            )}

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div className="space-y-2">
                <Label htmlFor="school-code" className="flex items-center gap-1.5">
                  <School className="h-3.5 w-3.5 text-gray-500" aria-hidden="true" />
                  Código del colegio
                </Label>
                <Input
                  id="school-code"
                  type="text"
                  placeholder="Ej. CEIP-SOL-26"
                  value={schoolCode}
                  onChange={(e) => setSchoolCode(e.target.value)}
                  autoComplete="off"
                  autoCapitalize="characters"
                  spellCheck={false}
                  required
                />
              </div>

              <div className="space-y-2">
                <Label htmlFor="personal-code" className="flex items-center gap-1.5">
                  <KeyRound className="h-3.5 w-3.5 text-gray-500" aria-hidden="true" />
                  Código personal
                </Label>
                <Input
                  id="personal-code"
                  type="text"
                  placeholder="Código de 10 caracteres"
                  value={personalCode}
                  onChange={(e) => setPersonalCode(e.target.value)}
                  autoComplete="off"
                  autoCapitalize="characters"
                  spellCheck={false}
                  required
                />
              </div>
            </div>

            <div className="space-y-2">
              <Label htmlFor="register-email">Correo electrónico</Label>
              <Input
                id="register-email"
                type="email"
                placeholder="nombre@correo.com"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                onBlur={() => setEmail((prev) => normalizeEmail(prev))}
                autoComplete="email"
                required
              />
            </div>

            <div className="space-y-2">
              <Label htmlFor="register-password">Contraseña</Label>
              <Input
                id="register-password"
                type="password"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                autoComplete="new-password"
                required
              />
              <ul
                aria-label="Requisitos de contraseña"
                className="grid grid-cols-1 sm:grid-cols-2 gap-1 pt-1 text-xs"
              >
                <PasswordRuleItem
                  met={passwordChecks.minLength}
                  label="Al menos 10 caracteres"
                />
                <PasswordRuleItem
                  met={passwordChecks.hasUppercase}
                  label="Una letra mayúscula"
                />
                <PasswordRuleItem
                  met={passwordChecks.hasLowercase}
                  label="Una letra minúscula"
                />
                <PasswordRuleItem
                  met={passwordChecks.hasNumber}
                  label="Al menos un número"
                />
              </ul>
            </div>

            <div className="space-y-2">
              <Label htmlFor="register-confirm-password">Confirmar contraseña</Label>
              <Input
                id="register-confirm-password"
                type="password"
                value={confirmPassword}
                onChange={(e) => setConfirmPassword(e.target.value)}
                autoComplete="new-password"
                required
              />
            </div>

            <PrivacyNoticeRgpd />
          </CardContent>

          <CardFooter className="flex flex-col gap-3">
            <Button type="submit" className="w-full" disabled={isSubmitting}>
              {isSubmitting ? 'Creando cuenta...' : 'Crear cuenta'}
            </Button>
            <p className="text-sm text-center text-gray-600">
              ¿Ya tienes cuenta?{' '}
              <Link
                to="/login"
                className="font-medium text-primary-700 hover:text-primary-800 hover:underline"
              >
                Iniciar sesión
              </Link>
            </p>
          </CardFooter>
        </form>
      </Card>
    </div>
  );
}

function PasswordRuleItem({ met, label }: { met: boolean; label: string }) {
  return (
    <li
      className={`flex items-center gap-1.5 ${
        met ? 'text-primary-700 font-medium' : 'text-gray-500'
      }`}
    >
      {met ? (
        <CheckCircle2 className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
      ) : (
        <Circle className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
      )}
      <span>{label}</span>
    </li>
  );
}
