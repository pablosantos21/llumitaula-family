import { useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { ArrowLeft, KeyRound, School, UserPlus } from 'lucide-react';
import { validateLinkChildForm } from '@/lib/registration-validation';
import {
  RegistrationApiError,
  RegistrationService,
} from '@/services/registration.service';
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

export default function LinkChildPage() {
  const navigate = useNavigate();

  const [schoolCode, setSchoolCode] = useState('');
  const [personalCode, setPersonalCode] = useState('');
  const [error, setError] = useState('');
  const [isSubmitting, setIsSubmitting] = useState(false);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');

    const validationError = validateLinkChildForm({ schoolCode, personalCode });
    if (validationError) {
      setError(validationError);
      return;
    }

    setIsSubmitting(true);
    try {
      const result = await RegistrationService.linkChild({
        schoolCode,
        personalCode,
      });
      setPersonalCode('');
      navigate('/children', {
        replace: true,
        state: {
          linkedChildId: result.childId,
          linkSuccess: true,
        },
      });
    } catch (err) {
      setError(
        err instanceof RegistrationApiError || err instanceof Error
          ? err.message
          : 'No se pudo vincular el hijo/a.',
      );
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <div className="max-w-lg mx-auto space-y-4">
      <div>
        <Link
          to="/children"
          className="inline-flex items-center gap-1.5 text-sm font-medium text-gray-600 hover:text-gray-900"
        >
          <ArrowLeft className="h-4 w-4" aria-hidden="true" />
          Volver a Mis hijos
        </Link>
      </div>

      <Card>
        <CardHeader className="space-y-1">
          <div className="flex items-center gap-2.5">
            <div className="bg-primary-100 p-2.5 rounded-lg">
              <UserPlus className="h-5 w-5 text-primary-600" aria-hidden="true" />
            </div>
            <div>
              <CardTitle className="text-xl font-bold text-gray-900">
                Vincular otro hijo/a
              </CardTitle>
              <CardDescription>
                Introduce el código del colegio y el nuevo código personal de un
                solo uso
              </CardDescription>
            </div>
          </div>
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

            <div className="space-y-2">
              <Label htmlFor="link-school-code" className="flex items-center gap-1.5">
                <School className="h-3.5 w-3.5 text-gray-500" aria-hidden="true" />
                Código del colegio
              </Label>
              <Input
                id="link-school-code"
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
              <Label htmlFor="link-personal-code" className="flex items-center gap-1.5">
                <KeyRound className="h-3.5 w-3.5 text-gray-500" aria-hidden="true" />
                Código personal
              </Label>
              <Input
                id="link-personal-code"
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
          </CardContent>

          <CardFooter className="flex flex-col sm:flex-row gap-2">
            <Button type="submit" className="w-full sm:flex-1" disabled={isSubmitting}>
              {isSubmitting ? 'Vinculando...' : 'Vincular hijo/a'}
            </Button>
            <Link to="/children" className="w-full sm:w-auto">
              <Button type="button" variant="outline" className="w-full">
                Cancelar
              </Button>
            </Link>
          </CardFooter>
        </form>
      </Card>
    </div>
  );
}
