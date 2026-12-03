import { useEffect, useState } from "react";
import { MapPin } from "lucide-react";
import { requestJson } from "@/lib/api";
import { partNumber } from "@/lib/materials";
import {
  checkPostoFileScope, parsePostoSheet, postoLocationLabel, POSTO_MAX_FILE, POSTO_MAX_ROWS,
  type PostoResponse, type PostoRow,
} from "@/lib/posto-a-posto";
import type { ProjectInput } from "@/lib/stock-projects";
import { readWorkbook } from "@/lib/xlsx-read";

export function useReturnLocations(project?: ProjectInput) {
  const url = project ? "/api/posto-a-posto?id=" + encodeURIComponent(project.id) : "";
  const name = project?.name, revision = project?.revision;
  const scope = url ? JSON.stringify([url, name, revision]) : "";
  const [result, setResult] = useState<{ scope: string; data: PostoResponse | null; error: string } | null>(null);
  const [attempt, setAttempt] = useState(0);
  const current = result?.scope === scope ? result : null;
  useEffect(() => {
    if (!url) return;
    let active = true;
    void requestJson(url).then(
      (data: PostoResponse) => {
        if (!active) return;
        const matches = data.name === name && data.revision === revision;
        setResult({ scope, data: matches ? data : null, error: matches ? "" : "A revisão da BOM mudou. Atualize a análise para ver o Posto a Posto atual." });
      },
      (error: Error) => { if (active) setResult({ scope, data: null, error: error.message }); },
    );
    return () => { active = false; };
  }, [url, scope, name, revision, attempt]);
  const retry = () => { setResult(null); setAttempt((value) => value + 1); };
  async function save(fileName: string, sheet: string, rows: PostoRow[]) {
    if (!project || !current?.data?.canImport) return;
    const data: PostoResponse = await requestJson(url, {
      name: project.name, revision: project.revision, version: current.data.version, fileName, sheet, rows,
    });
    setResult((old) => old?.scope === scope ? { scope, data, error: "" } : old);
  }
  return { scope, data: current?.data, loading: !!url && !current, error: current?.error || "", retry, save };
}

type Source = { sheet: string; rows: PostoRow[]; skipped: number };
type Read = ReturnType<typeof useReturnLocations>;
export function ReturnLocations({ project, read }: { project: ProjectInput; read: Read }) {
  const [preview, setPreview] = useState<{ fileName: string; sheets: Source[] } | null>(null);
  const [sheet, setSheet] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const chosen = preview?.sheets.find((source) => source.sheet === sheet);
  const layout = read.data?.layout;

  async function open(file: File) {
    setPreview(null);
    setError("");
    setBusy(true);
    try {
      if (file.size > POSTO_MAX_FILE) throw Error("Use um arquivo de até 8 MB com o Posto a Posto.");
      checkPostoFileScope(file.name, project);
      const [x, book] = await Promise.all([import("xlsx"), readWorkbook(await file.arrayBuffer())]);
      const sheets = book.SheetNames.flatMap((sheet) => {
        const ws = book.Sheets[sheet];
        if (!ws?.["!ref"]) return [];
        const range = x.utils.decode_range(ws["!ref"]);
        if (range.e.r - range.s.r > POSTO_MAX_ROWS + 25 || range.e.c - range.s.c > 150) return [];
        const source = parsePostoSheet(x.utils.sheet_to_json<unknown[]>(ws, { header: 1, raw: false, defval: "", blankrows: false }));
        return source?.rows.length ? [{ sheet, ...source }] : [];
      });
      if (!sheets.length) throw Error("Escolha um arquivo com uma aba que tenha as colunas SAP ou Material e Posto.");
      setPreview({ fileName: file.name, sheets });
      setSheet(sheets.find((source) => /^(?:master list|posto a posto)$/i.test(source.sheet))?.sheet ?? sheets[0].sheet);
    } catch (failure) {
      setError((failure as Error).message);
    } finally {
      setBusy(false);
    }
  }

  async function save() {
    if (!preview || !chosen) return;
    setBusy(true);
    setError("");
    try {
      await read.save(preview.fileName, chosen.sheet, chosen.rows);
      setPreview(null);
    } catch (failure) {
      setError((failure as Error).message);
    } finally {
      setBusy(false);
    }
  }

  const bomCodes = chosen ? new Set(project.rows.map((row) => partNumber(row.material))) : null;
  const matched = chosen ? new Set(chosen.rows.filter((row) => bomCodes?.has(row.material)).map((row) => row.material)).size : 0;

  return <section className="return-posto-source" aria-label="Posto a Posto do projeto">
    <div className="return-posto-heading">
      <MapPin size={18} />
      <div>
        <b>Posto a Posto</b>
        <small>{read.loading ? "Lendo o Posto a Posto…" : read.error ? read.error : layout
          ? `${layout.fileName} · ${layout.sheet} · ${new Date(layout.importedAt).toLocaleDateString("pt-BR")}`
          : "Aguardando a planilha desta BOM"}</small>
      </div>
      {read.data?.canImport && <label className="return-posto-upload">
        <span>Importar Posto a Posto</span>
        <input aria-label="Arquivo de Posto a Posto" type="file" accept=".xlsx,.xlsm,.xls,.csv" disabled={busy}
          onChange={(event) => { const file = event.target.files?.[0]; event.target.value = ""; if (file) void open(file); }} />
      </label>}
      {read.error && <button type="button" onClick={read.retry}>Tentar novamente</button>}
    </div>
    {preview && chosen && <div className="return-posto-preview">
      <label>Aba do Posto a Posto <select value={sheet} onChange={(event) => setSheet(event.target.value)} disabled={busy}>
        {preview.sheets.map((source) => <option key={source.sheet}>{source.sheet}</option>)}
      </select></label>
      <p>{preview.fileName} · {matched} materiais desta BOM · {chosen.rows.length} vínculos de posto
        {chosen.skipped > 0 && ` · ${chosen.skipped} linhas descartadas`}</p>
      {matched === 0 && <p role="alert">Os códigos da aba não correspondem aos materiais desta BOM.</p>}
      <div className="returns-actions">
        <button type="button" disabled={busy} onClick={() => setPreview(null)}>Cancelar</button>
        <button className="primary" type="button" disabled={busy || !matched || !read.data?.canImport} onClick={() => void save()}>Salvar Posto a Posto desta BOM</button>
      </div>
    </div>}
    {busy && <small role="status">Processando o Posto a Posto…</small>}
    {error && <p className="notice danger" role="alert">{error}</p>}
  </section>;
}

export function ReturnLocationTags({ rows }: { rows: PostoRow[] }) {
  return <div className="return-posto-tags">
    <MapPin size={16} />
    <div>
      <b>Posto a Posto</b>
      {rows.length ? <ul>{rows.map((row) => <li key={JSON.stringify(row)}>{postoLocationLabel(row)}</li>)}</ul> : <small>Posto a confirmar</small>}
    </div>
  </div>;
}
