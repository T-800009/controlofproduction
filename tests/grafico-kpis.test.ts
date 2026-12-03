import { test } from "node:test";
import assert from "node:assert/strict";
import { graficoKpis } from "../lib/grafico-kpis.ts";
import { emailScope, graficoEmail } from "../lib/grafico-email.ts";
import { summarizeOpProgress } from "../lib/op-progress.ts";
import { markOkRows } from "../lib/shortages.ts";
import { manualCheckKey, warehouseReport } from "../lib/warehouse.ts";
import { buildEml } from "../lib/form-email.ts";
import type { Row } from "../lib/materials.ts";
import type { OpStatuses } from "../lib/op-status.ts";

const statuses: OpStatuses = { OP1: { status: "complete", updatedAt: "2026-10-22" }, OP2: { status: "waiting", updatedAt: "2026-10-22" }, OP3: { status: "not_started", updatedAt: "2026-10-22" } };
const row = (op: string, material: string, unit: string, required: number, consumed: number | null): Row => ({
  op, material, unit, classification: unit === "KG" ? "" : "A", required, consumed,
  consumedWithScrap: consumed, pending: consumed === null ? null : Math.max(0, required - consumed),
  completion: consumed === null ? "review" : consumed >= required ? "complete" : "pending",
});
const raw = [
  row("OP1", "A", "PC", 2, 0), row("OP1", "A", "KG", 10, 10), row("OP1", "B", "PC", 1, null),
  row("OP2", "A", "PC", 2, 2), row("OP2", "A", "KG", 10, 5), row("OP2", "B", "PC", 1, null),
  row("OP3", "FORA-DO-ESCOPO", "PC", 1000, 1000),
];
const marked = markOkRows({ rows: raw.filter((r) => r.completion === "pending"), reviewRows: raw.filter((r) => r.completion === "review"), allRows: raw }, { [manualCheckKey(raw[4])]: true }, statuses).allRows;
const summary = emailScope(summarizeOpProgress(marked, ["OP1", "OP2", "OP3"]), statuses).included;
const input = { summary, statuses, items: [], consumption: true, warehouseReady: false, rows: marked };
const value = (metrics: ReturnType<typeof graficoKpis>, label: string) => metrics.find((metric) => metric.label === label)?.value;

test("KPIs separam marcações OK do atendimento sistêmico e mantêm a mesma seleção de OPs e unidades", () => {
  const metrics = graficoKpis(input);
  assert.equal(value(metrics, "OPs concluídas"), "50% (1 de 2)");
  assert.equal(value(metrics, "OPs aguardando Warehouse"), "50% (1 de 2)");
  assert.equal(value(metrics, "Atendimento no portal"), "83,3% (5 de 6)");
  assert.equal(value(metrics, "Atendimento BOM × MB51/SCRAP"), "33,3% (2 de 6)");
  assert.equal(value(metrics, "Itens OK por marcação"), "1 por item · 2 por OP concluída");
  assert.equal(value(metrics, "Conciliação a conferir"), "2");
  assert.equal(marked[0].pending, 2, "a diferença SAP continua registrada");
  assert.equal(marked[4].pending, 5);
});

test("KPIs do estoque usam uma demanda consolidada por material/unidade e mostram reposição parcial e saldo desconhecido", () => {
  const waiting: OpStatuses = { OP1: { status: "waiting", updatedAt: "" }, OP2: { status: "waiting", updatedAt: "" } };
  const rows = [
    { ...row("OP1", "A", "PC", 4, 0), s7000: 3, s2000: 1 },
    { ...row("OP2", "A", "PC", 4, 0), s7000: 3, s2000: 1 },
    { ...row("OP1", "B", "KG", 2, 0), s7000: 2, s2000: 0 },
    { ...row("OP2", "C", "PC", 1, 0), s7000: null, s2000: 6 },
  ];
  const report = warehouseReport(rows, waiting);
  assert.equal(report.items[0].request, 5, "o mesmo saldo 7000 não cobre cada OP novamente");
  const metrics = graficoKpis({ summary: summarizeOpProgress(rows, ["OP1", "OP2"]), statuses: waiting, items: report.items, consumption: true, warehouseReady: true, rows });
  assert.equal(value(metrics, "Cobertura integral no 7000"), "33,3% (1 de 3)");
  assert.equal(value(metrics, "Materiais com saldo para envio"), "1");
  assert.equal(value(metrics, "Materiais para reposição"), "1");
  assert.equal(value(metrics, "Saldos a conferir"), "1");
});

test("base vazia, MB51 ausente e conciliação inteiramente desconhecida não produzem percentuais falsos", () => {
  const empty = graficoKpis({ ...input, summary: [], rows: [] });
  assert.equal(value(empty, "OPs concluídas"), "— (sem base)");
  const unknownRows = [row("OP2", "B", "PC", 1, null)];
  const unknown = graficoKpis({ ...input, summary: summarizeOpProgress(unknownRows, ["OP2"]), rows: unknownRows });
  assert.equal(value(unknown, "Atendimento BOM × MB51/SCRAP"), "— (0 de 1)");
  const missing = graficoKpis({ ...input, consumption: false, warehouseReady: true });
  assert.deepEqual(missing.map((metric) => metric.label), ["OPs concluídas", "OPs aguardando Warehouse"]);
  assert.doesNotMatch(JSON.stringify([empty, unknown, missing]), /NaN|Infinity/);
});

test("KPIs não arredondam atendimento incompleto para 100%", () => {
  const large = summarizeOpProgress([], ["OP2"])[0];
  Object.assign(large, { total: 10000, done: 9999, pending: 1, review: 0 });
  assert.equal(value(graficoKpis({ ...input, summary: [large] }), "Atendimento no portal"), "99,9% (9.999 de 10.000)");
});

const emailInput = {
  ...input, bom: { name: "BC12", revision: "1447" }, materials: false, charts: [], skipped: 1,
  now: new Date("2026-10-22T14:30:00Z"),
  sources: [{ name: "MB51", source: "SAP & conferência", updatedAt: "2026-10-22T13:00:00Z" }, { name: "SCRAP", source: "<fonte>", updatedAt: undefined }],
};
test("KPIs seguem no HTML, no texto, no mailto e no rascunho Outlook, com fontes e critérios", () => {
  const mail = graficoEmail(emailInput);
  for (const content of [mail.html, mail.text, mail.short]) {
    assert.match(content, /KPIs do acompanhamento/);
    assert.match(content, /Atendimento BOM × MB51\/SCRAP/);
    assert.match(content, /33,3% \(2 de 6\)/);
  }
  assert.match(mail.html, /Critério de cálculo/);
  assert.match(mail.text, /Fontes e atualização dos KPIs/);
  assert.match(mail.html, /SAP &amp; conferência/);
  assert.match(mail.html, /&lt;fonte&gt;/);
  assert.match(mail.html, /Sem data confirmada/);
  const eml = buildEml({ to: "pcp@empresa.test", subject: mail.subject, text: mail.text, html: mail.html });
  for (const type of ["text/plain", "text/html"]) {
    const prefix = "Content-Type: " + type + "; charset=\"utf-8\"\r\nContent-Transfer-Encoding: base64\r\n\r\n";
    const body = eml.split(prefix)[1]?.split("\r\n--")[0];
    assert.ok(body, type);
    assert.match(Buffer.from(body.replace(/\s/g, ""), "base64").toString("utf8"), /33,3% \(2 de 6\)/);
  }
});

test("desmarcar KPIs remove a seção e seus critérios de todas as formas de e-mail", () => {
  const mail = graficoEmail({ ...emailInput, kpis: false });
  for (const content of [mail.html, mail.text, mail.short]) {
    assert.doesNotMatch(content, /KPIs do acompanhamento|Atendimento BOM × MB51\/SCRAP|Fontes e atualização dos KPIs/);
  }
});

test("saldo 7000 desconhecido não gera a conclusão de que não há pendências", () => {
  const unknownRows = [{ ...row("OP2", "A", "PC", 2, 0), s7000: null, s2000: 3 }];
  const report = warehouseReport(unknownRows, statuses);
  const mail = graficoEmail({ ...emailInput, items: report.items, materials: true, warehouseReady: true });
  assert.match(mail.text, /envio ainda não confirmado/);
  assert.match(mail.html, /Confirmar os saldos do Warehouse/);
  assert.doesNotMatch(mail.html, /Nada pendente com o Warehouse|nada pendente/);
  assert.doesNotMatch(mail.text, /No momento não há materiais pendentes/);
});
