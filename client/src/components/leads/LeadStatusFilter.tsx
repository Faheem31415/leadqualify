export function LeadStatusFilter({
  value,
  onChange,
}: {
  value: string;
  onChange: (val: string) => void;
}) {
  return (
    <select
      aria-label="Filter leads by status"
      value={value}
      onChange={(e) => onChange(e.target.value)}
      className="h-10 rounded-lg border border-slate-300 bg-white px-3 text-sm text-slate-700 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-600"
    >
      <option value="QUALIFIED">Qualified Only</option>
      <option value="ALL">All Leads</option>
      <option value="DROPPED">Dropped Only</option>
      <option value="COMPANY_FIT_PASSED">Company Fit Passed</option>
      <option value="COMPANY_FIT_REJECTED">Company Fit Rejected</option>
      <option value="TITLE_FIT_PASSED">Title Fit Passed</option>
      <option value="TITLE_FIT_REJECTED">Title Fit Rejected</option>
    </select>
  );
}
