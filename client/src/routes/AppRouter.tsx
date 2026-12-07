import { useQueryClient } from '@tanstack/react-query';
import { BriefcaseBusiness, LayoutGrid, LogIn, LogOut, Settings } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { Link, Navigate, Route, Routes, useLocation } from 'react-router-dom';
import { AuthModal } from '@/components/auth/AuthModal';
import { Button } from '@/components/ui/button';
import { CampaignDashboardPage } from '@/pages/CampaignDashboardPage';
import { CampaignProcessingPage } from '@/pages/CampaignProcessingPage';
import { CreateCampaignPage } from '@/pages/CreateCampaignPage';
import { QualifiedLeadsPage } from '@/pages/QualifiedLeadsPage';
import { SettingsPage } from '@/pages/SettingsPage';
import {
  authApi,
  clearAccessToken,
  getAccessToken,
  getRefreshToken,
  type AuthUser,
} from '@/services/api';

export function AppRouter() {
  const queryClient = useQueryClient();
  const location = useLocation();
  const [user, setUser] = useState<AuthUser | null>(null);
  const [authRequired, setAuthRequired] = useState(false);
  const [authModalOpen, setAuthModalOpen] = useState(false);
  const authRequiredRef = useRef(authRequired);
  authRequiredRef.current = authRequired;
  const campaignsActive =
    location.pathname === '/' || location.pathname.startsWith('/campaigns');
  const settingsActive = location.pathname === '/settings';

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
    const onStorage = (event: StorageEvent) => {
      if (event.key !== 'leadqual_access_token') return;
      if (!event.newValue) {
        setUser(null);
        if (authRequiredRef.current) {
          setAuthModalOpen(true);
        }
        void queryClient.invalidateQueries();
      } else {
        authApi
          .me()
          .then((res) => {
            if (!active) return;
            setUser(res.data.user);
            setAuthRequired(res.data.authRequired);
            setAuthModalOpen(false);
            void queryClient.invalidateQueries();
          })
          .catch(() => {});
      }
    };
    window.addEventListener('leadqual:unauthorized', onUnauthorized);
    window.addEventListener('storage', onStorage);
    return () => {
      active = false;
      window.removeEventListener('leadqual:unauthorized', onUnauthorized);
      window.removeEventListener('storage', onStorage);
    };
  }, [queryClient]);

  const handleAuthenticated = (authedUser: AuthUser) => {
    setUser(authedUser);
    setAuthModalOpen(false);
    void queryClient.invalidateQueries();
  };

  const handleSignOut = () => {
    const refreshToken = getRefreshToken();
    if (refreshToken) {
      void authApi.logout(refreshToken).catch(() => {});
    }
    clearAccessToken();
    setUser(null);
    void queryClient.invalidateQueries();
    if (authRequired) {
      setAuthModalOpen(true);
    }
  };

  return (
    <div className="min-h-screen bg-slate-50 md:flex">
      <aside className="hidden w-56 shrink-0 border-r border-slate-200 bg-white md:flex md:flex-col">
        <div className="flex h-16 items-center gap-2.5 border-b border-slate-100 px-5">
          <span className="flex h-8 w-8 items-center justify-center rounded-lg bg-blue-600 text-white">
            <BriefcaseBusiness className="h-4 w-4" aria-hidden="true" />
          </span>
          <Link
            to="/"
            className="font-semibold tracking-tight text-slate-900 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-600 rounded"
          >
            roister
          </Link>
        </div>

        <nav aria-label="Primary navigation" className="flex-1 space-y-1 px-3 py-5">
          <p className="px-3 pb-2 text-[10px] font-semibold uppercase tracking-[0.16em] text-slate-400">
            Workspace
          </p>
          <Link
            to="/"
            aria-current={campaignsActive ? 'page' : undefined}
            className={`flex items-center gap-2.5 rounded-lg px-3 py-2 text-sm font-medium transition-colors ${
              campaignsActive
                ? 'bg-blue-50 text-blue-700'
                : 'text-slate-600 hover:bg-slate-50 hover:text-slate-900'
            }`}
          >
            <LayoutGrid className="h-4 w-4" aria-hidden="true" />
            Campaigns
          </Link>
          <Link
            to="/settings"
            aria-current={settingsActive ? 'page' : undefined}
            className={`flex items-center gap-2.5 rounded-lg px-3 py-2 text-sm font-medium transition-colors ${
              settingsActive
                ? 'bg-blue-50 text-blue-700'
                : 'text-slate-600 hover:bg-slate-50 hover:text-slate-900'
            }`}
          >
            <Settings className="h-4 w-4" aria-hidden="true" />
            Settings
          </Link>
        </nav>

        <div className="border-t border-slate-100 p-3">
          {user && getAccessToken() ? (
            <div className="space-y-2">
              <p className="truncate px-2 text-xs text-slate-500">{user.email}</p>
              <Button
                variant="ghost"
                size="sm"
                className="w-full justify-start"
                onClick={handleSignOut}
              >
                <LogOut className="h-3.5 w-3.5" aria-hidden="true" />
                Sign out
              </Button>
            </div>
          ) : (
            <Button
              variant="outline"
              size="sm"
              className="w-full"
              onClick={() => setAuthModalOpen(true)}
            >
              <LogIn className="h-3.5 w-3.5" aria-hidden="true" />
              Sign in
            </Button>
          )}
        </div>
      </aside>

      <div className="min-w-0 flex-1">
        <header className="flex h-14 items-center justify-between border-b border-slate-200 bg-white px-4 md:hidden">
          <Link to="/" className="font-semibold tracking-tight text-slate-900">
            roister
          </Link>
          {user && getAccessToken() ? (
            <Button variant="ghost" size="sm" onClick={handleSignOut}>
              <LogOut className="h-3.5 w-3.5" aria-hidden="true" />
              Sign out
            </Button>
          ) : (
            <Button variant="outline" size="sm" onClick={() => setAuthModalOpen(true)}>
              <LogIn className="h-3.5 w-3.5" aria-hidden="true" />
              Sign in
            </Button>
          )}
        </header>

        <nav
          aria-label="Mobile navigation"
          className="flex gap-2 border-b border-slate-200 bg-white px-4 py-2 md:hidden"
        >
          <Link
            to="/"
            aria-current={campaignsActive ? 'page' : undefined}
            className={`rounded-md px-3 py-1.5 text-sm font-medium ${
              campaignsActive ? 'bg-blue-50 text-blue-700' : 'text-slate-600'
            }`}
          >
            Campaigns
          </Link>
          <Link
            to="/campaigns/new"
            className="rounded-md px-3 py-1.5 text-sm font-medium text-slate-600"
          >
            Create campaign
          </Link>
          <Link
            to="/settings"
            aria-current={settingsActive ? 'page' : undefined}
            className={`rounded-md px-3 py-1.5 text-sm font-medium ${
              settingsActive ? 'bg-blue-50 text-blue-700' : 'text-slate-600'
            }`}
          >
            Settings
          </Link>
        </nav>

        <main className="mx-auto w-full max-w-7xl px-4 py-6 sm:px-6 lg:px-8">
          <Routes>
            <Route path="/" element={<CampaignDashboardPage />} />
            <Route path="/campaigns/new" element={<CreateCampaignPage />} />
            <Route path="/campaigns/:campaignId" element={<CampaignProcessingPage />} />
            <Route path="/campaigns/:campaignId/results" element={<QualifiedLeadsPage />} />
            <Route path="/settings" element={<SettingsPage user={user} onSignOut={handleSignOut} />} />
            <Route path="*" element={<Navigate to="/" replace />} />
          </Routes>
        </main>
        </div>

      <AuthModal
        open={authModalOpen}
        onClose={() => setAuthModalOpen(false)}
        onAuthenticated={handleAuthenticated}
        required={authRequired && !user}
      />
    </div>
  );
}
