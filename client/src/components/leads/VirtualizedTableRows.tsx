import { flexRender, type Row } from '@tanstack/react-table';
import type { Virtualizer } from '@tanstack/react-virtual';
import type { Lead } from '@/types';

export function VirtualizedTableRows({
  rows,
  virtualizer,
  onSelectLead,
}: {
  rows: Row<Lead>[];
  virtualizer: Virtualizer<HTMLDivElement, Element>;
  onSelectLead: (lead: Lead) => void;
}) {
  const virtualItems = virtualizer.getVirtualItems();

  return (
    <tbody
      style={{
        height: `${virtualizer.getTotalSize()}px`,
        position: 'relative',
        display: 'block',
      }}
    >
      {virtualItems.map((virtualRow) => {
        const row = rows[virtualRow.index];
        if (!row) return null;
        return (
          <tr
            key={row.id}
            tabIndex={0}
            onClick={() => onSelectLead(row.original)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' || e.key === ' ') {
                e.preventDefault();
                onSelectLead(row.original);
              }
            }}
            style={{
              position: 'absolute',
              top: 0,
              left: 0,
              width: '100%',
              height: `${virtualRow.size}px`,
              transform: `translateY(${virtualRow.start}px)`,
              display: 'table',
              tableLayout: 'fixed',
            }}
            className="cursor-pointer border-b border-slate-100 bg-white transition-colors hover:bg-blue-50/40 focus-visible:bg-blue-50 focus-visible:outline-none"
          >
            {row.getVisibleCells().map((cell) => (
              <td
                key={cell.id}
                className="truncate px-3 py-3 text-xs text-slate-700"
                style={{ width: cell.column.getSize() }}
              >
                {flexRender(cell.column.columnDef.cell, cell.getContext())}
              </td>
            ))}
          </tr>
        );
      })}
    </tbody>
  );
}
