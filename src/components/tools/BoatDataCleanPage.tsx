import { ChangeEvent, useMemo, useState } from "react";
import * as XLSX from "xlsx";
import { Download, FileUp, Redo2, Save, Sparkles, Undo2 } from "lucide-react";
import { DataCleanStep, DatasetRow, datasetHeaders, runDataCleanSteps } from "../../lib/toolkitDataClean";

const WandSparkles = Sparkles;

const RECIPES_KEY = "boat.dataclean.recipes.v1";
type Recipe = { name: string; steps: DataCleanStep[] };
const operationLabels: Record<DataCleanStep["operation"], string> = { trim: "Trim spaces", uppercase: "UPPERCASE", lowercase: "lowercase", remove_blank_rows: "Remove blank rows", remove_duplicates: "Remove duplicates", replace: "Find and replace" };

function readRecipes(): Recipe[] { try { const recipes = JSON.parse(localStorage.getItem(RECIPES_KEY) || "[]"); return Array.isArray(recipes) ? recipes : []; } catch { return []; } }

export function BoatDataCleanPage() {
  const [sourceRows, setSourceRows] = useState<DatasetRow[]>([]);
  const [steps, setSteps] = useState<DataCleanStep[]>([]);
  const [redoSteps, setRedoSteps] = useState<DataCleanStep[]>([]);
  const [selectedColumn, setSelectedColumn] = useState("");
  const [find, setFind] = useState("");
  const [replace, setReplace] = useState("");
  const [message, setMessage] = useState("Choose a CSV or Excel file to begin. Your original data stays unchanged.");
  const [recipes, setRecipes] = useState(readRecipes);
  const headers = useMemo(() => datasetHeaders(sourceRows), [sourceRows]);
  const rows = useMemo(() => runDataCleanSteps(sourceRows, steps), [sourceRows, steps]);

  const importFile = async (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0]; if (!file) return;
    try {
      const workbook = XLSX.read(await file.arrayBuffer(), { type: "array", raw: false });
      const sheet = workbook.Sheets[workbook.SheetNames[0]];
      if (!sheet) throw new Error("The workbook has no readable worksheets.");
      const imported = XLSX.utils.sheet_to_json<Record<string, unknown>>(sheet, { defval: "" }).map((row) => Object.fromEntries(Object.entries(row).map(([key, value]) => [key, String(value ?? "")]))) as DatasetRow[];
      if (!imported.length) throw new Error("No data rows were found. Ensure the first row contains column headers.");
      setSourceRows(imported); setSteps([]); setRedoSteps([]); setMessage(`${file.name}: ${imported.length.toLocaleString()} source rows imported. Select a transformation to preview it.`);
    } catch (error) { setMessage(error instanceof Error ? error.message : "The file could not be imported."); }
    event.target.value = "";
  };
  const apply = (step: DataCleanStep) => { if (!sourceRows.length) return; setSteps((current) => [...current, step]); setRedoSteps([]); setMessage(`${operationLabels[step.operation]} added. Review the preview before export.`); };
  const undo = () => setSteps((current) => { const last = current[current.length - 1]; if (!last) return current; setRedoSteps((redo) => [...redo, last]); return current.slice(0, -1); });
  const redo = () => setRedoSteps((current) => { const last = current[current.length - 1]; if (!last) return current; setSteps((history) => [...history, last]); return current.slice(0, -1); });
  const saveRecipe = () => { const name = window.prompt("Name this transformation recipe"); if (!name?.trim() || !steps.length) return; const next = [...recipes.filter((recipe) => recipe.name !== name.trim()), { name: name.trim(), steps }]; setRecipes(next); localStorage.setItem(RECIPES_KEY, JSON.stringify(next)); setMessage(`Saved “${name.trim()}”.`); };
  const download = () => { const workbook = XLSX.utils.book_new(); XLSX.utils.book_append_sheet(workbook, XLSX.utils.json_to_sheet(rows), "Cleaned data"); XLSX.writeFile(workbook, "boat-cleaned-data.xlsx"); };

  return <div className="mx-auto max-w-7xl space-y-5 p-4 sm:p-6"><header><p className="text-sm font-medium text-indigo-700">BOAT Business Toolkit</p><h1 className="text-3xl font-bold text-slate-900">BOAT DataClean</h1><p className="mt-1 text-sm text-slate-600">Prepare spreadsheet and extracted data without overwriting the original file.</p></header>
    <section className="rounded-xl border border-slate-200 bg-white p-4"><div className="flex flex-wrap items-center justify-between gap-3"><label className="app-btn-primary cursor-pointer"><FileUp className="h-4 w-4" />Import CSV or Excel<input className="hidden" type="file" accept=".csv,.xlsx,.xls" onChange={(event) => void importFile(event)} /></label><div className="flex gap-2"><button type="button" className="app-btn-secondary" disabled={!steps.length} onClick={undo}><Undo2 className="h-4 w-4" />Undo</button><button type="button" className="app-btn-secondary" disabled={!redoSteps.length} onClick={redo}><Redo2 className="h-4 w-4" />Redo</button><button type="button" className="app-btn-secondary" disabled={!steps.length} onClick={saveRecipe}><Save className="h-4 w-4" />Save recipe</button><button type="button" className="app-btn-primary" disabled={!rows.length} onClick={download}><Download className="h-4 w-4" />Export Excel</button></div></div><p className="mt-3 text-sm text-slate-600">{message}</p></section>
    {!!sourceRows.length && <><section className="grid gap-4 lg:grid-cols-[18rem_1fr]"><aside className="rounded-xl border border-slate-200 bg-white p-4"><h2 className="font-bold text-slate-900">Transformations</h2><label className="mt-3 block text-xs font-medium text-slate-600">Column (optional)<select value={selectedColumn} onChange={(event) => setSelectedColumn(event.target.value)} className="mt-1 w-full rounded border border-slate-300 p-2 text-sm"><option value="">All columns</option>{headers.map((header) => <option key={header} value={header}>{header}</option>)}</select></label><div className="mt-3 grid gap-2">{(["trim", "uppercase", "lowercase", "remove_blank_rows", "remove_duplicates"] as const).map((operation) => <button key={operation} type="button" className="app-btn-secondary justify-start" onClick={() => apply({ operation, column: selectedColumn || undefined })}><WandSparkles className="h-4 w-4" />{operationLabels[operation]}</button>)}</div><div className="mt-4 border-t pt-4"><p className="text-xs font-medium text-slate-600">Find and replace</p><input value={find} onChange={(event) => setFind(event.target.value)} className="mt-2 w-full rounded border border-slate-300 p-2 text-sm" placeholder="Find" /><input value={replace} onChange={(event) => setReplace(event.target.value)} className="mt-2 w-full rounded border border-slate-300 p-2 text-sm" placeholder="Replace with" /><button type="button" className="app-btn-secondary mt-2 w-full" disabled={!find} onClick={() => apply({ operation: "replace", column: selectedColumn || undefined, find, replace })}>Apply replace</button></div>{recipes.length > 0 && <div className="mt-4 border-t pt-4"><p className="text-xs font-medium text-slate-600">Saved recipes</p>{recipes.map((recipe) => <button key={recipe.name} type="button" className="mt-2 block text-left text-sm text-indigo-700 hover:underline" onClick={() => { setSteps(recipe.steps); setRedoSteps([]); setMessage(`Applied “${recipe.name}”.`); }}>{recipe.name}</button>)}</div>}</aside><section className="overflow-hidden rounded-xl border border-slate-200 bg-white"><div className="flex items-center justify-between border-b px-4 py-3"><h2 className="font-bold text-slate-900">Preview</h2><span className="text-sm text-slate-500">{sourceRows.length.toLocaleString()} original · {rows.length.toLocaleString()} current</span></div><div className="max-h-[32rem] overflow-auto"><table className="min-w-full text-left text-sm"><thead className="sticky top-0 bg-slate-50 text-xs uppercase text-slate-500"><tr>{headers.map((header) => <th key={header} className="whitespace-nowrap border-b px-3 py-2">{header}</th>)}</tr></thead><tbody>{rows.slice(0, 250).map((row, index) => <tr key={index} className="border-b last:border-0">{headers.map((header) => <td key={header} className="max-w-64 truncate px-3 py-2 text-slate-700" title={row[header]}>{row[header]}</td>)}</tr>)}</tbody></table></div>{rows.length > 250 && <p className="border-t px-4 py-2 text-xs text-slate-500">Preview shows the first 250 rows.</p>}</section></section><section className="rounded-xl border border-slate-200 bg-slate-50 p-4"><h2 className="font-bold text-slate-900">Transformation history</h2>{steps.length ? <ol className="mt-2 list-decimal space-y-1 pl-5 text-sm text-slate-700">{steps.map((step, index) => <li key={`${step.operation}-${index}`}>{operationLabels[step.operation]}{step.column ? ` — ${step.column}` : ""}{step.operation === "replace" ? ` (${step.find} → ${step.replace || "blank"})` : ""}</li>)}</ol> : <p className="mt-2 text-sm text-slate-500">No transformations applied.</p>}</section></>}
  </div>;
}
