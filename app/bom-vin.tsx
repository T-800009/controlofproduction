import { useEffect, useMemo, useRef, useState } from "react";
import { Download, RefreshCw, Search, Tag, TriangleAlert, Upload } from "lucide-react";
import { toast } from "sonner";
import type { Dataset } from "@/lib/materials";
import { requestJson } from "@/lib/api";
import { readChassisLabelOrders } from "@/lib/automatic-client";
import { bomVinReport, bomVinSheet, VIN_CONTROL_COLUMNS, VIN_LINK_HELP, vinControlModel, vinControlRows, vinDate, vinLinkBasis, vinPortalStatus, vinSituation, type VinRow } from "@/lib/bom-vin";
import type { OpStatuses } from "@/lib/op-status";
import { importChassisFile, loadChassisControl, type ControlState } from "./chassis-control";
import { chassisModelCode, compatibleChassisModel } from "@/lib/chassis-dates";
import ChassisLabels from "./chassis-labels";
import { canLabelChassis } from "@/lib/chassis-labels";

const count = (value: number) => value.toLocaleString("pt-BR");
const when = (value: string) => (value && Number.isFinite(Date.parse(value)) ? new Date(value).toLocaleString("pt-BR", { dateStyle: "short", timeStyle: "short" }) : "");
const safeName = (text: string) => text.replace(/[\\/:*?"<>|·]+/g, " ").replace(/\s+/g, " ").trim();
type CooisRead = Awaited<ReturnType<typeof readChassisLabelOrders>>;
type Filter = "all" | "out" | "line" | "waiting" | "no-chassis" | "no-op" | "review";
const FILTERS: { value: Filter; label: string }[] = [
  { value: "all", label: "Todas as linhas" },
  { value: "out", label: "Saíram da linha" },
  { value: "line", label: "Na linha" },
  { value: "waiting", label: "Ainda não entraram" },
  { value: "review", label: "OPs para conferir" },
  { value: "no-chassis", label: "OPs sem VIN confirmado" },
  { value: "no-op", label: "Chassis sem OP" },
];
function matches(row: VinRow, filter: Filter) {
  if (filter === "all") return true;
  if (filter === "review") return !!row.op && !!row.review;
  if (filter === "no-chassis") return !!row.op && !row.chassis;
  if (filter === "no-op") return !row.op && !!row.chassis;
  return !!row.chassis && row.state === filter;
}

/** Aba BOM × VIN: qual chassi (VIN) é de cada OP, com as datas de entrada e saída da linha do controle do Rogério. */
export default function BomVin({ boms, bomsReady, bomsUnavailable, bom, onBomChange }: { boms: Dataset[]; bomsReady: boolean; bomsUnavailable?: boolean; bom: string; onBomChange: (id: string) => void }) {
  const [control, setControl] = useState<ControlState>({ state: "loading", canImport: false, data: null });
  const [coois, setCoois] = useState<{ bomId: string; data: CooisRead | null } | null>(null);
  const [cooisAttempt, setCooisAttempt] = useState(0);
  const [statuses, setStatuses] = useState<OpStatuses>({});
  const [query, setQuery] = useState(""),
    [filter, setFilter] = useState<Filter>("all");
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
    void readChassisLabelOrders(selectedId, cooisAttempt > 0).then(
      (data) => { if (alive) setCoois({ bomId: selectedId, data }); },
      () => { if (alive) setCoois({ bomId: selectedId, data: null }); },
    );
    return () => { alive = false; };
  }, [selectedId, hasOrders, cooisAttempt]);
  // Status das OPs no portal (Concluída, Aguardando Warehouse…), para conferir com a linha.
  // Trocar de BOM também limpa o erro da última importação.
  useEffect(() => {
    let alive = true;
    setStatuses({});
    setError("");
    setLabelVin("");setManualOp("");setManualVin("");setManualReason("");
    if (selected)
      requestJson("/api/op-status?id=" + encodeURIComponent(selected.id))
        .then((payload) => alive && setStatuses(payload?.statuses && typeof payload.statuses === "object" ? payload.statuses : {}))
        .catch(() => {});
    return () => {
      alive = false;
    };
  }, [selected?.id]);

  const report = useMemo(() => selected && control.data ? bomVinReport(selected, control.data.rows, currentCoois?.data?.rows ?? []) : null, [selected, control.data, currentCoois]);
  const factoryOps = report ? report.rows.filter((row) => row.op) : null;
  const controlRows = useMemo(() => report ? vinControlRows(report.rows) : [], [report]);
  const visible = useMemo(() => {
    const text = query.trim().toUpperCase();
    return controlRows.filter((row) => matches(row, filter) && (!text || `${row.op || ""} ${row.chassis?.vin || ""}`.toUpperCase().includes(text)));
  }, [controlRows, query, filter]);
  const bomLabel = selected ? `${selected.name} · ${selected.revision}` : "";

  async function chooseFile(file: File) {
    setBusy("Lendo o controle de produção…");
    setError("");
    try {
      const { control: imported, rows } = await importChassisFile(file);
      setControl({ state: "ready", canImport: true, data: imported });
      const found = selected ? bomVinReport(selected, rows, currentCoois?.data?.rows ?? []) : null;
      toast.success(found?.lot ? `Controle importado: ${count(rows.length)} chassis. Lote ${found.lot}: ${count(found.chassis)} chassis para as ${count(found.ops)} OPs desta BOM.` : `Controle importado: ${count(rows.length)} chassis.`);
    } catch (failure) {
      setError((failure as Error).message);
    } finally {
      setBusy("");
      if (fileInput.current) fileInput.current.value = "";
    }
  }
  const manualOrder=report?.rows.find(row=>row.op===manualOp);
  const manualCandidates=manualOrder&&control.data&&report?control.data.rows.filter(row=>row.lot===report.lot&&(!row.sapOp||row.sapOp===manualOp)&&compatibleChassisModel(manualOrder.orderModel||'',chassisModelCode(row.model))).sort((a,b)=>a.seq-b.seq):[];
  async function saveManual(unlink=false){
    if(!control.canImport||!control.data||busy||!manualVin||(!unlink&&(!manualOrder||!manualCandidates.some(row=>row.vin===manualVin)||manualReason.trim().length<5)))return;
    const existing=report?.rows.find(row=>row.chassis?.vin===manualVin&&row.op&&row.op!==manualOp);
    const message=unlink?`Remover a confirmação manual do VIN ${manualVin}?`:`Confirmar OP ${manualOp} ↔ VIN ${manualVin}? ${existing?`O vínculo automático anterior com OP ${existing.op} será recalculado. `:''}As datas originais não serão alteradas. Confirme somente com evidência do SAP ou da produção.`;
    if(!window.confirm(message))return;
    setBusy('Salvando vínculo OP × VIN…');setError('');
    try{await requestJson('/api/chassis',{action:unlink?'unlink':'link',vin:manualVin,op:manualOp,reason:manualReason,importedAt:control.data.importedAt});const updated=await loadChassisControl();if(updated.state!=='ready')throw Error(updated.error||'Não foi possível recarregar o controle.');setControl(updated);setManualOp('');setManualVin('');setManualReason('');toast.success(unlink?'Vínculo manual removido.':'Vínculo manual confirmado.');}catch(e){setError((e as Error).message);}finally{setBusy('');}
  }
  async function exportExcel() {
    if (!report || !selected || !control.data || cooisLoading) return;
    const x = await import("xlsx");
    const sheet = x.utils.aoa_to_sheet(bomVinSheet(report, { bomLabel, control: `${control.data.fileName} · importado em ${when(control.data.importedAt)}`, cooisReadAt: when(currentCoois?.data?.readAt || ""), statuses }));
    sheet["!cols"] = [7, 22, 12, 21, 7, 19, 21, 17, 16, 45, 25, 25, 48, 17].map((wch) => ({ wch }));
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
    <section className="shortages panel bom-vin" aria-label="BOM × VIN">
      <div className="warehouse-heading">
        <div>
          <h3>OPs e chassis</h3>
          <details className="bom-vin-criteria"><summary>Critério de vínculo</summary><p>{VIN_LINK_HELP}</p></details>
        </div>
      </div>

      <div className="bom-vin-toolbar">
        <label className="bom-vin-choice">
          <span>BOM</span>
          <select aria-label="BOM do BOM × VIN" value={selected?.id || ""} disabled={!bomsReady || !boms.length} onChange={(event) => onBomChange(event.target.value)}>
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
          {hasOrders && <button type="button" disabled={cooisLoading} onClick={() => { setCoois(null); setCooisAttempt((attempt) => attempt + 1); }}>
            <RefreshCw size={15} className={cooisLoading ? "spin" : undefined} />
            Atualizar COOIS
          </button>}
          <button type="button" disabled={!report?.rows.length || cooisLoading} onClick={() => void exportExcel()}>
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
      ) : !report?.lot && !report?.paired ? (
        <p className="notice" role="alert">
          <TriangleAlert size={16} />{" "}
          {report?.number
            ? `O controle importado em ${when(control.data.importedAt)} não tem o lote ${report.number} desta BOM. Importe o controle atualizado.`
            : "Não achei o número do lote no nome ou na revisão desta BOM (ex.: BOM 1363). Corrija em Corrigir nome/OPs, na aba BOM × OP."}
        </p>
      ) : cooisLoading ? (
        <div className="empty" role="status">
          <RefreshCw className="spin" />
          <h3>Conferindo os modelos das OPs na COOIS…</h3>
        </div>
      ) : (
        <>
          {currentCoois?.data && <p className="bom-vin-source">{`COOIS consultada em ${when(currentCoois.data.readAt)}`}</p>}
          {currentCoois && !currentCoois.data && <p className="notice" role="alert">Não foi possível ler a COOIS. Use Atualizar COOIS para tentar novamente.</p>}
          <div className="bom-vin-totals">
            <article>
              <span>OPs da BOM</span>
              <strong>{count(report.ops)}</strong>
              <small>{bomLabel}</small>
            </article>
            <article>
              <span>VINs vinculados</span>
              <strong>{count(report.paired)}</strong>
              <small>Chassis encontrados para as OPs</small>
            </article>
            <article className="vin-out">
              <span>{factoryOps ? "OPs com saída" : "Chassis com saída"}</span>
              <strong>{count(factoryOps ? factoryOps.filter((row) => row.state === "out").length : report.out)}</strong>
              <small>Saída registrada no controle</small>
            </article>
            <article className="vin-line">
              <span>{factoryOps ? "OPs na linha" : "Chassis na linha"}</span>
              <strong>{count(factoryOps ? factoryOps.filter((row) => row.state === "line").length : report.line)}</strong>
              <small>Entraram e ainda não saíram</small>
            </article>
            <article className="vin-missing">
              <span>OPs sem VIN localizado</span>
              <strong>{count(report.opsWithoutChassis)}</strong>
              <small>{`${count(report.paired)} de ${count(report.ops)} OPs vinculadas`}</small>
            </article>
          </div>
          {report.chassisWithoutOp > 0 && (
            <p className="notice">{`O lote ${report.lot} tem ${count(report.chassis)} chassis e a BOM tem ${count(report.ops)} OPs. Chassis sem OP vinculada: ${count(report.chassisWithoutOp)}.`}</p>
          )}
          {report.opsToReview > 0 && (
            <p className="notice" role="alert">{`${count(report.opsToReview)} OP(s) sem vínculo localizado. O portal usa apenas os VINs presentes no controle do Riese; as datas e o critério dos pares encontrados aparecem na tabela.`}</p>
          )}
          {control.canImport&&currentCoois?.data&&<details className="bom-vin-criteria"><summary>Vincular OP × VIN manualmente (ADM)</summary><p>Confirme somente com evidência. O vínculo manual prevalece sobre a sugestão por data; a data base e a saída física continuam visíveis.</p><div className="actions" style={{flexWrap:'wrap'}}><label>OP SAP <select value={manualOp} onChange={e=>{setManualOp(e.target.value);setManualVin('');setManualReason('');}}><option value="">Selecione a OP</option>{report.rows.filter(row=>row.op&&row.orderModel).map(row=><option key={row.op!} value={row.op!}>{row.op} · {vinDate(row.opDate||'')||'sem data'}{row.chassis?.manualLink?' · confirmado':''}</option>)}</select></label><label>VIN <select value={manualVin} onChange={e=>setManualVin(e.target.value)}><option value="">Selecione o chassi</option>{manualCandidates.map(row=><option key={row.vin} value={row.vin}>{row.vin} · Linha {row.line} · {vinDate(row.exit)||'sem saída'}{row.manualLink?' · manual':''}</option>)}</select></label><label>Motivo / evidência <input value={manualReason} maxLength={300} onChange={e=>setManualReason(e.target.value)} placeholder="Ex.: conferido no SAP"/></label><button type="button" disabled={!!busy||!manualVin||manualReason.trim().length<5} onClick={()=>void saveManual()}>Confirmar vínculo</button><button type="button" disabled={!!busy||!manualCandidates.some(row=>row.vin===manualVin&&row.manualLink)} onClick={()=>void saveManual(true)}>Remover vínculo manual</button></div></details>}
          {report.rows.some(row => row.lotMismatch) && <p className="bom-vin-source">Há OPs desta BOM associadas por data a chassis de outro lote. Confira a coluna Ordem de produção.</p>}
          <div className="bom-vin-subtabs" role="group" aria-label="Visualização VIN × BOM">
            <button type="button" aria-pressed={view === "links"} onClick={() => setView("links")}>Vínculos OP × VIN</button>
            <button type="button" aria-pressed={view === "labels"} onClick={() => setView("labels")}><Tag size={16} /> Etiquetas de chassi</button>
          </div>
          <div className="bom-vin-filters">
            <label className="bom-vin-search search">
              <Search size={15} />
              <input aria-label="Buscar OP ou VIN" placeholder="Buscar OP ou VIN" value={query} onChange={(event) => setQuery(event.target.value)} />
            </label>
            <select aria-label="Situação na linha" value={filter} onChange={(event) => setFilter(event.target.value as Filter)}>
              {FILTERS.map((item) => (
                <option key={item.value} value={item.value}>
                  {item.label}
                </option>
              ))}
            </select>
            <span>{`${count(visible.length)} de ${count(report.rows.length)} linhas`}</span>
          </div>
          {view === "labels" ? <ChassisLabels key={`${selected.id}:${labelVin}`} bom={selected} rows={visible} coois={currentCoois?.data ?? null} initialVin={labelVin} /> : <div className="table-scroll-body bom-vin-table" tabIndex={0} aria-label="Tabela OP × VIN">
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
                {visible.map((row) => (
                  <tr key={row.position} className={`vin-${!row.chassis ? "missing" : row.op ? row.state : "extra"}`}>
                    <td>{row.chassis?.seq ?? "—"}</td>
                    <td translate="no" className="bom-vin-code">{row.chassis?.vin || "—"}</td>
                    <td translate="no">
                      {vinControlModel(row) || "—"}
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
                      <span className={`vin-pill is-${row.state === "waiting" ? "pending" : row.state}`}>{vinSituation(row)}</span>
                    </td>
                    <td>
                      <span className={`vin-pill is-${row.op ? statuses[row.op]?.status || "not_started" : "none"}`}>{vinPortalStatus(row, statuses)}</span>
                    </td>
                    <td className="vin-link-basis">{vinLinkBasis(row) || "—"}</td>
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

