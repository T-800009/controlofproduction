import { useEffect, useMemo, useRef, useState } from "react";
import { CalendarDays, Copy, Download, Mail, Send, TriangleAlert, Upload } from "lucide-react";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import type { Row } from "@/lib/materials";
import { lotForBom } from "@/lib/chassis";
import { readChassisLabelOrders } from "@/lib/automatic-client";
import { importChassisFile, loadChassisControl, type ControlState } from "./chassis-control";
import { buildEml } from "@/lib/form-email";
import { graficoFileName, type ChartImage } from "@/lib/grafico-email";
import { graficoModel, safeName, WANT_ALL, type GraficoSources, type GraficoWant } from "@/lib/grafico-model";
import { requestJson } from "@/lib/api";
import type { ScrapForm } from "@/lib/scrap-form";
import { graficoWorkbook, readPeople, savePeople, svgDataUrl, svgToPng, XLSX_TYPE } from "./grafico-send";

const count = (value: number) => value.toLocaleString("pt-BR");
const when = (value: string) => (value && Number.isFinite(Date.parse(value)) ? new Date(value).toLocaleString("pt-BR", { dateStyle: "short", timeStyle: "short" }) : "");
type Control = ControlState;
function saveFile(bytes: Uint8Array, name: string, type: string) {
  if (typeof URL.createObjectURL !== "function") return;
  const url = URL.createObjectURL(new Blob([bytes.slice().buffer as ArrayBuffer], { type }));
  const link = document.createElement("a");
  link.href = url;
  link.download = name;
  document.body.appendChild(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 2000);
}

export type GraficoEmailProps = Omit<GraficoSources, "control" | "coois" | "forms">;

/** Janela "Enviar por e-mail" do GRÁFICO (carregada só ao clicar): gráficos das OPs + materiais que o Warehouse precisa enviar. */
export default function GraficoEmailDialog({ data, rows, ops, stocks, statuses, checks, ready, sourceReady, onClose }: GraficoEmailProps & { onClose: () => void }) {
  const [to, setTo] = useState(() => readPeople().to);
  const [cc, setCc] = useState(() => readPeople().cc);
  const [sender, setSender] = useState(() => readPeople().sender);
  const [want, setWant] = useState<GraficoWant>(WANT_ALL);
  const [busy, setBusy] = useState(""),
    [done, setDone] = useState(""),
    [error, setError] = useState("");
  const [control, setControl] = useState<Control>({ state: "loading", canImport: false, data: null });
  const [factoryCoois, setFactoryCoois] = useState<{ bomId: string; rows: Row[] } | null>(null);
  const [forms, setForms] = useState<{ list: ScrapForm[]; readAt: string } | null>(null);
  const fileInput = useRef<HTMLInputElement>(null);
  // O e-mail usa o mesmo cruzamento por data do BOM × VIN.
  useEffect(() => {
    let alive = true;
    void loadChassisControl().then((next) => alive && setControl(next));
    return () => {
      alive = false;
    };
  }, []);
  useEffect(() => {
    let alive = true;
    void readChassisLabelOrders(data.id).then(
      ({ rows }) => { if (alive) setFactoryCoois({ bomId: data.id, rows }); },
      () => { if (alive) setFactoryCoois(null); },
    );
    return () => { alive = false; };
  }, [data.id]);
  // SCRAP FORM do portal: sem eles, a seção mostra só o que está na MB51.
  useEffect(() => {
    let alive = true;
    void requestJson("/api/scrap-forms").then(
      (body: { forms?: ScrapForm[] }) => { if (alive && Array.isArray(body?.forms)) setForms({ list: body.forms, readAt: new Date().toISOString() }); },
      () => {},
    );
    return () => { alive = false; };
  }, []);
  const model = useMemo(
    () => graficoModel({ data, rows, ops, stocks, statuses, checks, ready, sourceReady, control: control.data, coois: factoryCoois?.bomId === data.id ? factoryCoois.rows : null, forms }, want),
    [data, rows, ops, stocks, statuses, checks, ready, sourceReady, control.data, factoryCoois, forms, want],
  );
  const { depot, bomLabel, scope, summary, pending, unknownStocks, situations, scrap, lot, linked, can, use, excel, charts } = model;
  const now = new Date();
  const link = typeof location !== "undefined" ? `${location.origin}/?bom=${encodeURIComponent(data.id)}&modulo=grafico` : "";
  const excelName = model.excelName(now);
  const message = (images: ChartImage[]) => model.message(images, { sender, link, now });
  const preview = useMemo(
    () => message(charts.map((chart) => ({ id: chart.id, title: chart.title, alt: chart.alt, width: chart.width, height: chart.height, src: svgDataUrl(chart.svg) }))),
    [model, sender],
  );
  const states = { complete: 0, waiting: 0 };
  for (const op of ops) {
    const state = statuses[op]?.status;
    if (state === "complete") states.complete++;
    else if (state === "waiting") states.waiting++;
  }

  const remember = () => savePeople({ to, cc, sender });
  const excelBytes = () => graficoWorkbook(model, data, statuses, stocks, rows);
  async function run(label: string, task: () => Promise<string>) {
    setBusy(label);
    setError("");
    setDone("");
    try {
      setDone(await task());
    } catch (e) {
      setError((e as Error).message || "Não foi possível preparar o e-mail.");
    } finally {
      setBusy("");
    }
  }
  /** Rascunho .eml: o Outlook abre como mensagem nova, com os gráficos no corpo e a planilha anexada. */
  const draft = () =>
    run("Preparando o e-mail…", async () => {
      remember();
      const images = await Promise.all(charts.map(async (chart) => ({ chart, bytes: await svgToPng(chart) })));
      const mail = message(images.map(({ chart }) => ({ id: chart.id, title: chart.title, alt: chart.alt, width: chart.width, height: chart.height, src: `cid:grafico-${chart.id}@wbyd` })));
      const eml = buildEml({
        to,
        cc,
        subject: mail.subject,
        text: mail.text,
        html: mail.html,
        images: images.map(({ chart, bytes }) => ({ cid: `grafico-${chart.id}@wbyd`, name: chart.file, bytes, type: "image/png" })),
        attachments: excel ? [{ name: excelName, bytes: await excelBytes(), type: XLSX_TYPE }] : [],
      });
      saveFile(new TextEncoder().encode(eml), graficoFileName(data, now), "message/rfc822");
      return `E-mail pronto baixado. Abra o arquivo: o Outlook mostra a mensagem com ${charts.length ? "os gráficos" : "o texto"}${excel ? " e a planilha anexada" : ""}. Confira e clique em Enviar.`;
    });
  /** Programa de e-mail padrão: texto curto (link de e-mail tem limite); a planilha é baixada para anexar. */
  const email = () =>
    run("Abrindo o e-mail…", async () => {
      remember();
      if (excel) saveFile(await excelBytes(), excelName, XLSX_TYPE);
      const address = (value: string) => encodeURIComponent(value.trim()).replace(/%40/g, "@").replace(/%2C/gi, ",").replace(/%3B/gi, ";");
      window.location.href = `mailto:${address(to)}?${cc.trim() ? `cc=${address(cc)}&` : ""}subject=${encodeURIComponent(preview.subject)}&body=${encodeURIComponent(preview.short)}`;
      return excel ? `Planilha baixada (${excelName}). Anexe-a no e-mail que abriu. Os gráficos vão no E-mail pronto (Outlook).` : "E-mail aberto. Os gráficos vão no E-mail pronto (Outlook).";
    });
  /** Copia formatado (cola bonito no Outlook/Teams), sem os gráficos. */
  const copy = () =>
    run("Copiando…", async () => {
      const mail = message([]);
      if (typeof ClipboardItem === "function" && navigator.clipboard?.write)
        await navigator.clipboard.write([new ClipboardItem({ "text/html": new Blob([mail.html], { type: "text/html" }), "text/plain": new Blob([mail.text], { type: "text/plain" }) })]);
      else await navigator.clipboard.writeText(`${mail.subject}\n\n${mail.text}`);
      return "Texto copiado (sem os gráficos). Cole no e-mail ou no Teams; use Baixar gráficos para anexar as imagens.";
    });
  /** Controle do Rogério (.xlsx): lê a aba de chassis e a coluna opcional OP SAP. */
  const importControl = (file: File) =>
    run("Lendo o controle de produção…", async () => {
      const { control: imported, rows: parsed } = await importChassisFile(file);
      setControl({ state: "ready", canImport: true, data: imported });
      const found = lotForBom(parsed, data);
      return found.lot
        ? `Controle importado: ${count(parsed.length)} chassis. Lote ${found.lot}: ${count(found.chassis.length)} chassis para as ${count(ops.length)} OPs desta BOM.`
        : `Controle importado: ${count(parsed.length)} chassis, mas nenhum do lote desta BOM (${data.revision}).`;
    });
  const pictures = () =>
    run("Gerando as imagens…", async () => {
      for (const chart of charts) saveFile(await svgToPng(chart), `${safeName(bomLabel)} - ${chart.file}`, "image/png");
      return charts.length === 1 ? "Gráfico baixado em PNG." : `${charts.length} gráficos baixados em PNG.`;
    });

  function chassisNote() {
    if (control.state === "loading") return "lendo o controle de produção…";
    if (control.state === "error") return control.error || "não foi possível ler o controle de produção";
    if (!control.data) return control.canImport ? "importe o controle de produção do Rogério (.xlsx)" : "o ADM ainda não importou o controle de produção";
    if (!lot?.lot) return lot?.number ? `o controle de ${when(control.data.importedAt)} não tem o lote ${lot.number} desta BOM` : "não achei o número do lote no nome da BOM";
    return `lote ${lot.lot} · ${count(lot.chassis.length)} chassis · ${count(linked)} de ${count(summary.length)} OPs com chassi · controle de ${when(control.data.importedAt)}`;
  }
  const toggle = (key: keyof typeof want) => (event: React.ChangeEvent<HTMLInputElement>) => setWant((previous) => ({ ...previous, [key]: event.target.checked }));
  const nothing = !charts.length && !use.materials && !use.kpis;
  return (
    <Dialog open onOpenChange={(value) => !value && !busy && onClose()}>
      <DialogContent className="import-dialog scrap-dialog grafico-email-dialog">
        <DialogHeader>
          <DialogTitle>Enviar o acompanhamento por e-mail</DialogTitle>
          <DialogDescription>
            O e-mail já vem escrito, com os KPIs, os critérios de cálculo, os gráficos das OPs e os materiais que o Warehouse ainda precisa enviar para o {depot}. Os destinatários ficam salvos para a próxima vez.
          </DialogDescription>
        </DialogHeader>
        <div className="grafico-email-body">
          {!sourceReady ? (
            <p className="grafico-email-note">
              <TriangleAlert size={15} />
              <span>
                Para incluir o consumo por classe e a lista de faltas, clique em <b>Atualizar dados</b> no topo. Sem isso, vai só o status das OPs.
              </span>
            </p>
          ) : !ready ? (
            <p className="grafico-email-note" role="status">
              <TriangleAlert size={15} />
              <span>Conferindo os saldos do {depot} e do 2000 e as marcações da equipe. A lista de faltas entra assim que terminar.</span>
            </p>
          ) : null}
          {!summary.length && (
            <p className="grafico-email-note" role="status">
              <TriangleAlert size={15} />
              <span>
                Nenhuma OP marcada como <b>Aguardando Warehouse</b> ou <b>Concluída</b>. Só elas vão no e-mail: marque o status das OPs que já começaram.
              </span>
            </p>
          )}
          {control.state === "ready" && summary.length > 0 && !linked && (
            <div className="grafico-email-callout" role="note">
              <CalendarDays size={18} />
              <div>
                <b>Data de cada OP</b>
                <span>
                  {!control.data
                    ? "Importe a planilha do controle de produção para incluir o VIN e a saída das ordens vinculadas pela coluna OP SAP."
                    : lot?.lot
                      ? "Vínculos OP × VIN pendentes neste relatório. Confira as datas da COOIS e o controle do Riese."
                      : lot?.number
                        ? `O controle importado em ${when(control.data.importedAt)} não tem o lote ${lot.number} desta BOM. Importe a versão atual do controle.`
                        : "Não achei o número do lote no nome da BOM (ex.: BOM 1363)."}
                </span>
              </div>
              {control.canImport ? (
                <button type="button" className="primary" disabled={!!busy} onClick={() => fileInput.current?.click()}>
                  <Upload size={15} />
                  Importar controle (.xlsx)
                </button>
              ) : (
                <small>Peça ao ADM para importar o controle de produção.</small>
              )}
            </div>
          )}
          <div className="grafico-email-fields">
            <label className="wide">
              Para (e-mail)
              <input type="email" multiple value={to} placeholder="warehouse@empresa.com; outro@empresa.com" onChange={(e) => setTo(e.target.value)} />
            </label>
            <label>
              Cópia (Cc)
              <input type="email" multiple value={cc} placeholder="opcional" onChange={(e) => setCc(e.target.value)} />
            </label>
            <label>
              Assinar o e-mail como
              <input value={sender} maxLength={80} placeholder="Seu nome" onChange={(e) => setSender(e.target.value)} />
            </label>
          </div>
          <fieldset className="grafico-email-include">
            <legend>O que vai no e-mail</legend>
            <label>
              <input type="checkbox" checked={use.status} disabled={!can.status} onChange={toggle("status")} />
              <span>
                Gráfico do status das OPs
                <small>
                  {count(states.complete)} concluídas · {count(states.waiting)} aguardando Warehouse
                  {scope.skipped === 1 ? " · 1 não iniciada fica de fora" : scope.skipped > 1 ? ` · ${count(scope.skipped)} não iniciadas ficam de fora` : ""}
                </small>
              </span>
            </label>
            <label>
              <input type="checkbox" checked={use.consumo} disabled={!can.consumo} onChange={toggle("consumo")} />
              <span>
                Gráfico de consumo por classe
                <small>{can.consumo ? "% de materiais atendidos por OP (A, B e C)" : "precisa da MB51 atualizada"}</small>
              </span>
            </label>
            <label>
              <input type="checkbox" checked={use.materials} disabled={!can.materials} onChange={toggle("materials")} />
              <span>
                Lista dos materiais a enviar
                <small>{!can.materials ? (sourceReady ? "aguardando os saldos" : "precisa da MB51 atualizada") : pending.length ? `${count(pending.length)} ${pending.length === 1 ? `material que o ${depot} não cobre` : `materiais que o ${depot} não cobre`} · só das OPs aguardando Warehouse` : unknownStocks ? count(unknownStocks) + " saldos a conferir antes de confirmar o envio" : "nenhum material pendente nas OPs aguardando Warehouse"}</small>
              </span>
            </label>
            <label>
              <input type="checkbox" checked={excel} disabled={!use.materials} onChange={toggle("excel")} />
              <span>
                Planilha em anexo
                <small>com as quantidades por OP (a mesma do WAREHOUSE)</small>
              </span>
            </label>
            <label>
              <input type="checkbox" checked={use.orders} disabled={!can.orders} onChange={toggle("orders")} />
              <span>
                Itens OK e em falta de cada OP
                <small>{!can.orders ? "precisa da MB51 atualizada" : `${count(situations.reduce((sum, item) => sum + item.ok, 0))} OK · ${count(situations.reduce((sum, item) => sum + item.missing.length, 0))} em falta, pela MB51`}</small>
              </span>
            </label>
            <label>
              <input type="checkbox" checked={use.scrap} disabled={!can.scrap} onChange={toggle("scrap")} />
              <span>
                SCRAP das OPs
                <small>{!scrap ? "precisa da MB51 atualizada" : scrap.items.length ? `${count(scrap.items.filter((item) => item.posted).length)} do 1500 · ${count(scrap.items.filter((item) => item.formQuantity).length)} em SCRAP FORM · ${count(scrap.items.filter((item) => item.state === "excess").length)} só acima da BOM` : "nenhum nestas OPs"}</small>
              </span>
            </label>
            <label>
              <input type="checkbox" checked={use.chassis} disabled={!can.chassis} onChange={toggle("chassis")} />
              <span>
                Chassi (VI) e data de saída de cada OP
                <small>{chassisNote()}</small>
              </span>
            </label>
            <label>
              <input type="checkbox" checked={use.kpis} disabled={!can.status} onChange={toggle("kpis")} />
              <span>
                KPIs e critérios de cálculo
                <small>conclusão das OPs, atendimento no portal e na MB51/SCRAP, estoque e fontes com data de atualização</small>
              </span>
            </label>
          </fieldset>
          {control.canImport && (
            <div className="grafico-email-control">
              <button type="button" className="text-button" disabled={!!busy} onClick={() => fileInput.current?.click()} title="Planilha do controle de produção com OP SAP na aba Controle de Chassi">
                <Upload size={14} />
                {control.data ? "Atualizar o controle de produção (.xlsx)" : "Importar o controle de produção (.xlsx)"}
              </button>
              <input
                ref={fileInput}
                type="file"
                hidden
                accept=".xlsx,.xlsm,.xls"
                onChange={(event) => {
                  const file = event.target.files?.[0];
                  event.target.value = "";
                  if (file) void importControl(file);
                }}
              />
            </div>
          )}
          <div className="scrap-actions">
            <button className="primary" disabled={!!busy || nothing} onClick={draft} title="Baixa o e-mail pronto (.eml): abre no Outlook com os gráficos no corpo e a planilha anexada">
              <Mail size={16} />
              E-mail pronto (Outlook)
            </button>
            <button disabled={!!busy || nothing} onClick={email} title="Abre o programa de e-mail padrão com um texto curto; a planilha é baixada para anexar">
              <Send size={16} />
              Abrir no e-mail
            </button>
            <button disabled={!!busy || nothing} onClick={copy}>
              <Copy size={16} />
              Copiar texto
            </button>
            <button disabled={!!busy || !charts.length} onClick={pictures}>
              <Download size={16} />
              Baixar gráficos
            </button>
            {busy && <small role="status">{busy}</small>}
          </div>
          {error && (
            <p className="scrap-message error" role="alert">
              <TriangleAlert size={15} />
              <span>{error}</span>
            </p>
          )}
          {done && <p className="scrap-review-note grafico-email-done">{done}</p>}
          <details className="scrap-send-preview grafico-email-preview" open>
            <summary>
              <Mail size={13} />
              <span translate="no">{preview.subject}</span>
            </summary>
            {/* Num iframe: a prévia fica igual ao e-mail, sem o estilo do portal. */}
            <iframe className="scrap-email-preview" title="Prévia do e-mail" sandbox="" srcDoc={`<!DOCTYPE html><html><head><meta charset="utf-8"></head><body style="margin:0;background:#eef2f6">${preview.html}</body></html>`} />
          </details>
        </div>
      </DialogContent>
    </Dialog>
  );
}


