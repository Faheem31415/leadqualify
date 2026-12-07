import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  Activity,
  AlertTriangle,
  CheckCircle2,
  Clock,
  Cpu,
  Play,
  RefreshCw,
  RotateCcw,
  Shield,
  Sliders,
  XCircle,
} from 'lucide-react';
import { useState } from 'react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Skeleton } from '@/components/ui/dialog';
import { settingsApi, type AuthUser, type LlmProviderStatus, type ProviderStatusState } from '@/services/api';

function formatCooldown(seconds: number): string {
  if (seconds <= 0) return '0s';
  const mins = Math.floor(seconds / 60);
  const secs = seconds % 60;
  return mins > 0 ? `${mins}m ${secs}s` : `${secs}s`;
}

function StatusBadge({ status, cooldownSeconds }: { status: ProviderStatusState; cooldownSeconds: number }) {
  switch (status) {
    case 'healthy':
      return (
        <Badge variant="green" className="gap-1">
          <CheckCircle2 className="h-3 w-3" aria-hidden="true" />
          Healthy
        </Badge>
      );
    case 'exhausted':
      return (
        <Badge variant="red" className="gap-1">
          <XCircle className="h-3 w-3" aria-hidden="true" />
          Exhausted {cooldownSeconds > 0 ? `(${formatCooldown(cooldownSeconds)})` : ''}
        </Badge>
      );
    case 'cooldown':
      return (
        <Badge variant="amber" className="gap-1">
          <Clock className="h-3 w-3" aria-hidden="true" />
          Cooldown {cooldownSeconds > 0 ? `(${formatCooldown(cooldownSeconds)})` : ''}
        </Badge>
      );
    case 'disabled':
      return (
        <Badge variant="red" className="gap-1">
          <AlertTriangle className="h-3 w-3" aria-hidden="true" />
          Disabled
        </Badge>
      );
    case 'idle':
      return (
        <Badge variant="blue" className="gap-1">
          <Activity className="h-3 w-3" aria-hidden="true" />
          Ready
        </Badge>
      );
    case 'unconfigured':
      return <Badge variant="slate">Not configured</Badge>;
  }
}

export function SettingsPage({
  user,
  onSignOut,
}: {
  user: AuthUser | null;
  onSignOut: () => void;
}) {
  const queryClient = useQueryClient();
  const [testingId, setTestingId] = useState<string | null>(null);
  const [testResult, setTestResult] = useState<{
    providerId: string;
    ok: boolean;
    latencyMs: number;
    error: string | null;
  } | null>(null);

  const overviewQuery = useQuery({
    queryKey: ['settings-llm'],
    queryFn: () => settingsApi.getLlmOverview(),
    refetchInterval: 5000,
  });

  const testMutation = useMutation({
    mutationFn: (providerId: string) => settingsApi.testProvider(providerId),
    onMutate: (providerId) => {
      setTestingId(providerId);
      setTestResult(null);
    },
    onSuccess: (res) => {
      setTestResult(res.data);
      void queryClient.invalidateQueries({ queryKey: ['settings-llm'] });
    },
    onSettled: () => {
      setTestingId(null);
    },
  });

  const resetMutation = useMutation({
    mutationFn: (providerId?: string) => settingsApi.resetCooldowns(providerId),
    onSuccess: () => {
      setTestResult(null);
      void queryClient.invalidateQueries({ queryKey: ['settings-llm'] });
    },
  });

  const data = overviewQuery.data?.data;
  const exhaustedCount =
    data?.providers.filter((p) => p.status === 'exhausted' || p.status === 'disabled').length ?? 0;
  const configuredCount = data?.providers.filter((p) => p.configured).length ?? 0;

  return (
    <div className="space-y-6">
      <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-slate-900">Settings</h1>
          <p className="mt-1 text-sm text-slate-500">
            Monitor available LLM models, live quota/exhaustion status, and worker configuration.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <Button
            variant="outline"
            size="sm"
            onClick={() => void overviewQuery.refetch()}
            disabled={overviewQuery.isFetching}
          >
            <RefreshCw
              className={`h-3.5 w-3.5 ${overviewQuery.isFetching ? 'animate-spin' : ''}`}
              aria-hidden="true"
            />
            Refresh
          </Button>
          <Button
            variant="outline"
            size="sm"
            onClick={() => resetMutation.mutate(undefined)}
            disabled={resetMutation.isPending}
          >
            <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
            Clear Status
          </Button>
        </div>
      </div>

      {overviewQuery.isLoading ? (
        <div className="space-y-4">
          <Skeleton className="h-24 w-full" />
          <Skeleton className="h-64 w-full" />
        </div>
      ) : overviewQuery.isError || !data ? (
        <div role="alert" className="rounded-xl border border-red-200 bg-red-50 p-6 text-sm text-red-700">
          Failed to load settings:{' '}
          {overviewQuery.error instanceof Error ? overviewQuery.error.message : 'Unknown error'}
        </div>
      ) : (
        <>
          <div className="grid gap-4 sm:grid-cols-3">
            <Card>
              <CardContent className="pt-5">
                <p className="text-xs font-medium text-slate-500">Provider Mode</p>
                <p className="mt-1 text-lg font-semibold uppercase text-slate-900">
                  {data.providerMode}
                </p>
                <p className="mt-1 text-xs text-slate-500">
                  Order: {data.failoverOrder.length > 0 ? data.failoverOrder.join(' → ') : 'None'}
                </p>
              </CardContent>
            </Card>
            <Card>
              <CardContent className="pt-5">
                <p className="text-xs font-medium text-slate-500">Configured Models</p>
                <p className="mt-1 text-lg font-semibold text-slate-900">
                  {configuredCount} / {data.providers.length}
                </p>
                <p className="mt-1 text-xs text-slate-500">Active failover pool</p>
              </CardContent>
            </Card>
            <Card>
              <CardContent className="pt-5">
                <p className="text-xs font-medium text-slate-500">Exhausted / Disabled</p>
                <p
                  className={`mt-1 text-lg font-semibold ${
                    exhaustedCount > 0 ? 'text-red-600' : 'text-emerald-700'
                  }`}
                >
                  {exhaustedCount}
                </p>
                <p className="mt-1 text-xs text-slate-500">Auto-refreshes every 5s</p>
              </CardContent>
            </Card>
          </div>

          {testResult && (
            <div
              role="status"
              className={`rounded-xl border p-4 text-sm ${
                testResult.ok
                  ? 'border-emerald-200 bg-emerald-50 text-emerald-800'
                  : 'border-red-200 bg-red-50 text-red-800'
              }`}
            >
              <strong>{testResult.providerId.toUpperCase()} health check:</strong>{' '}
              {testResult.ok
                ? `Succeeded in ${testResult.latencyMs}ms.`
                : `Failed (${testResult.error ?? 'Unknown error'}).`}
            </div>
          )}

          <Card>
            <CardHeader>
              <CardTitle className="flex items-center gap-2 text-base">
                <Cpu className="h-4 w-4 text-blue-600" aria-hidden="true" />
                Available Models & Live Quota Status
              </CardTitle>
              <CardDescription>
                Shows each configured LLM provider, its model, rate limits, and whether it is healthy,
                on cooldown, or exhausted.
              </CardDescription>
            </CardHeader>
            <CardContent className="space-y-3">
              {data.providers.map((provider: LlmProviderStatus) => (
                <div
                  key={provider.id}
                  className="flex flex-col gap-3 rounded-xl border border-slate-200 bg-slate-50/60 p-4 lg:flex-row lg:items-center lg:justify-between"
                >
                  <div className="min-w-0 space-y-1.5">
                    <div className="flex flex-wrap items-center gap-2.5">
                      <span className="text-sm font-semibold uppercase tracking-wide text-slate-900">
                        {provider.id}
                      </span>
                      <code className="rounded bg-white px-2 py-0.5 text-xs font-medium text-slate-700 border border-slate-200">
                        {provider.model || '—'}
                      </code>
                      <StatusBadge
                        status={provider.status}
                        cooldownSeconds={provider.cooldownRemainingSeconds}
                      />
                    </div>

                    <div className="flex flex-wrap gap-x-4 gap-y-1 text-xs text-slate-500">
                      <span>Host: {provider.endpointHost || '—'}</span>
                      <span>RPM: {provider.rpm}</span>
                      <span>TPM: {provider.tpm.toLocaleString()}</span>
                      <span>Concurrency: {provider.maxConcurrency}</span>
                      <span>
                        Calls: <strong className="text-emerald-700">{provider.successCount} ok</strong> /{' '}
                        <strong className="text-red-600">{provider.errorCount} err</strong>
                      </span>
                      {provider.lastLatencyMs !== null && (
                        <span>Last latency: {provider.lastLatencyMs}ms</span>
                      )}
                    </div>

                    {provider.lastError && (
                      <p className="text-xs text-red-600 break-all">
                        Last error: {provider.lastError}
                      </p>
                    )}
                  </div>

                  <div className="flex shrink-0 items-center gap-2">
                    {provider.configured && (
                      <>
                        <Button
                          variant="outline"
                          size="sm"
                          disabled={testingId === provider.id}
                          onClick={() => testMutation.mutate(provider.id)}
                        >
                          <Play className="h-3.5 w-3.5" aria-hidden="true" />
                          {testingId === provider.id ? 'Testing...' : 'Test'}
                        </Button>
                        {(provider.status === 'exhausted' ||
                          provider.status === 'cooldown' ||
                          provider.status === 'disabled') && (
                          <Button
                            variant="ghost"
                            size="sm"
                            disabled={resetMutation.isPending}
                            onClick={() => resetMutation.mutate(provider.id)}
                          >
                            Reset
                          </Button>
                        )}
                      </>
                    )}
                  </div>
                </div>
              ))}
            </CardContent>
          </Card>

          <div className="grid gap-5 lg:grid-cols-2">
            <Card>
              <CardHeader>
                <CardTitle className="flex items-center gap-2 text-base">
                  <Sliders className="h-4 w-4 text-blue-600" aria-hidden="true" />
                  Worker & Batch Settings
                </CardTitle>
                <CardDescription>
                  Active environment configuration used by the API and BullMQ workers.
                </CardDescription>
              </CardHeader>
              <CardContent>
                <dl className="grid grid-cols-2 gap-3 text-xs">
                  <div className="rounded-lg border border-slate-100 bg-slate-50 p-3">
                    <dt className="text-slate-500">Worker LLM Concurrency</dt>
                    <dd className="mt-1 font-semibold text-slate-900">
                      {data.workerSettings.workerConcurrencyLlm}
                    </dd>
                  </div>
                  <div className="rounded-lg border border-slate-100 bg-slate-50 p-3">
                    <dt className="text-slate-500">LLM Batch Size</dt>
                    <dd className="mt-1 font-semibold text-slate-900">
                      {data.workerSettings.batchSizeLlm} leads
                    </dd>
                  </div>
                  <div className="rounded-lg border border-slate-100 bg-slate-50 p-3">
                    <dt className="text-slate-500">LLM Page Size</dt>
                    <dd className="mt-1 font-semibold text-slate-900">
                      {data.workerSettings.llmPageSize}
                    </dd>
                  </div>
                  <div className="rounded-lg border border-slate-100 bg-slate-50 p-3">
                    <dt className="text-slate-500">Request Timeout</dt>
                    <dd className="mt-1 font-semibold text-slate-900">
                      {(data.workerSettings.llmTimeoutMs / 1000).toFixed(0)}s
                    </dd>
                  </div>
                  <div className="rounded-lg border border-slate-100 bg-slate-50 p-3">
                    <dt className="text-slate-500">Import Batch Size</dt>
                    <dd className="mt-1 font-semibold text-slate-900">
                      {data.workerSettings.batchSizeImport}
                    </dd>
                  </div>
                  <div className="rounded-lg border border-slate-100 bg-slate-50 p-3">
                    <dt className="text-slate-500">Post-Process Batch Size</dt>
                    <dd className="mt-1 font-semibold text-slate-900">
                      {data.workerSettings.batchSizePostProcess}
                    </dd>
                  </div>
                </dl>
              </CardContent>
            </Card>

            <Card>
              <CardHeader>
                <CardTitle className="flex items-center gap-2 text-base">
                  <Shield className="h-4 w-4 text-blue-600" aria-hidden="true" />
                  Workspace & Account
                </CardTitle>
                <CardDescription>Current authenticated workspace session.</CardDescription>
              </CardHeader>
              <CardContent className="space-y-4 text-xs">
                {user ? (
                  <>
                    <div className="space-y-2 rounded-lg border border-slate-100 bg-slate-50 p-3">
                      <div className="flex justify-between gap-2">
                        <span className="text-slate-500">Email</span>
                        <span className="font-medium text-slate-900">{user.email}</span>
                      </div>
                      <div className="flex justify-between gap-2">
                        <span className="text-slate-500">Role</span>
                        <span className="font-medium uppercase text-slate-900">{user.role}</span>
                      </div>
                      <div className="flex justify-between gap-2">
                        <span className="text-slate-500">Organization ID</span>
                        <code className="font-mono text-slate-700">{user.organizationId}</code>
                      </div>
                    </div>
                    <Button variant="outline" size="sm" onClick={onSignOut}>
                      Sign out
                    </Button>
                  </>
                ) : (
                  <p className="text-slate-500">Not signed in.</p>
                )}
              </CardContent>
            </Card>
          </div>
        </>
      )}
    </div>
  );
}
