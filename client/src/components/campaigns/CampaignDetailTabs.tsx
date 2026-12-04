import { useEffect } from 'react';
import { Link, useLocation } from 'react-router-dom';

export function CampaignDetailTabs({ campaignId }: { campaignId: string }) {
  const location = useLocation();
  useEffect(() => {
    const sectionId = location.hash.slice(1);
    if (sectionId) {
      document.getElementById(sectionId)?.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }
  }, [location.hash, location.pathname]);

  const activeTab = location.pathname.endsWith('/results')
    ? 'leads'
    : location.hash.slice(1) === 'prompts' || location.hash.slice(1) === 'files'
      ? location.hash.slice(1)
      : 'overview';

  const tabs = [
    { id: 'overview', label: 'Overview', to: `/campaigns/${campaignId}#overview` },
    { id: 'prompts', label: 'Prompts', to: `/campaigns/${campaignId}#prompts` },
    { id: 'files', label: 'Files', to: `/campaigns/${campaignId}#files` },
    { id: 'leads', label: 'Leads', to: `/campaigns/${campaignId}/results` },
  ];

  return (
    <nav aria-label="Campaign sections" className="border-b border-slate-200">
      <div className="-mb-px flex gap-6 overflow-x-auto">
        {tabs.map((tab) => (
          <Link
            key={tab.id}
            to={tab.to}
            aria-current={activeTab === tab.id ? 'page' : undefined}
            className={`shrink-0 border-b-2 px-1 py-3 text-sm font-medium transition-colors ${
              activeTab === tab.id
                ? 'border-blue-600 text-blue-700'
                : 'border-transparent text-slate-500 hover:border-slate-300 hover:text-slate-800'
            }`}
          >
            {tab.label}
          </Link>
        ))}
      </div>
    </nav>
  );
}
