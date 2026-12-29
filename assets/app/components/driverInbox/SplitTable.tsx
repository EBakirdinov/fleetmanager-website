import { useRef, useState, type ReactNode } from "react";

/**
 * A table with the chosen row opened beside it, for reading and answering
 * driver reports and pay questions on a desktop. Below `lg` the open row sits
 * under the table. The first row is open until one is chosen.
 */
export default function SplitTable<T extends { id: number }>({ rows, columns, isNew, detail, emptyText }: {
  rows: T[];
  columns: { label: string; cell: (row: T) => ReactNode }[];
  /** Rows still waiting for the office stand out. */
  isNew: (row: T) => boolean;
  detail: (row: T) => ReactNode;
  emptyText: string;
}) {
  const [selected, setSelected] = useState<number | null>(null);
  const pane = useRef<HTMLDivElement>(null);
  const current = rows.find(r => r.id === selected) ?? rows[0];

  if (!current) {
    return <p className="bg-card border border-border rounded-md px-3 py-10 text-center text-xs font-mono text-muted-foreground">{emptyText}</p>;
  }

  return (
    <div className="flex flex-col lg:flex-row gap-4 lg:h-[calc(100vh-14rem)] lg:min-h-[420px]">
      <div className="lg:flex-[3] min-w-0 bg-card border border-border rounded-md overflow-auto">
        <table className="w-full min-w-[620px] text-xs font-mono">
          <thead className="sticky top-0 bg-card">
            <tr className="border-b border-border bg-muted/40">
              {columns.map(c => (
                <th key={c.label} className="text-left px-3 py-2.5 text-xs font-mono text-muted-foreground tracking-wider whitespace-nowrap">{c.label}</th>
              ))}
            </tr>
          </thead>
          <tbody>
            {rows.map(r => (
              <tr
                key={r.id}
                tabIndex={0}
                aria-selected={r === current}
                onClick={() => { setSelected(r.id); pane.current?.scrollIntoView({ block: "nearest" }); }}
                onKeyDown={e => { if (e.key === "Enter") setSelected(r.id); }}
                className={`border-b border-border/50 cursor-pointer transition-colors ${r === current ? "bg-primary/10" : "hover:bg-muted/40"} ${isNew(r) ? "font-semibold" : "text-muted-foreground"}`}
              >
                {columns.map(c => <td key={c.label} className="px-3 py-2.5 align-top">{c.cell(r)}</td>)}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <div ref={pane} className="lg:flex-[2] min-w-0 bg-card border border-border rounded-md overflow-y-auto">
        {detail(current)}
      </div>
    </div>
  );
}

/** The row of filter buttons above the table. */
export function FilterChips({ options, value, onChange }: {
  options: { key: string; label: string }[];
  value: string;
  onChange: (key: string) => void;
}) {
  return (
    <div className="flex flex-wrap gap-1">
      {options.map(f => (
        <button
          key={f.key}
          type="button"
          onClick={() => onChange(f.key)}
          className={`px-2.5 py-1 rounded text-xs font-mono border transition-colors ${
            value === f.key ? "border-primary text-primary bg-primary/10" : "border-border text-muted-foreground hover:text-foreground"
          }`}
        >
          {f.label}
        </button>
      ))}
    </div>
  );
}

export function DriverSearch({ value, onChange }: { value: string; onChange: (value: string) => void }) {
  return (
    <input
      value={value}
      onChange={e => onChange(e.target.value)}
      aria-label="Search by driver"
      placeholder="Search by driver"
      className="w-56 rounded border border-border bg-input-background px-2 py-1.5 text-xs font-mono focus:outline-none focus:border-primary"
    />
  );
}
