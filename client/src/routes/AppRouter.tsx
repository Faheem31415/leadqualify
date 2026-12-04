import { useQueryClient } from '@tanstack/react-query';
import { Filter, LogIn, LogOut } from 'lucide-react';
import { useEffect, useState } from 'react';
import { Link, Route, Routes } from 'react-router-dom';
import { AuthModal } from '@/components/auth/AuthModal';
import { Button } from '@/components/ui/button';
import { CampaignDashboardPage } from '@/pages/CampaignDashboardPage';
import { CampaignProcessingPage } from '@/pages/CampaignProcessingPage';
import { CreateCampaignPage } from '@/pages/CreateCampaignPage';
import { QualifiedLeadsPage } from '@/pages/QualifiedLeadsPage';
import { authApi, clearAccessToken, getAccessToken, type AuthUser } from '@/services/api';

export function AppRouter() {
  const queryClient = useQueryClient();
  const [user, setUser] = useState<AuthUser | null>(null);
  const [authRequired, setAuthRequired] = useState(false);
  const [authModalOpen, setAuthModalOpen] = useState(false);

  useEffect(() => {
    let active = true;
    authApi
      .me()
      .then((res) => {
        if (!active) return;
        setUser(res.data.user);
        setAuthRequired(res.data.authRequired);
      })
      .catch(() => {
        if (!active) return;
        setAuthRequired(true);
        if (!getAccessToken()) {
          setAuthModalOpen(true);
        }
      });

    const onUnauthorized = () => {
      clearAccessToken();
      setUser(null);
      setAuthRequired(true);
      setAuthModalOpen(true);
    };
    window.addEventListener('leadqual:unauthorized', onUnauthorized);
    return () => {
      active = false;
      window.removeEventListener('leadqual:unauthorized', onUnauthorized);
    };
  }, []);

  const handleAuthenticated = (authedUser: AuthUser) => {
    setUser(authedUser);
    setAuthModalOpen(false);
    void queryClient.invalidateQueries();
  };

  const handleSignOut = () => {
    clearAccessToken();
    setUser(null);
    void queryClient.invalidateQueries();
    if (authRequired) {
      setAuthModalOpen(true);
    }
  };

  return (
    <div className="min-h-screen bg-slate-50">
      <header className="border-b border-slate-200 bg-white">
        <div className="mx-auto flex h-14 max-w-7xl items-center justify-between px-4 sm:px-6 lg:px-8">
          <Link
            to="/"
            className="flex items-center gap-2 font-semibold text-slate-900 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-600 rounded"
          >
            <span className="flex h-8 w-8 items-center justify-center rounded-lg bg-blue-600 text-white">
              <Filter className="h-4 w-4" aria-hidden="true" />
            </span>
            <span>LeadQualify</span>
          </Link>
          <nav aria-label="Primary navigation" className="flex items-center gap-4 text-sm">
            <Link to="/" className="font-medium text-slate-600 hover:text-slate-900">
              Campaigns
            </Link>
            <Link to="/campaigns/new" className="font-medium text-blue-600 hover:text-blue-700">
              New Campaign
            </Link>
            {user && getAccessToken() ? (
              <div className="flex items-center gap-2 border-l border-slate-200 pl-3">
                <span className="hidden text-xs text-slate-500 sm:inline">{user.email}</span>
                <Button variant="ghost" size="sm" onClick={handleSignOut}>
                  <LogOut className="h-3.5 w-3.5" aria-hidden="true" />
                  Sign out
                </Button>
              </div>
            ) : (
              <Button variant="outline" size="sm" onClick={() => setAuthModalOpen(true)}>
                <LogIn className="h-3.5 w-3.5" aria-hidden="true" />
                Sign in
              </Button>
            )}
          </nav>
        </div>
      </header>

      <main className="mx-auto max-w-7xl px-4 py-6 sm:px-6 lg:px-8">
        <Routes>
          <Route path="/" element={<CampaignDashboardPage />} />
          <Route path="/campaigns/new" element={<CreateCampaignPage />} />
          <Route path="/campaigns/:campaignId" element={<CampaignProcessingPage />} />
          <Route path="/campaigns/:campaignId/results" element={<QualifiedLeadsPage />} />
        </Routes>
      </main>

      <AuthModal
        open={authModalOpen}
        onClose={() => setAuthModalOpen(false)}
        onAuthenticated={handleAuthenticated}
        required={authRequired && !user}
      />
    </div>
  );
}
