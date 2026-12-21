import { lazy, Suspense, useDeferredValue, useEffect, useMemo, useRef, useState } from "react";
import { Download, RefreshCw, Search, Tag, TriangleAlert, Upload } from "lucide-react";
import { toast } from "sonner";
import type { Dataset } from "@/lib/materials";
import { requestJson } from "@/lib/api";
import { readChassisLabelOrders } from "@/lib/automatic-client";
import { bomVinReport, bomVinSheet, VIN_CONTROL_COLUMNS, VIN_LINK_HELP, vinControlModel, vinControlRows, vinDate, vinLinkBasis, vinPortalStatus, vinSituation, type VinRow } from "@/lib/bom-vin";
import type { OpStatuses } from "@/lib/op-status";
import { importChassisFile, loadChassisControl, type ControlState } from "./chassis-control";
import { chassisModelCode, compatibleChassisModel } from "@/lib/chassis-dates";
import { canLabelChassis } from "@/lib/vin-validation";

const ChassisLabels = lazy(() => import("./chassis-labels"));

const count = (value: number) => value.toLocaleString("pt-BR");
const when = (value: string) => (value && Number.isFinite(Date.parse(value)) ? new Date(value).toLocaleString("pt-BR", { dateStyle: "short", timeStyle: "short" }) : "");
const safeName = (text: string) => text.replace(/[\\/:*?"<>|·]+/g, " ").replace(/\s+/g, " ").trim();
type CooisRead = Awaited<ReturnType<typeof readChassisLabelOrders>>;
const PAGE_SIZE = 120;
type Filter = "linked-out" | "linked" | "forecast" | "versions" | "day" | "no-date" | "all" | "out" | "line" | "waiting" | "no-op" | "review";
const FILTERS: { value: Filter; label: string }[] = [
  { value: "all", label: "Todas as linhas" },
  { value: "linked", label: "VINs vinculados" },
  { value: "linked-out", label: "OPs com saída" },
  { value: "out", label: "Saíram da linha" },
  { value: "line", label: "Na linha" },
  { value: "waiting", label: "Ainda não entraram" },
  { value: "review", label: "OPs para conferir" },
  { value: "no-op", label: "Chassis sem OP" },
  { value: "day", label: "Conferir por dia" },
  { value: "no-date", label: "Sem VIN livre no dia" },
  { value: "versions", label: "Outras versões" },
];
function matches(row: VinRow, filter: Filter) {
  if (filter === "versions") return row.review === "bom-version";
  if (row.review === "bom-version") return false;
  if (filter === "all") return true;
  if (filter === "linked-out") return !!row.op && row.state === "out";
  if (filter === "linked") return !!row.op && !!row.chassis;
  if (filter === "day") return row.review === "ambiguous-date";
  if (filter === "no-date") return row.review === "no-exit-date";
  if (filter === "review") return !!row.op && !!row.review;
  if (filter === "no-op") return !row.op && !!row.chassis;
  if (filter === "forecast") return !!row.forecast;
  return !!row.chassis && row.state === filter;
}

/** Aba BOM × VIN: qual chassi (VIN) é de cada OP, com as datas de entrada e saída da linha do controle do Rogério. */
export default function BomVin({ boms, bomsReady, bomsUnavailable, bom, onBomChange }: { boms: Dataset[]; bomsReady: boolean; bomsUnavailable?: boolean; bom: string; onBomChange: (id: string) => void }) {
  const [control, setControl] = useState<ControlState>({ state: "loading", canImport: false, data: null });
  const [coois, setCoois] = useState<{ bomId: string; data: CooisRead | null } | null>(null);
  const [cooisAttempt, setCooisAttempt] = useState(0);
  const refreshBom = useRef("");
  const [statuses, setStatuses] = useState<OpStatuses>({});
  const [statusBom, setStatusBom] = useState("");
  const [query, setQuery] = useState(""),
    [filter, setFilter] = useState<Filter>("all");
  const [page, setPage] = useState(0);
  const [focusTable, setFocusTable] = useState(false);
  const [expanded, setExpanded] = useState(false);
  const [statusError, setStatusError] = useState(false);
  const [statusAttempt, retryStatus] = useState(0);
  const tableRef = useRef<HTMLDivElement>(null);
  const vinSelect = useRef<HTMLSelectElement>(null);
  const manualRef = useRef<HTMLDetailsElement>(null);
  const deferredQuery = useDeferredValue(query);
  const [busy, setBusy] = useState(""),
    [error, setError] = useState("");
  const fileInput = useRef<HTMLInputElement>(null);
  const [view, setView] = useState<"links" | "labels">("links");
  const [labelVin, setLabelVin] = useState("");
  const [manualOp,setManualOp]=useState("");const [manualVin,setManualVin]=useState("");const [manualReason,setManualReason]=useState("");
  const selected = boms.find((item) => item.id === bom) || boms[0] || null;
  const selectedId = selected?.id;
  const hasOrders = !!selected?.ops?.length;
  const currentCoois = coois && coois.bomId === selectedId ? coois : null;
  const cooisLoading = hasOrders && !currentCoois;

  useEffect(() => {
    let alive = true;
    void loadChassisControl().then((next) => alive && setControl(next));
    return () => {
      alive = false;
    };
  }, []);
  useEffect(() => {
    if (!selectedId || !hasOrders) return;
    let alive = true;
    const refresh = refreshBom.current === selectedId;
    refreshBom.current = "";
    void readChassisLabelOrders(selectedId, refresh).then(
      (data) => { if (alive) setCoois({ bomId: selectedId, data }); },
      () => { if (alive) setCoois({ bomId: selectedId, data: null }); },
    );
    return () => { alive = false; };
  }, [selectedId, hasOrders, cooisAttempt]);
  // Status das OPs no portal (Concluída, Aguardando Warehouse…), para conferir com a linha.
  // Trocar de BOM também limpa o erro da última importação.
  useEffect(() => {
    setStatuses({});
    setStatusBom("");
    setStatusError(false);
    setError("");
    setLabelVin("");setManualOp("");setManualVin("");setManualReason("");
    setQuery("");setFilter("all");setPage(0);setFocusTable(false);
  }, [selectedId]);
  useEffect(() => {
    let alive = true;
    setStatusError(false);
    if (selectedId)
      requestJson("/api/op-status?id=" + encodeURIComponent(selectedId))
        .then((payload) => {
          if (!alive) return;
          if (!payload?.statuses || typeof payload.statuses !== "object") throw Error("Status indisponível");
          setStatuses(payload.statuses); setStatusBom(selectedId);
        })
        .catch(() => { if (alive) setStatusError(true); });
    return () => {
      alive = false;
    };
  }, [selectedId, statusAttempt]);

  // Previsão pelo andamento da linha: ligada por padrão, lembrada neste navegador.
  const [forecastOn, setForecastOn] = useState(() => { try { return window.localStorage.getItem("wbyd:vin-forecast") !== "off"; } catch { return true; } });
  const toggleForecast = () => setForecastOn(on => { try { window.localStorage.setItem("wbyd:vin-forecast", on ? "off" : "on"); } catch { /* sem armazenamento */ } return !on; });
  const report = useMemo(() => selected && control.data && !cooisLoading ? bomVinReport(selected, control.data.rows, currentCoois?.data?.rows ?? [], { forecast: forecastOn }) : null, [selected, control.data, currentCoois, cooisLoading, forecastOn]);
  const controlRows = useMemo(() => report ? vinControlRows(report.rows) : [], [report]);
  const activeOps = report ? report.ops - report.otherVersions : 0;
  const pending = activeOps - (report?.paired ?? 0);
  const byDay = useMemo(() => controlRows.filter(r => r.review === "ambiguous-date").length, [controlRows]);
  const withoutExit = useMemo(() => controlRows.filter(r => r.review === "no-exit-date").length, [controlRows]);
  const visible = useMemo(() => {
    const text = deferredQuery.trim().toUpperCase();
    return controlRows.filter(row => (matches(row, filter) || (text && filter === "all" && row.review === "bom-version")) &&
      (!text || [row.op, row.chassis?.vin, row.chassis?.lot, row.chassis?.model, row.orderModel,
        vinDate(row.opDate || ""), vinDate(row.chassis?.exit || "")].some(value => value?.toUpperCase().includes(text))));
  }, [controlRows, deferredQuery, filter]);
  const pages = Math.max(1, Math.ceil(visible.length / PAGE_SIZE));
  const currentPage = Math.min(page, pages - 1);
  const shown = visible.slice(currentPage * PAGE_SIZE, (currentPage + 1) * PAGE_SIZE);
  useEffect(() => {
    setPage(0);
    if (tableRef.current) tableRef.current.scrollTop = 0;
  }, [filter, deferredQuery, report]);
  function selectFilter(next: Filter) {
    setQuery(""); setFilter(next); setPage(0);
  }
  function reviewOrder(op: string) {
    setFocusTable(false); setManualOp(op); setManualVin(""); setManualReason("");
    if (manualRef.current) {
      manualRef.current.open = true;
      requestAnimationFrame(() => vinSelect.current?.focus());
    }
  }
  const bomLabel = selected ? `${selected.name} · ${selected.revision}` : "";

  async function chooseFile(file: File) {
    setBusy("Lendo o controle de produção…");
    setError("");
    try {
      const { control: imported, rows } = await importChassisFile(file);
      setControl({ state: "ready", canImport: true, data: imported });
      setManualOp(""); setManualVin(""); setManualReason("");
      const found = selected ? bomVinReport(selected, rows, currentCoois?.data?.rows ?? []) : null;
      toast.success(found?.lot ? `Controle importado: ${count(rows.length)} chassis. Lote ${found.lot}: ${count(found.chassis)} chassis para as ${count(found.ops)} OPs desta BOM.` : `Controle importado: ${count(rows.length)} chassis.`);
    } catch (failure) {
      setError((failure as Error).message);
    } finally {
      setBusy("");
      if (fileInput.current) fileInput.current.value = "";
    }
  }
  const eligibleOrders = useMemo(() => report?.rows.filter(row => row.op && row.orderModel &&
    (!row.review || ["ambiguous-date","no-exit-date","vin-unconfirmed"].includes(row.review))) ?? [], [report]);
  const manualOrder = eligibleOrders.find(row => row.op === manualOp);
  const manualCandidates = useMemo(() => {
    if (!manualOrder || !control.data || !report) return [];
    const priority = (row: typeof control.data.rows[number]) => row.sapOp === manualOp ? 0 :
      row.exit && row.exit === manualOrder.opDate ? 1 : 2;
    return control.data.rows.filter(row => row.lot === report.lot && (!row.sapOp || row.sapOp === manualOp) &&
      compatibleChassisModel(manualOrder.orderModel || "", chassisModelCode(row.model)))
      .sort((a,b) => priority(a) - priority(b) || a.seq - b.seq);
  }, [manualOrder, control.data, report, manualOp]);
  async function saveManual(unlink=false){
    if(!control.canImport||!control.data||busy||!manualVin||(!unlink&&(!manualOrder||!manualCandidates.some(row=>row.vin===manualVin)||manualReason.trim().length<5)))return;
    const existing=report?.rows.find(row=>row.chassis?.vin===manualVin&&row.op&&row.op!==manualOp);
    const message=unlink?`Remover a confirmação manual do VIN ${manualVin}?`:`Confirmar OP ${manualOp} ↔ VIN ${manualVin}? ${existing?`O vínculo automático anterior com OP ${existing.op} será recalculado. `:''}As datas originais não serão alteradas. Confirme somente com evidência do SAP ou da produção.`;
    if(!window.confirm(message))return;
    setBusy('Salvando vínculo OP × VIN…');setError('');
    try{await requestJson('/api/chassis',{action:unlink?'unlink':'link',vin:manualVin,op:manualOp,reason:manualReason,importedAt:control.data.importedAt});const updated=await loadChassisControl();if(updated.state!=='ready')throw Error(updated.error||'Não foi possível recarregar o controle.');setControl(updated);setManualOp('');setManualVin('');setManualReason('');toast.success(unlink?'Vínculo manual removido.':'Vínculo manual confirmado.');}catch(e){setError((e as Error).message);}finally{setBusy('');}
  }
  async function exportExcel() {
    if (!report || !selected || !control.data || cooisLoading || statusError || statusBom !== selectedId || !currentCoois?.data) return;
    const x = await import("xlsx");
    const sheet = x.utils.aoa_to_sheet(bomVinSheet(report, { bomLabel, control: `${control.data.fileName} · importado em ${when(control.data.importedAt)}`, cooisReadAt: when(currentCoois?.data?.readAt || ""), statuses }));
    sheet["!cols"] = [7, 22, 12, 21, 7, 19, 21, 17, 16, 45, 25, 25, 48, 17, 17, 20, 22].map((wch) => ({ wch }));
    sheet["!autofilter"] = { ref: `A9:Q${9 + report.rows.length}` };
    const book = x.utils.book_new();
    x.utils.book_append_sheet(book, sheet, "OP x VIN");
    x.writeFile(book, `OP x VIN - ${safeName(bomLabel) || "BOM"}.xlsx`);
  }

  const importButton = control.canImport && (
    <>
      <input
        ref={fileInput}
        type="file"
        hidden
        accept=".xlsx,.xlsm,.xls"
        onChange={(event) => {
          const file = event.target.files?.[0];
          if (file) void chooseFile(file);
        }}
      />
      <button type="button" disabled={!!busy} onClick={() => fileInput.current?.click()}>
        <Upload size={15} />
        {control.data ? "Importar controle atualizado (.xlsx)" : "Importar controle (.xlsx)"}
      </button>
    </>
  );

  return (
    <section className={`shortages panel bom-vin${focusTable && report && view === "links" ? " vin-focus" : ""}`} aria-label="BOM × VIN">
      <div className="warehouse-heading">
        <div>
          <h3>OPs e chassis</h3>
          {report && view === "links" && <button type="button" className="vin-focus-toggle" aria-pressed={focusTable} onClick={() => setFocusTable(v => !v)}>
            {focusTable ? "Mostrar resumo" : "Focar na tabela"}
          </button>}
          <details className="bom-vin-criteria"><summary>Critério de vínculo</summary><p>{VIN_LINK_HELP}</p></details>
        </div>
      </div>

      <div className="bom-vin-toolbar">
        <label className="bom-vin-choice">
          <span>BOM</span>
          <select aria-label="BOM do BOM × VIN" value={selected?.id || ""} disabled={!!busy || !bomsReady || !boms.length} onChange={(event) => onBomChange(event.target.value)}>
            {!boms.length && <option value="">{bomsUnavailable ? "BOMs indisponíveis" : bomsReady ? "Nenhuma BOM cadastrada" : "Carregando BOMs…"}</option>}
            {boms.map((item) => (
              <option key={item.id} value={item.id}>
                {item.name} · {item.revision} · {count(item.ops?.length || 0)} OPs
              </option>
            ))}
          </select>
        </label>
        <div className="bom-vin-actions">
          {importButton}
          {hasOrders && <button type="button" disabled={!!busy || cooisLoading} onClick={() => { refreshBom.current = selected.id; setCoois(null); setCooisAttempt((attempt) => attempt + 1); }}>
            <RefreshCw size={15} className={cooisLoading ? "spin" : undefined} />
            Atualizar COOIS
          </button>}
          <button type="button" className="primary" disabled={!!busy || !report?.rows.length || cooisLoading || !currentCoois?.data || statusError || statusBom !== selectedId} onClick={() => void exportExcel()}>
            <Download size={15} />
            Baixar Excel (OP × VIN)
          </button>
        </div>
      </div>

      {control.data && (
        <p className="bom-vin-source">{`Controle de produção: ${control.data.fileName} · importado em ${when(control.data.importedAt)} · ${count(control.data.total)} chassis`}</p>
      )}
      {busy && (
        <p className="bom-vin-source" role="status">
          <RefreshCw size={14} className="spin" /> {busy}
        </p>
      )}
      {error && (
        <p className="notice" role="alert">
          {error}
        </p>
      )}

      {control.state === "loading" ? (
        <div className="empty" role="status">
          <RefreshCw className="spin" />
          <h3>Lendo o controle de produção…</h3>
        </div>
      ) : control.state === "error" ? (
        <p className="notice" role="alert">
          {control.error || "Não foi possível ler o controle de produção."}
        </p>
      ) : !control.data ? (
        <div className="empty bom-vin-empty">
          <h3>Importe o controle de produção do Rogério</h3>
          <p>{control.canImport ? "Escolha a planilha do controle (.xlsx). Na aba Controle de Chassi, a coluna OP SAP confirma o vínculo de cada VIN com a ordem de produção." : "O ADM ainda não importou o controle de produção."}</p>
          {importButton}
        </div>
      ) : !selected ? (
        <div className="empty">
          <h3>Cadastre uma BOM com OPs na aba BOM × OP</h3>
        </div>
      ) : !cooisLoading && !report?.lot && !report?.paired ? (
        <p className="notice" role="alert">
          <TriangleAlert size={16} />{" "}
          {report?.number
            ? `O controle importado em ${when(control.data.importedAt)} não tem o lote ${report.number} desta BOM. Importe o controle atualizado.`
            : "Não achei o número do lote no nome ou na revisão desta BOM (ex.: BOM 1363). Corrija em Corrigir nome/OPs, na aba BOM × OP."}
        </p>
      ) : cooisLoading || !report ? (
        <div className="empty" role="status">
          <RefreshCw className="spin" />
          <h3>Conferindo os modelos das OPs na COOIS…</h3>
        </div>
      ) : (
        <>
          {currentCoois?.data && <p className="bom-vin-source">{`COOIS consultada em ${when(currentCoois.data.readAt)}`}</p>}
          {currentCoois && !currentCoois.data && <p className="notice" role="alert">Não foi possível ler a COOIS. Use Atualizar COOIS para tentar novamente.</p>}
          {statusError && <p role="alert" className="notice">Status das OPs indisponível. <button onClick={() => retryStatus(n => n+1)}>Tentar novamente</button></p>}
          <div className="bom-vin-totals">
            {([
              ["all", "OPs da BOM", activeOps, report.otherVersions ? `${count(report.ops)} cadastradas` : bomLabel, ""],
              ["linked", "VINs vinculados", report.paired, activeOps ? `${Math.round(100*report.paired/activeOps)}% da BOM` : "—", "vin-out"],
              ["linked-out", "OPs com saída", controlRows.filter(r => r.op && r.state === "out").length, report.lot, "vin-out"],
              ["line", "Chassis na linha", report.line, "Entrada sem saída", "vin-line"],
              ["review", "OPs sem VIN", pending, "Conferir pendências", "vin-missing"],
            ] as const).map(([key,label,value,hint,style]) =>
              <article className={style} key={key}>
                <button type="button" onClick={() => selectFilter(key)} aria-pressed={filter === key && !query}>
                  <span>{label}</span><strong>{count(value)}</strong><small>{hint}</small>
                </button>
              </article>)}
          </div>
          <div className="vin-review-tools">
            <span className="sr-only">{`O lote ${report.lot} tem ${count(report.chassis)} chassis e a BOM tem ${count(activeOps)} OPs. ${count(pending)} OP(s) sem vínculo localizado.`}</span>
            {!!byDay && <button type="button" aria-pressed={filter === "day"} onClick={() => selectFilter("day")}>Conferir por dia <b>{byDay}</b></button>}
            {!!withoutExit && <button type="button" aria-pressed={filter === "no-date"} onClick={() => selectFilter("no-date")}>Sem VIN livre no dia <b>{withoutExit}</b></button>}
            {!!report.otherVersions && <button type="button" aria-pressed={filter === "versions"} onClick={() => selectFilter("versions")}>Outras versões <b>{report.otherVersions}</b></button>}
            <button type="button" className="vin-forecast-toggle" aria-pressed={forecastOn} onClick={toggleForecast} title="Completa as OPs sem VIN com os próximos chassis livres do lote, na ordem de conclusão da OP e na ordem da linha. Fica marcado como previsto, a confirmar.">{forecastOn ? "✓ Prever pela linha" : "Prever pela linha"}</button>
            {!!report.forecast && <button type="button" aria-pressed={filter === "forecast"} onClick={() => selectFilter("forecast")}>Previstos pela linha <b>{report.forecast}</b></button>}
            {!!report.chassisWithoutOp && <button type="button" aria-pressed={filter === "no-op"} onClick={() => selectFilter("no-op")}>Chassis sem OP <b>{report.chassisWithoutOp}</b></button>}
            <span>{`${report.lot} · ${count(report.chassis)} chassis`}</span>
          </div>
          {control.canImport && currentCoois?.data && <details className="bom-vin-criteria vin-review" ref={manualRef}>
            <summary>Vincular OP × VIN manualmente (ADM)</summary>
            <p>Confira a evidência da produção. Os chassis com saída na data da OP aparecem primeiro. A confirmação preserva as datas originais.</p>
            <div className="vin-manual-fields">
              <label>OP SAP
                <select value={manualOp} onChange={e => {setManualOp(e.target.value);setManualVin("");setManualReason("");}}>
                  <option value="">Selecione a OP</option>
                  {eligibleOrders.map(row => <option key={row.op!} value={row.op!}>{row.op} · {vinDate(row.opDate || "") || "sem data"}{row.chassis?.manualLink ? " · confirmado" : ""}</option>)}
                </select>
              </label>
              <label>VIN
                <select ref={vinSelect} name="vin" value={manualVin} disabled={!manualOrder} onChange={e => {setManualVin(e.target.value);setManualReason("");}}>
                  <option value="">Selecione o chassi</option>
                  {manualCandidates.map(row => <option key={row.vin} value={row.vin}>{row.vin} · Linha {row.line} · {vinDate(row.exit) || "sem saída"}{row.manualLink ? " · manual" : ""}</option>)}
                </select>
              </label>
              <label>Motivo / evidência
                <input value={manualReason} maxLength={300} onChange={e => setManualReason(e.target.value)} placeholder="Ex.: conferido no SAP"/>
              </label>
              <button type="button" className="primary" disabled={!!busy || !manualVin || manualReason.trim().length < 5} onClick={() => void saveManual()}>Confirmar vínculo</button>
              {manualCandidates.some(row => row.vin === manualVin && row.manualLink) &&
                <button type="button" disabled={!!busy} onClick={() => void saveManual(true)}>Remover vínculo manual</button>}
            </div>
          </details>}
          {report.rows.some(row => row.lotMismatch) && <p className="bom-vin-source">Há OPs desta BOM associadas por data a chassis de outro lote. Confira a coluna Ordem de produção.</p>}
          <div className="bom-vin-subtabs" role="group" aria-label="Visualização VIN × BOM">
            <button type="button" aria-pressed={view === "links"} onClick={() => setView("links")}>Vínculos OP × VIN</button>
            <button type="button" aria-pressed={view === "labels"} onClick={() => setView("labels")}><Tag size={16} /> Etiquetas de chassi</button>
          </div>
          <div className="bom-vin-filters">
            <label className="bom-vin-search search">
              <Search size={15} />
              <input aria-label="Buscar OP ou VIN" placeholder="OP, VIN, modelo, lote ou data" type="search" value={query} onChange={(event) => setQuery(event.target.value)} />
            </label>
            <select aria-label="Situação na linha" value={filter} onChange={(event) => setFilter(event.target.value as Filter)}>
              {FILTERS.filter(item => item.value !== "versions" || report.otherVersions || filter === "versions").map((item) => (
                <option key={item.value} value={item.value}>
                  {item.value === "all" && report.otherVersions ? "Versão da BOM" : item.label}
                </option>
              ))}
            </select>
            {(query || filter !== "all") && <button type="button" onClick={() => selectFilter("all")}>Limpar filtros</button>}
            {view === "links" && <button type="button" aria-pressed={expanded} onClick={() => setExpanded(!expanded)}>Todas as colunas</button>}
            <span role="status">{visible.length === 1 ? "1 linha" : `${count(visible.length)} linhas`}</span>
            {pages > 1 && view === "links" && <div className="vin-pages">
              <button aria-label="Página anterior" disabled={currentPage === 0} onClick={() => {setPage(currentPage-1);if(tableRef.current)tableRef.current.scrollTop=0;}}>‹</button>
              <span aria-live="polite">{currentPage+1} / {pages}</span>
              <button aria-label="Próxima página" disabled={currentPage+1 >= pages} onClick={() => {setPage(currentPage+1);if(tableRef.current)tableRef.current.scrollTop=0;}}>›</button>
            </div>}
          </div>
          {view === "labels" ? <Suspense fallback={<p role="status">Carregando etiquetas…</p>}><ChassisLabels key={`${selected.id}:${labelVin}`} bom={selected} rows={visible} coois={currentCoois?.data ?? null} initialVin={labelVin} /></Suspense> : <div role="region" ref={tableRef} className={`table-scroll-body bom-vin-table${expanded ? "" : " vin-compact"}`} tabIndex={0} aria-label="Tabela OP × VIN">
            <table>
              <thead>
                <tr>
                  {VIN_CONTROL_COLUMNS.map((label) => <th key={label} scope="col">{label}</th>)}
                  <th>Situação</th>
                  <th>Status no portal</th>
                  <th>Critério</th>
                  <th>Etiqueta</th>
                </tr>
              </thead>
              <tbody>
                {shown.map((row) => (
                  <tr key={row.position} className={`vin-${!row.chassis ? "missing" : row.op ? row.state : "extra"}${row.forecast ? " vin-forecast" : ""}`}>
                    <td>{row.chassis?.seq ?? "—"}</td>
                    <td translate="no" className="bom-vin-code">{row.chassis?.vin || "—"}</td>
                    <td translate="no">
                      {vinControlModel(row) || "—"}
                      {row.review === "bom-version" && <small className="vin-evidence">BOM {row.orderVersion}</small>}
                      {row.chassis?.model && row.orderModel && row.chassis.model !== row.orderModel && <small className="vin-evidence">{`COOIS: ${row.orderModel}`}</small>}
                    </td>
                    <td translate="no">{row.chassis?.lot || "—"}</td>
                    <td>{row.chassis?.line || ""}</td>
                    <td>{vinDate(row.chassis?.entry || "")}</td>
                    <td>{vinDate(row.chassis?.exitAt || "")}</td>
                    <td>{vinDate(row.chassis?.exit || "")}</td>
                    <td translate="no">
                      <b>{row.op || "—"}</b>
                      {row.opDate && <small className="vin-evidence">{`OP: ${vinDate(row.opDate)}`}</small>}
                    </td>
                    <td>
                      <span className={`vin-pill is-${row.forecast ? "forecast" : row.state === "waiting" ? "pending" : row.state}`}>{vinSituation(row)}</span>
                    </td>
                    <td>
                      <span className={`vin-pill is-${row.op ? statuses[row.op]?.status || "not_started" : "none"}`}>{(statusError || statusBom !== selectedId) && row.op ? "—" : vinPortalStatus(row, statuses)}</span>
                    </td>
                    <td className="vin-link-basis">
                      {row.review === "bom-version" ? `COOIS ${row.orderVersion} · BOM ${report.number}` :
                       row.review && row.dayCounts ? <>{row.dayCounts.orders === 1 ? "1 OP" : `${row.dayCounts.orders} OPs`} · {row.dayCounts.chassis === 1 ? "1 chassi livre" : `${row.dayCounts.chassis} chassis livres`}</> :
                       row.review === "bom-model" ? `${row.orderModel} / ${selected.name}` : vinLinkBasis(row) || "—"}
                      {control.canImport && row.op && row.review && ["ambiguous-date","no-exit-date"].includes(row.review) &&
                        <button type="button" className="vin-inspect" onClick={() => reviewOrder(row.op!)}>Conferir OP</button>}
                    </td>
                    <td><button type="button" className="bom-vin-label-button" disabled={!canLabelChassis(row)} aria-label={`Etiqueta do VIN ${row.chassis?.vin || "ausente"}`} onClick={() => { setLabelVin(row.chassis!.vin); setView("labels"); }}><Tag size={14} /> Etiqueta</button></td>
                  </tr>
                ))}
              </tbody>
            </table>
            {!visible.length && <p className="bom-vin-none">Nenhuma linha com este filtro.</p>}
          </div>}
        </>
      )}
    </section>
  );
}

