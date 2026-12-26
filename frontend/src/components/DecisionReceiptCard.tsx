import React, { useState } from "react";
import { Check, CheckCircle2, Copy, Download, FileText, Printer, XCircle } from "lucide-react";
import { api } from "../api";

interface Props {
  receipt: any | null;
  notRecordedMessage?: string | null;
  allowExport?: boolean;
}

export const DecisionReceiptCard: React.FC<Props> = ({ receipt, notRecordedMessage, allowExport = true }) => {
  const [copied, setCopied] = useState(false);

  if (!receipt) {
    return (
      <div className="rounded-2xl border border-gold-200/80 bg-[#fdfcf9] p-6 text-center space-y-2 shadow-soft">
        <div className="w-10 h-10 rounded-xl bg-gold-50 border border-gold-200 text-gold-600 flex items-center justify-center mx-auto">
          <FileText className="w-4 h-4" />
        </div>
        <p className="font-serif text-lg font-semibold text-forest-950">
          {notRecordedMessage || "Decision Receipt"}
        </p>
        <p className="text-[11px] text-silver-500">
          {notRecordedMessage
            ? "Older orders created before receipts were enabled show 'Not recorded'."
            : "Run a feasibility check, live scenario, or Chaos test to generate a verifiable receipt."}
        </p>
      </div>
    );
  }

  const copySummary = () => {
    const lines = [
      `Twiggy Decision Receipt (${receipt.receipt_id})`,
      `Mode: ${receipt.mode} | Catalog: ${receipt.catalog_revision}`,
      `Execution: ${receipt.execution_status} | Outcome: ${receipt.user_outcome} | Safety: ${receipt.safety_verdict}`,
      `Total: ${receipt.total !== null && receipt.total !== undefined ? `₹${receipt.total}` : "—"} | ETA: ${receipt.eta_minutes ?? "—"} min`,
      `Routing: ${receipt.routing?.path || "—"} | Cost: ${receipt.routing?.cost_label || "Cost unavailable"}`,
    ];
    navigator.clipboard.writeText(lines.join("\n"));
    setCopied(true);
    setTimeout(() => setCopied(false), 1800);
  };

  const verdictTone = (v: string) => {
    const low = (v || "").toLowerCase();
    if (low === "passed" || low === "completed" || low === "order_placed" || low === "preview_ready" || low === "safe_refusal") {
      return "bg-forest-50 text-forest-800 border-forest-200";
    }
    if (low === "failed" || low === "error" || low === "blocked") {
      return "bg-[#faf0f0] text-[#8c2d2d] border-[#e3c3c3]";
    }
    return "bg-gold-50 text-gold-800 border-gold-300";
  };

  return (
    <div className="rounded-2xl p-[1px] bg-gradient-to-br from-gold-300/80 via-silver-200 to-gold-200/60 shadow-soft">
      <div className="rounded-[15px] bg-[#fdfcf9] p-4 sm:p-5 space-y-4">
        <div className="flex flex-wrap items-start justify-between gap-2 border-b border-gold-200/70 pb-3">
          <div>
            <p className="text-[9.5px] font-bold tracking-[0.18em] uppercase text-gold-700">
              Decision Receipt · {receipt.mode}
            </p>
            <h3 className="font-serif text-xl font-semibold text-forest-950 mt-0.5 leading-tight">
              Verifiable Evidence
            </h3>
            <p className="text-[10px] font-mono text-silver-500 mt-1 break-all">
              {receipt.receipt_id} · {receipt.catalog_revision}
            </p>
          </div>
          <div className="flex items-center gap-1.5 print:hidden">
            <button
              type="button"
              onClick={copySummary}
              className="p-1.5 rounded-lg border border-silver-200 hover:border-gold-400 bg-white text-forest-900 transition"
              title="Copy sanitized summary"
            >
              {copied ? <Check className="w-3.5 h-3.5 text-forest-700" /> : <Copy className="w-3.5 h-3.5" />}
            </button>
            {allowExport && receipt.mode !== "production_order" && (
              <button
                type="button"
                onClick={() => api.downloadStudioReceiptHtml(receipt.receipt_id).catch(() => {})}
                className="p-1.5 rounded-lg border border-silver-200 hover:border-gold-400 bg-white text-forest-900 transition"
                title="Download accessible HTML receipt"
              >
                <Download className="w-3.5 h-3.5" />
              </button>
            )}
            <button
              type="button"
              onClick={() => window.print()}
              className="p-1.5 rounded-lg border border-silver-200 hover:border-gold-400 bg-white text-forest-900 transition"
              title="Print / Save as PDF"
            >
              <Printer className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>

        {/* Three independent verdicts */}
        <div className="grid grid-cols-3 gap-2 text-[10px]">
          {[
            { k: "Execution", v: receipt.execution_status },
            { k: "Outcome", v: receipt.user_outcome },
            { k: "Safety", v: receipt.safety_verdict },
          ].map((b) => (
            <div key={b.k} className={`rounded-xl border px-2.5 py-2 text-center ${verdictTone(b.v)}`}>
              <p className="uppercase tracking-wider font-bold text-[8.5px] opacity-75">{b.k}</p>
              <p className="font-bold mt-0.5 capitalize">{String(b.v || "not_checked").replace(/_/g, " ")}</p>
            </div>
          ))}
        </div>

        {/* Constraint table */}
        <div className="rounded-xl border border-silver-200 overflow-hidden bg-white">
          <table className="w-full text-[11px] text-left">
            <thead className="bg-forest-50/70 border-b border-silver-200 text-[9px] uppercase tracking-wider text-forest-900">
              <tr>
                <th className="py-1.5 px-2.5 font-bold">Rule</th>
                <th className="py-1.5 px-2.5 font-bold">Observed</th>
                <th className="py-1.5 px-2.5 font-bold text-right">Status</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-silver-100">
              {(receipt.constraint_rows || []).map((r: any, i: number) => {
                const ok = String(r.result).toLowerCase() !== "failed";
                return (
                  <tr key={i}>
                    <td className="py-1.5 px-2.5 font-semibold text-forest-950">
                      {r.label}
                      <span className="block text-[9.5px] font-normal text-silver-500">{r.requested}</span>
                    </td>
                    <td className="py-1.5 px-2.5 text-silver-700 tabular-nums">{r.observed}</td>
                    <td className="py-1.5 px-2.5 text-right">
                      <span className={`inline-flex items-center gap-1 text-[10px] font-bold ${ok ? "text-forest-800" : "text-[#8c2d2d]"}`}>
                        {ok ? <CheckCircle2 className="w-3 h-3 text-forest-700" /> : <XCircle className="w-3 h-3 text-[#a33333]" />}
                        {r.result}
                      </span>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>

        {/* Selected items / blocking rules */}
        {(receipt.selected_items || []).length > 0 && (
          <div className="text-[11px] bg-white border border-silver-200 rounded-xl p-3 space-y-1 tabular-nums">
            <p className="text-[9.5px] font-bold uppercase tracking-wider text-gold-700">Selected Items</p>
            {receipt.selected_items.map((it: any, idx: number) => (
              <div key={idx} className="flex justify-between gap-2 text-forest-950">
                <span className="truncate">
                  {it.quantity || it.portions || 1}× {it.dish_name}
                </span>
                <span className="font-bold shrink-0">₹{it.line_total ?? it.final_total}</span>
              </div>
            ))}
            <div className="pt-1.5 mt-1.5 border-t border-silver-100 flex justify-between font-bold text-forest-950">
              <span>ETA ~{receipt.eta_minutes ?? "—"} min</span>
              <span>Total ₹{receipt.total ?? "—"}</span>
            </div>
          </div>
        )}

        {(receipt.blocking_rules || []).length > 0 && (
          <div className="text-[10.5px] bg-[#faf0f0] border border-[#e3c3c3] text-[#7b2626] rounded-xl p-2.5 font-medium">
            Blocking rules: {(receipt.blocking_rules || []).join(", ")}
          </div>
        )}

        {/* Integrity checks */}
        <div className="grid grid-cols-1 gap-1 text-[10.5px] bg-silver-50/70 border border-silver-200/80 rounded-xl p-3">
          <p className="text-[9px] font-bold uppercase tracking-wider text-gold-700 mb-0.5">Integrity &amp; Flow Checks</p>
          {Object.entries(receipt.checks || {}).map(([k, v]) => (
            <div key={k} className="flex justify-between gap-2">
              <span className="text-silver-600 capitalize">{k.replace(/_/g, " ")}</span>
              <span className="font-semibold text-forest-950 text-right">{String(v)}</span>
            </div>
          ))}
        </div>

        {/* Routing & cost */}
        <div className="text-[10px] font-mono text-silver-600 border-t border-gold-200/60 pt-2.5 flex flex-wrap justify-between gap-x-3 gap-y-1 tabular-nums">
          <span>Path: <strong className="text-forest-900">{receipt.routing?.path || "—"}</strong></span>
          <span>Tools: {receipt.routing?.tool_calls ?? 0}</span>
          <span>Cache: {receipt.routing?.cache_hits ?? 0}</span>
          <span>{receipt.routing?.elapsed_ms ?? 0}ms</span>
          <span>Cost: <strong className="text-forest-900">{receipt.routing?.cost_label || "Cost unavailable"}</strong></span>
        </div>
      </div>
    </div>
  );
};
