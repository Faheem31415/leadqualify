import { useState } from 'react';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { authApi, setAccessToken, setRefreshToken, type AuthUser } from '@/services/api';

export function AuthModal({
  open,
  onClose,
  onAuthenticated,
  required,
}: {
  open: boolean;
  onClose: () => void;
  onAuthenticated: (user: AuthUser) => void;
  required: boolean;
}) {
  const [mode, setMode] = useState<'login' | 'register'>('login');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [name, setName] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [isPending, setIsPending] = useState(false);

  if (!open) return null;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setIsPending(true);
    try {
      const res =
        mode === 'register'
          ? await authApi.register({ email, password, name: name || undefined })
          : await authApi.login({ email, password });

      setAccessToken(res.data.token);
      if (res.data.refreshToken) setRefreshToken(res.data.refreshToken);
      onAuthenticated(res.data.user);
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Authentication failed');
    } finally {
      setIsPending(false);
    }
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="auth-dialog-title"
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4"
    >
      <Card className="w-full max-w-md shadow-xl">
        <CardHeader>
          <CardTitle id="auth-dialog-title">
            {mode === 'login' ? 'Sign in to LeadQualify' : 'Create an account'}
          </CardTitle>
          <CardDescription>
            {mode === 'login'
              ? 'Sign in with your workspace credentials.'
              : 'Register a new workspace organization to manage campaigns.'}
          </CardDescription>
        </CardHeader>
        <CardContent>
          <form onSubmit={handleSubmit} className="space-y-4">
            {mode === 'register' && (
              <div className="space-y-1.5">
                <label htmlFor="auth-name" className="text-xs font-medium text-slate-700">
                  Full Name
                </label>
                <Input
                  id="auth-name"
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  placeholder="Alex Rivera"
                  disabled={isPending}
                />
              </div>
            )}

            <div className="space-y-1.5">
              <label htmlFor="auth-email" className="text-xs font-medium text-slate-700">
                Work Email
              </label>
              <Input
                id="auth-email"
                type="email"
                required
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder="alex@company.com"
                disabled={isPending}
              />
            </div>

            <div className="space-y-1.5">
              <label htmlFor="auth-password" className="text-xs font-medium text-slate-700">
                Password
              </label>
              <Input
                id="auth-password"
                type="password"
                required
                minLength={8}
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder="At least 8 characters"
                disabled={isPending}
              />
            </div>

            {error && (
              <div role="alert" className="rounded-lg border border-red-200 bg-red-50 p-2.5 text-xs text-red-700">
                {error}
              </div>
            )}

            <div className="flex items-center justify-between gap-2 pt-2">
              <button
                type="button"
                onClick={() => {
                  setMode(mode === 'login' ? 'register' : 'login');
                  setError(null);
                }}
                className="text-xs font-medium text-blue-600 hover:underline"
              >
                {mode === 'login' ? 'Need an account? Register' : 'Already have an account? Sign in'}
              </button>

              <div className="flex items-center gap-2">
                {!required && (
                  <Button type="button" variant="ghost" size="sm" onClick={onClose} disabled={isPending}>
                    Cancel
                  </Button>
                )}
                <Button type="submit" disabled={isPending}>
                  {isPending ? 'Submitting...' : mode === 'login' ? 'Sign In' : 'Register'}
                </Button>
              </div>
            </div>
          </form>
        </CardContent>
      </Card>
    </div>
  );
}
