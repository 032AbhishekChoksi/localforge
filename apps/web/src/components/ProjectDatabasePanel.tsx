"use client";

import { useCallback, useEffect, useState } from "react";
import { Database, RefreshCw, Table2 } from "lucide-react";
import type { PublicDatabaseInfo } from "@localforge/shared";
import { apiFetch } from "@/lib/csrf-client";

interface TableSummary {
  name: string;
  rowCount: number;
}

interface TableRowsData {
  table: string;
  columns: string[];
  rows: Array<Record<string, unknown>>;
  totalRows: number;
}

export function ProjectDatabasePanel({ projectId }: { projectId: string }) {
  const [dbs, setDbs] = useState<PublicDatabaseInfo[]>([]);
  const [tables, setTables] = useState<TableSummary[]>([]);
  const [selectedTable, setSelectedTable] = useState<string | null>(null);
  const [tableData, setTableData] = useState<TableRowsData | null>(null);
  const [provisioning, setProvisioning] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const refresh = useCallback(async () => {
    setError(null);
    const dbRes = await fetch(`/api/projects/${projectId}/database`, { cache: "no-store" });
    if (dbRes.ok) {
      const data = (await dbRes.json()) as { databases?: PublicDatabaseInfo[] };
      setDbs(data.databases ?? []);
    }
    const tblRes = await fetch(`/api/projects/${projectId}/database/tables`, { cache: "no-store" });
    if (tblRes.ok) {
      const data = (await tblRes.json()) as { tables?: TableSummary[] };
      setTables(data.tables ?? []);
    }
  }, [projectId]);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  async function handleProvision() {
    setError(null);
    setProvisioning(true);
    try {
      const res = await apiFetch(`/api/projects/${projectId}/database`, { method: "POST" });
      const data = (await res.json()) as { databases?: PublicDatabaseInfo[]; error?: string };
      if (!res.ok) {
        setError(data.error ?? "Failed to provision databases");
        return;
      }
      setDbs(data.databases ?? []);
      await refresh();
    } finally {
      setProvisioning(false);
    }
  }

  async function handleSelectTable(name: string) {
    setSelectedTable(name);
    setError(null);
    const res = await fetch(
      `/api/projects/${projectId}/database/tables/${encodeURIComponent(name)}?limit=50&offset=0`,
      { cache: "no-store" },
    );
    const data = (await res.json()) as TableRowsData & { error?: string };
    if (!res.ok) {
      setError(data.error ?? "Failed to read table rows");
      setTableData(null);
      return;
    }
    setTableData(data);
  }

  return (
    <div className="flex h-full flex-col overflow-auto p-5">
      <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="flex items-center gap-2 text-sm font-semibold text-[var(--text-primary)]">
            <Database className="h-4 w-4 text-sky-400" />
            Project databases
          </h2>
          <p className="mt-1 text-xs text-[var(--text-muted)]">
            Isolated preview and production PostgreSQL databases, each with its own limited user.
          </p>
        </div>
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => void refresh()}
            className="rounded border border-[var(--surface-border)] p-1.5 text-[var(--text-muted)] hover:text-[var(--text-primary)]"
            title="Refresh"
          >
            <RefreshCw className="h-3.5 w-3.5" />
          </button>
          <button
            type="button"
            disabled={provisioning}
            onClick={() => void handleProvision()}
            className="rounded-md bg-sky-500 px-3 py-1.5 text-xs font-medium text-slate-950 hover:bg-sky-400 disabled:opacity-50"
          >
            {provisioning
              ? "Provisioning..."
              : dbs.length > 0
                ? "Rotate credentials"
                : "Provision preview & prod DBs"}
          </button>
        </div>
      </div>

      {error ? (
        <p className="mb-4 rounded-md border border-rose-500/35 bg-rose-500/10 px-3 py-2 text-xs text-rose-200">
          {error}
        </p>
      ) : null}

      {dbs.length > 0 ? (
        <div className="mb-5 grid gap-3 sm:grid-cols-2">
          {dbs.map((info) => (
            <div
              key={info.environment}
              className="rounded-lg border border-[var(--surface-border)] bg-[var(--surface-card)] p-3 text-xs"
            >
              <p className="font-mono text-[10px] uppercase tracking-wider text-sky-400">
                {info.environment}
              </p>
              <p className="mt-1 font-mono text-[var(--text-primary)]">{info.dbName}</p>
              <p className="mt-0.5 font-mono text-[11px] text-[var(--text-muted)]">
                user: {info.dbUser} · password hidden (encrypted)
              </p>
            </div>
          ))}
        </div>
      ) : (
        <div className="mb-5 rounded-lg border border-dashed border-[var(--surface-border)] p-8 text-center text-xs text-[var(--text-muted)]">
          No database provisioned yet. Click above to create separate preview and production databases on <code>postgres-apps</code>.
        </div>
      )}

      {dbs.length > 0 ? (
        <div className="grid min-h-0 flex-1 grid-cols-1 gap-4 md:grid-cols-[200px_1fr]">
          <div className="rounded-lg border border-[var(--surface-border)] bg-[var(--surface-card)] p-2">
            <p className="mb-2 px-2 text-[10px] font-medium uppercase tracking-wider text-[var(--text-muted)]">
              Preview tables
            </p>
            {tables.length === 0 ? (
              <p className="px-2 py-2 text-xs text-[var(--text-muted)]">No tables yet.</p>
            ) : (
              <ul className="space-y-1">
                {tables.map((t) => (
                  <li key={t.name}>
                    <button
                      type="button"
                      onClick={() => void handleSelectTable(t.name)}
                      className={`flex w-full items-center justify-between rounded px-2 py-1.5 text-left font-mono text-xs ${
                        selectedTable === t.name
                          ? "bg-sky-500/20 text-sky-300"
                          : "text-[var(--text-muted)] hover:bg-slate-800 hover:text-[var(--text-primary)]"
                      }`}
                    >
                      <span className="flex items-center gap-1.5 truncate">
                        <Table2 className="h-3 w-3 shrink-0" />
                        {t.name}
                      </span>
                      <span className="text-[10px]">{t.rowCount}</span>
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </div>

          <div className="overflow-auto rounded-lg border border-[var(--surface-border)] bg-[var(--surface-card)] p-3">
            {!tableData ? (
              <p className="text-xs text-[var(--text-muted)]">
                Select a table from the preview database to inspect rows.
              </p>
            ) : (
              <div>
                <p className="mb-2 font-mono text-xs text-[var(--text-primary)]">
                  {tableData.table} ({tableData.totalRows} row{tableData.totalRows === 1 ? "" : "s"})
                </p>
                <div className="overflow-auto">
                  <table className="w-full border-collapse text-left font-mono text-[11px]">
                    <thead>
                      <tr className="border-b border-[var(--surface-border)] text-[var(--text-muted)]">
                        {tableData.columns.map((c) => (
                          <th key={c} className="px-2 py-1.5 font-medium">{c}</th>
                        ))}
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[var(--surface-border)]/60">
                      {tableData.rows.map((row, idx) => (
                        <tr key={idx}>
                          {tableData.columns.map((c) => (
                            <td key={c} className="max-w-[240px] truncate px-2 py-1.5 text-slate-200">
                              {row[c] === null || row[c] === undefined ? "NULL" : String(row[c])}
                            </td>
                          ))}
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            )}
          </div>
        </div>
      ) : null}
    </div>
  );
}
