import { useState } from "react";
import { Trash2 } from "lucide-react";
import { desktopApi } from "@/lib/desktopApi";

export function LocalHistoryControls({ onChanged }: { onChanged: () => void }) {
  const [days, setDays] = useState(90); const [notice, setNotice] = useState<string | null>(null);
  if (!desktopApi.isAvailable()) return null;
  const prune = async () => { const result = await desktopApi.pruneConversionHistory(days); setNotice(result.ok ? `${result.deleted} historical record(s) removed. Output documents were not deleted.` : "Could not update history retention."); onChanged(); };
  const clear = async () => { if (!window.confirm("Clear all local conversion history? Converted files will not be deleted.")) return; const result = await desktopApi.clearConversionHistory(); setNotice(result.ok ? `${result.deleted} history record(s) cleared. Output documents were not deleted.` : "Could not clear history."); onChanged(); };
  return <section className="rounded-xl border border-slate-200 bg-white p-5"><h2 className="font-bold text-slate-900">Local history retention</h2><p className="mt-1 text-sm text-slate-500">History contains metadata only. Source and converted files are never deleted by these controls.</p><div className="mt-3 flex flex-wrap items-center gap-2"><label className="text-sm">Remove records older than <input type="number" min={1} max={3650} value={days} onChange={(event) => setDays(Number(event.target.value))} className="mx-2 w-20 rounded border border-slate-300 px-2 py-1"/>days</label><button type="button" className="app-btn-secondary" onClick={() => void prune()}><Trash2 className="h-4 w-4"/>Apply retention</button><button type="button" className="app-btn-secondary text-rose-700" onClick={() => void clear()}><Trash2 className="h-4 w-4"/>Clear history</button></div>{notice && <p className="mt-3 text-xs text-slate-600">{notice}</p>}</section>;
}
