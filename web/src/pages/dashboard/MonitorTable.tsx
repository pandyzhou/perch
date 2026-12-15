import type { ProbeSample } from '../../api/types';
import { tableOf } from '../../lib/monitor';

/** The latest 20 samples as a table, newest first (the accessible twin of the charts). */
export function MonitorTable({ samples }: { samples: readonly ProbeSample[] }) {
  const { head, rows } = tableOf(samples);
  return (
    <table data-part="mon-table" className="w-full border-collapse border-3 border-ink text-[12px] tabular-nums [&_tbody_tr:nth-child(even)_td]:bg-paper">
      <thead>
        <tr>{head.map((t) => <th key={t} className="px-2 py-1.5 text-left bg-ink text-card">{t}</th>)}</tr>
      </thead>
      <tbody>
        {rows.map((cells, i) => (
          <tr key={i}>{cells.map((c, j) => <td key={j} className="px-2 py-[5px] border-t-2 border-ink">{c}</td>)}</tr>
        ))}
      </tbody>
    </table>
  );
}
