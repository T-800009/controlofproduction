import { useEffect, useMemo, useState } from "react";
import { Download, Pencil, Printer, RotateCcw, Save, Tag } from "lucide-react";
import { toast } from "sonner";
import type { Dataset, Row } from "@/lib/materials";
import type { VinRow } from "@/lib/bom-vin";
import { requestJson } from "@/lib/api";
import { buildChassisLabels, canLabelChassis, chassisLabelsPdf, chassisPartsFromCoois, labelIdentity, LABEL_FORMATS, resolveChassisLabelPart, templateLabelSetting, validChassisPartNumber, CHASSIS_LABEL_HEIGHT, type ChassisLabel, type ChassisLabelSetting, type LabelFormat } from "@/lib/chassis-labels";
import { CHASSIS_LABEL_LOGO } from "@/lib/chassis-label-logo";
import {vinBarcode,VIN_BARCODE_BOX} from "@/lib/vin-barcode";

export function ChassisLabelPreview({ label }: { label: ChassisLabel }) {
  const barcode=useMemo(()=>vinBarcode(label.vin),[label.vin]),box=VIN_BARCODE_BOX,module=box.width/barcode.modules;
  const extra=CHASSIS_LABEL_HEIGHT-440;
  return <svg className="chassis-label-preview" viewBox={`0 0 780 ${CHASSIS_LABEL_HEIGHT}`} role="img" aria-label={`Etiqueta do chassi ${label.vin}`}>
    <rect x=".5" y=".5" width="779" height={CHASSIS_LABEL_HEIGHT-1} fill="white" stroke="#D6DCE2" strokeWidth=".9" />
    <path d="M0 3H780" stroke="#E60012" strokeWidth="6" />
    <image href={`data:image/png;base64,${CHASSIS_LABEL_LOGO}`} x="32" y="31" width="108" height="60.7" />
    <g fill="#111827" fontFamily="Arial, sans-serif">
      <text x="166" y="48" fontSize="12" fontWeight="700" fill="#5B6472">IDENTIFICAÇÃO DE CHASSI</text>
      <text x="164" y="89" fontSize={Math.min(34, 640 / Math.max(label.model.length, 1))} fontWeight="700">{label.model}</text>
      <rect x="624" y="41" width="124" height="34" fill="#F2F4F6" />
      <text x="686" y="64" fontSize="12" fontWeight="700" textAnchor="middle">BOM {label.lot}</text>
      <path d={`M32 117H748 M32 ${385+extra}H748`} fill="none" stroke="#D6DCE2" strokeWidth=".8" />
      <rect x="32" y="141" width="716" height={135+extra} fill="#F2F4F6" />
      <rect x="32" y="141" width="4" height={135+extra} fill="#E60012" />
      <text x="54" y="170" fontSize="11" fontWeight="700" fill="#5B6472">VIN / NÚMERO DE SÉRIE</text>
      <text x="51" y="241" fontSize="58" fontWeight="700" fontFamily="Courier New, monospace">{label.vin}</text>
      <g className="chassis-vin-barcode" role="img" aria-label={`Código de barras do VIN ${label.vin}`} data-vin={label.vin} data-format="CODE128" shapeRendering="crispEdges">
        <rect x={box.x} y={box.y} width={box.width} height={box.height} fill="#FFFFFF"/>
        {barcode.bars.map(bar=><rect key={bar.x} x={box.x+bar.x*module} y={box.y+box.paddingY} width={bar.width*module} height={box.height-box.paddingY*2} fill="#000000"/>)}
      </g>
      <text x="33" y={308+extra} fontSize="11" fontWeight="700" fill="#5B6472">PART NUMBER / P.N.</text>
      <text x="31" y={355+extra} fontSize={label.partNumber ? "44" : "26"} fontWeight="700" fill={label.partNumber ? "#111827" : "#5B6472"}>{label.partNumber || "INFORME O P.N."}</text>
      {label.op && <><path d={`M506 ${297+extra}V${360+extra}`} fill="none" stroke="#D6DCE2" strokeWidth=".8" /><text x="538" y={308+extra} fontSize="10" fontWeight="700" fill="#5B6472">ORDEM DE PRODUÇÃO</text><text x="537" y={350+extra} fontSize="20" fontWeight="700">{label.op}</text></>}
      <text x="32" y={415+extra} fontSize="9" fill="#5B6472">CONTROLE DE PRODUÇÃO</text>
      <text x="748" y={415+extra} fontSize="9" fill="#5B6472" textAnchor="end">BYD BRASIL</text>
    </g>
  </svg>;
}

export default function ChassisLabels({ bom, rows, coois, initialVin = "" }: { bom: Dataset; rows: VinRow[]; coois: { rows: Row[]; readAt: string } | null; initialVin?: string }) {
  const identity = labelIdentity(bom), reference = templateLabelSetting(bom);
  const [saved, setSaved] = useState<ChassisLabelSetting | null>(null);
  const [draft, setDraft] = useState(reference?.partNumber || "");
  const [model, setModel] = useState(identity.model);
  const [canEdit, setCanEdit] = useState(false), [loading, setLoading] = useState(true), [busy, setBusy] = useState(false), [error, setError] = useState("");
  const [format, setFormat] = useState<LabelFormat>("a4-landscape"), [copies, setCopies] = useState(1);
  const parts = useMemo(() => chassisPartsFromCoois(coois?.rows ?? [], bom.ops ?? []), [coois, bom.ops]);
  const sourceNote = coois ? `COOIS: ${Object.values(parts).filter(Boolean).length} OP(s) com P.N. do chassi · leitura ${new Date(coois.readAt).toLocaleString("pt-BR")}.` : "COOIS indisponível para validar OP e VIN.";
  const [overrides, setOverrides] = useState<Record<string, string>>({});
  const eligible = useMemo(() => rows.filter(canLabelChassis), [rows]);
  const [selection, setSelection] = useState<string[]>(() => initialVin ? [initialVin] : eligible[0]?.chassis ? [eligible[0].chassis.vin] : []);
  const [previewVin, setPreviewVin] = useState(initialVin || eligible[0]?.chassis?.vin || "");
  useEffect(() => {
    let alive = true;
    void requestJson("/api/chassis-labels?id=" + encodeURIComponent(bom.id)).then(
      (data) => {
        if (!alive) return;
        setCanEdit(data.canEdit === true); setSaved(data.setting || null);
        setDraft(data.setting?.partNumber || reference?.partNumber || "");
        setModel(data.setting?.model || reference?.model || identity.model);
      },
      (failure) => { if (alive) setError((failure as Error).message); },
    ).finally(() => { if (alive) setLoading(false); });
    return () => { alive = false; };
  }, [bom.id]);
  // O filtro controla a seleção e o PDF. VINs ocultos não entram na impressão.
  const chosen = eligible.filter((row) => selection.includes(row.chassis!.vin));
  const activeSetting = saved || reference;
  const compatible = !!activeSetting && activeSetting.lot === identity.lot && (!identity.model || activeSetting.model === identity.model);
  const dirty = !!activeSetting && (draft !== activeSetting.partNumber || model !== activeSetting.model);
  const partFor = (row: VinRow) => resolveChassisLabelPart(row, { parts, overrides, fallback: compatible ? activeSetting : null, reference: !saved && !!reference });
  const modelFor = (row: VinRow) => row.orderModel || identity.model || (compatible ? activeSetting?.model : "") || "";
  const settingFor = (row: VinRow) => {
    const part = partFor(row), resolvedModel = modelFor(row);
    return validChassisPartNumber(part.partNumber) && resolvedModel && identity.lot ? { model: resolvedModel, lot: identity.lot, partNumber: part.partNumber, updatedAt: "" } : null;
  };
  const ready = !loading && !busy && !!chosen.length && chosen.every((row) => !!settingFor(row));
  const previewRow = eligible.find((row) => row.chassis!.vin === previewVin) || chosen[0] || eligible[0];
  const previewPart = previewRow ? partFor(previewRow) : null;
  const preview = previewRow && previewPart ? { vin: previewRow.chassis!.vin, partNumber: previewPart.partNumber, model: modelFor(previewRow), lot: identity.lot, op: previewRow.op || "" } : null;
  const missing = chosen.filter((row) => !settingFor(row)).length;

  async function save() {
    setBusy(true); setError("");
    try {
      const result = await requestJson("/api/chassis-labels?id=" + encodeURIComponent(bom.id), { partNumber: draft.trim(), model: model.trim(), lot: identity.lot, expectedUpdatedAt: saved?.updatedAt || "" });
      setSaved(result.setting); setDraft(result.setting.partNumber); setModel(result.setting.model);
      toast.success("Part number do chassi salvo para esta BOM.");
    } catch (failure) { setError((failure as Error).message); } finally { setBusy(false); }
  }
  async function generate(open: boolean) {
    if (!ready) return;
    const target = open ? window.open("about:blank", "_blank") : null;
    if (open && !target) { setError("Permita abrir a nova aba de impressão ou use Baixar PDF."); return; }
    if (target) target.opener = null;
    setBusy(true); setError("");
    try {
      const labels = chosen.flatMap((row) => buildChassisLabels([row], settingFor(row)!));
      const bytes = await chassisLabelsPdf(labels, { format, copies });
      const url = URL.createObjectURL(new Blob([bytes as BlobPart], { type: "application/pdf" }));
      if (target) target.location.href = url;
      else { const a = document.createElement("a"); a.href = url; a.download = `Etiquetas_Chassi_BOM_${identity.lot}_${chosen.length === 1 ? chosen[0].chassis!.vin : chosen.length + "_VINs"}.pdf`; a.click(); }
      window.setTimeout(() => URL.revokeObjectURL(url), 300_000);
    } catch (failure) { target?.close(); setError((failure as Error).message); } finally { setBusy(false); }
  }
  return <div className="chassis-labels" aria-label="Etiquetas de chassi">
    <div className="chassis-label-heading"><div><h3><Tag size={20} /> Etiquetas de identificação</h3><p>Confira a prévia, edite o part number e imprima as etiquetas selecionadas.</p></div><span>Preenchimento automático e edição</span></div>
    {error && <p className="notice" role="alert">{error}</p>}
    {loading ? <p role="status">Carregando o cadastro das etiquetas…</p> : <>
      <p className="chassis-label-hint">{sourceNote} O cadastro abaixo atende às OPs sem P.N. na COOIS.</p>
      <details className="chassis-label-fallback" open={missing > 0}>
      <summary>Cadastro para OPs sem part number na COOIS</summary>
      <div className="chassis-label-settings">
        <label>Modelo do chassi<input aria-label="Modelo da etiqueta" value={model} disabled={!canEdit || busy || !!identity.model} maxLength={40} onChange={(e) => setModel(e.target.value.toUpperCase())} /></label>
        <label>P.N. padrão desta BOM (opcional)<input aria-label="Part number padrão da BOM" value={draft} placeholder="00000000-00" disabled={!canEdit || busy} maxLength={11} onChange={(e) => setDraft(e.target.value.trim())} translate="no" /></label>
        {canEdit && <button type="button" disabled={busy || !validChassisPartNumber(draft.trim()) || !model.trim() || !identity.lot || (!!saved && !dirty && compatible)} onClick={() => void save()}><Save size={15} /> Salvar para esta BOM</button>}
      </div>
      </details>
      {missing > 0 && <p className="notice">{missing} VIN(s) selecionado(s) precisam de um P.N. válido. Edite o código da etiqueta abaixo ou use Aplicar aos selecionados após conferir o valor.</p>}
      {!compatible && activeSetting && <p className="notice">O modelo ou lote desta BOM mudou. O administrador deve conferir e salvar novamente o cadastro da etiqueta.</p>}
      {reference && !saved && <p className="chassis-label-hint">P.N. 19006834-00: referência exclusiva da etiqueta BC22S02 (1268) enviada.</p>}
      {dirty && <p className="notice">O P.N. padrão desta BOM tem uma alteração ainda não salva. O campo da etiqueta abaixo define o código que será impresso.</p>}
      <div className="chassis-label-workspace">
        <div className="chassis-label-selection">
          <label className="chassis-label-all"><input type="checkbox" aria-label="Selecionar todos os VINs válidos do filtro" checked={eligible.length > 0 && chosen.length === eligible.length} disabled={!eligible.length || busy} onChange={(e) => setSelection(e.target.checked ? eligible.map((r) => r.chassis!.vin) : [])} />Selecionar todos deste filtro</label>
          <div className="chassis-label-list">
            {eligible.map((row) => <label key={row.chassis!.vin} className={preview?.vin === row.chassis!.vin ? "is-preview" : ""}>
              <input type="checkbox" aria-label={`Selecionar VIN ${row.chassis!.vin}`} checked={selection.includes(row.chassis!.vin)} disabled={busy} onChange={(e) => { setSelection((old) => e.target.checked ? [...old, row.chassis!.vin] : old.filter((vin) => vin !== row.chassis!.vin)); setPreviewVin(row.chassis!.vin); }} />
              <span translate="no"><b>{row.chassis!.vin}</b><small>{row.op ? `OP ${row.op}` : "Sem OP vinculada"}</small></span>
            </label>)}
            {!eligible.length && <p>Nenhum VIN válido neste filtro.</p>}
          </div>
          <p>{chosen.length} VIN(s) selecionado(s){rows.length > eligible.length ? ` · ${rows.length - eligible.length} linha(s) sem VIN válido` : ""}</p>
        </div>
        <div className="chassis-label-sheet">
          <p className="chassis-label-preview-title">PRÉVIA DA ETIQUETA</p>
          {preview && <div className="chassis-label-editor">
            <label><span><Pencil size={14} /> Part number do chassi</span><input aria-label="Part number do chassi" value={preview.partNumber} placeholder="00000000-00" maxLength={11} disabled={busy} translate="no" aria-invalid={!validChassisPartNumber(preview.partNumber)} onChange={(e) => { const value = e.target.value.trim(); const partNumber = /^\d{10}$/.test(value) ? value.slice(0, 8) + "-" + value.slice(8) : value; setOverrides((old) => ({ ...old, [preview.vin]: partNumber })); }} /></label>
            <div className="chassis-label-editor-actions">
              <button type="button" disabled={busy || previewPart?.source !== "manual"} onClick={() => setOverrides((old) => { const next = { ...old }; delete next[preview.vin]; return next; })}><RotateCcw size={13} /> Usar automático</button>
              <button type="button" disabled={busy || chosen.length < 2 || !validChassisPartNumber(preview.partNumber)} onClick={() => { setOverrides((old) => ({ ...old, ...Object.fromEntries(chosen.map((row) => [row.chassis!.vin, preview.partNumber])) })); toast.success(`P.N. aplicado a ${chosen.length} VIN(s) selecionado(s).`); }}>Aplicar aos {chosen.length} selecionados</button>
            </div>
            <p>{previewPart?.source === "manual" ? "P.N. editado para esta impressão. A prévia e o PDF usam o valor informado." : previewPart?.source === "coois" ? "Código preenchido pela COOIS. Pode editar antes de imprimir." : previewPart?.conflict ? "A COOIS tem códigos divergentes para esta OP. Informe o P.N. confirmado." : "Informe ou confira o P.N. desta etiqueta antes de imprimir."}</p>
          </div>}
          {preview ? <ChassisLabelPreview label={preview} /> : <div className="chassis-label-placeholder">A prévia aparece após identificar o part number e selecionar um VIN válido.</div>}
          {preview && <p className="chassis-label-hint">VIN {preview.vin} · {previewPart?.source === "manual" ? "P.N. editado nesta impressão" : previewPart?.source === "coois" ? "P.N. da ordem na COOIS" : saved ? "P.N. do cadastro desta BOM" : previewPart?.source === "reference" ? "P.N. da etiqueta enviada" : "P.N. a preencher"}</p>}
          <div className="chassis-label-print-options">
            <label>Papel<select aria-label="Formato de impressão das etiquetas" value={format} disabled={busy} onChange={(e) => setFormat(e.target.value as LabelFormat)}>{LABEL_FORMATS.map((item) => <option key={item.value} value={item.value}>{item.label}</option>)}</select></label>
            <label>Cópias por VIN<input type="number" aria-label="Cópias por VIN" min={1} max={10} value={copies} disabled={busy} onChange={(e) => setCopies(Number(e.target.value))} /></label>
          </div>
          <div className="chassis-label-print-actions"><button type="button" disabled={!ready || !Number.isInteger(copies) || copies < 1 || copies > 10} onClick={() => void generate(true)}><Printer size={16} /> Abrir para imprimir</button><button type="button" disabled={!ready || !Number.isInteger(copies) || copies < 1 || copies > 10} onClick={() => void generate(false)}><Download size={16} /> Baixar PDF</button></div>
          <p className="chassis-label-hint">Imprima o PDF em tamanho real (100%), com o papel escolhido acima. {chosen.length * (copies || 0)} etiqueta(s) no arquivo.</p>
        </div>
      </div>
    </>}
  </div>;
}

