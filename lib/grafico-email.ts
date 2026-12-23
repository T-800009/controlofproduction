import {productionDepot} from './production-depots.ts';
/**
 * E-mail do GRÁFICO para o Warehouse: os gráficos das OPs (status e consumo por
 * classe) como imagens e a lista dos materiais que o Warehouse ainda precisa
 * enviar para o 7000, no mesmo tom formal dos outros e-mails do portal.
 *
 * Os gráficos saem como SVG com fundo branco e todas as OPs da BOM (o gráfico da
 * tela pagina e tem fundo escuro). A tela transforma o SVG em PNG para o e-mail:
 * o Outlook não mostra SVG.
 */
import { PROGRESS_CLASSES, progressLabel, shortOpLabels, type ClassProgress, type OpProgress } from "./op-progress.ts";
import type { OpStatuses } from "./op-status.ts";
import type { WarehouseItem } from "./warehouse.ts";
import { greeting, renderText, type Block, type FormEmail } from "./form-email.ts";
import { renderReport, type ReportBlock, type ReportCell, type Tone } from "./email-report.ts";
import { exitShort, exitText, type OpChassis } from "./chassis.ts";
import type { Row } from "./materials.ts";
import { graficoKpis, KPI_METHOD, type KpiSource } from "./grafico-kpis.ts";
import type { ScrapOrderItem, ScrapOrders, ScrapState } from "./scrap-orders.ts";
import type { OrderItem, OrderSituation } from "./order-situation.ts";

export type ChartId = "status" | "consumo";
export type ChartSvg = { id: ChartId; title: string; alt: string; svg: string; width: number; height: number; file: string };
export type ChartImage = { id: ChartId; title: string; alt: string; src: string; width: number; height: number };

/** Largura do gráfico no e-mail (px). O PNG sai com o dobro, para ficar nítido. */
export const CHART_WIDTH = 720;
/** Até quantos materiais vão listados no corpo (o resto está na planilha). */
export const EMAIL_MATERIALS = 40;

const COLORS: Record<string, string> = { A: "#346775", B: "#d4aa39", C: "#dea077" };
const STATUS = {
  complete: { fill: "#2f9e6e", stroke: "#2f9e6e", text: "#ffffff", label: "Concluída" },
  waiting: { fill: "#fbefd0", stroke: "#d9a520", text: "#7a5600", label: "Aguardando Warehouse" },
  not_started: { fill: "#ffffff", stroke: "#c95f66", text: "#a8424a", label: "Não iniciada" },
} as const;
const FONT = "'Segoe UI', Arial, Helvetica, sans-serif";
const INK = "#1f2937",
  MUTED = "#6b7280",
  GRID = "#e5e7eb";

const esc = (value: unknown) => String(value ?? "").replace(/[&<>"']/g, (char) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[char]!);
const num = (value: number) => value.toLocaleString("pt-BR", { maximumFractionDigits: 3 });
const count = (value: number) => value.toLocaleString("pt-BR");
/** Largura aproximada de um texto (para posicionar a legenda sem medir no navegador). */
const textWidth = (text: string, size: number) => text.length * size * 0.62;
const stateOf = (statuses: OpStatuses, op: string) => statuses[op]?.status || "not_started";

/** Linhas equilibradas: 17 OPs com no máximo 12 por linha → 9 + 8. */
function layout(total: number, max: number) {
  const rows = Math.max(1, Math.ceil(total / max));
  return { rows, perRow: Math.max(1, Math.ceil(total / rows)) };
}

function legend(items: { color: string; stroke?: string; dashed?: boolean; text: string }[], x: number, y: number) {
  let left = x;
  return items
    .map((item) => {
      const out = `<rect x="${left}" y="${y - 9}" width="11" height="11" rx="2" fill="${item.color}" stroke="${item.stroke || item.color}"${item.dashed ? ' stroke-dasharray="2 2"' : ""}/><text x="${left + 16}" y="${y}" font-size="12" fill="${INK}">${esc(item.text)}</text>`;
      left += 16 + textWidth(item.text, 12) + 22;
      return out;
    })
    .join("");
}

function svgDocument(width: number, height: number, label: string, body: string) {
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}" font-family="${esc(FONT)}" role="img" aria-label="${esc(label)}"><rect width="${width}" height="${height}" fill="#ffffff"/>${body}</svg>`;
}

/** OPs que vão no e-mail: só as que a equipe já marcou (aguardando Warehouse ou concluída). */
export function emailScope(summary: OpProgress[], statuses: OpStatuses) {
  const included = summary.filter((item) => stateOf(statuses, item.op) !== "not_started");
  return { included, skipped: summary.length - included.length };
}

/** Status das OPs (marcação da equipe): verde concluída, amarela aguardando o Warehouse, vermelha não iniciada.
 * Com `dates` (controle de produção), a saída da linha vai embaixo de cada OP. */
export function statusChart(summary: OpProgress[], statuses: OpStatuses, bomLabel: string, dates?: Map<string, string>): ChartSvg {
  const ops = summary.map((item) => item.op);
  const labels = shortOpLabels(ops);
  const totals = { complete: 0, waiting: 0, not_started: 0 };
  for (const op of ops) totals[stateOf(statuses, op)]++;
  const withDates = !!dates && dates.size > 0;
  const { rows, perRow } = layout(ops.length, 16);
  const left = 20,
    top = 66,
    rowHeight = withDates ? 110 : 96,
    slot = (CHART_WIDTH - left * 2) / perRow;
  const height = top + rows * rowHeight + 26;
  const tiles = ops
    .map((op, index) => {
      const row = Math.floor(index / perRow),
        col = index % perRow;
      const x = left + col * slot + slot / 2,
        y = top + row * rowHeight;
      const state = stateOf(statuses, op),
        style = STATUS[state];
      const w = Math.min(44, slot - 8);
      const inner = state === "complete" ? `<text x="${x}" y="${y + 37}" text-anchor="middle" font-size="22" font-weight="700" fill="${style.text}">✓</text>` : `<text x="${x}" y="${y + 34}" text-anchor="middle" font-size="10" font-weight="600" fill="${style.text}">${state === "waiting" ? "Espera" : "Aberta"}</text>`;
      return (
        `<g><title>OP ${esc(op)}: ${esc(style.label)}</title>` +
        `<rect x="${x - w / 2}" y="${y}" width="${w}" height="56" rx="6" fill="${style.fill}" stroke="${style.stroke}" stroke-width="1.5"${state === "not_started" ? ' stroke-dasharray="4 3"' : ""}/>` +
        inner +
        `<text x="${x}" y="${y + 74}" text-anchor="middle" font-size="11" font-weight="600" fill="${INK}">${esc(labels.get(op))}</text>` +
        (withDates ? `<text x="${x}" y="${y + 88}" text-anchor="middle" font-size="9.5" fill="${MUTED}">${esc(dates!.get(op) || "—")}</text>` : "") +
        `</g>`
      );
    })
    .join("");
  const body =
    `<text x="${left}" y="26" font-size="15" font-weight="700" fill="${INK}">Status das OPs · ${esc(bomLabel)}</text>` +
    legend(
      [
        { color: STATUS.complete.fill, text: `Concluída (${totals.complete})` },
        { color: STATUS.waiting.fill, stroke: STATUS.waiting.stroke, text: `Aguardando Warehouse (${totals.waiting})` },
        ...(totals.not_started ? [{ color: STATUS.not_started.fill, stroke: STATUS.not_started.stroke, dashed: true, text: `Não iniciada (${totals.not_started})` }] : []),
      ],
      left,
      50,
    ) +
    tiles +
    `<text x="${CHART_WIDTH / 2}" y="${height - 9}" text-anchor="middle" font-size="10.5" fill="${MUTED}">${withDates ? "Final da OP · embaixo, a saída da linha (controle de produção) · linha = ainda na linha" : "Final da OP · status registrado pela equipe no portal"}</text>`;
  const alt = `Status das ${ops.length} OPs: ${totals.complete} concluídas, ${totals.waiting} aguardando Warehouse${totals.not_started ? `, ${totals.not_started} não iniciadas` : ""}`;
  return { id: "status", title: "Status das OPs", alt, svg: svgDocument(CHART_WIDTH, height, alt, body), width: CHART_WIDTH, height, file: "Status das OPs.png" };
}

/** Percentual de materiais da BOM atendidos (MB51 + SCRAP) por OP e classe, como o "Consumo por classe" da tela. */
export function consumoChart(summary: OpProgress[], statuses: OpStatuses, bomLabel: string): ChartSvg {
  const labels = shortOpLabels(summary.map((item) => item.op));
  const { rows, perRow } = layout(summary.length, 12);
  // 34 px acima de cada linha para os percentuais (texto em pé sobre as barras)
  const left = 44,
    right = 14,
    pctSpace = 34,
    top = 76 + pctSpace,
    plot = 140,
    rowHeight = plot + 52 + pctSpace,
    slot = (CHART_WIDTH - left - right) / perRow;
  const bar = Math.max(6, Math.min(16, (slot - 12) / 3)),
    gap = Math.min(4, bar / 4);
  // a última linha não precisa do espaço dos percentuais da linha seguinte; 22 px de rodapé
  const height = top + rows * rowHeight - pctSpace + 22;
  let body =
    `<text x="20" y="26" font-size="15" font-weight="700" fill="${INK}">Materiais atendidos por OP e classe · ${esc(bomLabel)}</text>` +
    `<text x="20" y="45" font-size="11" fill="${MUTED}">% de materiais da BOM atendidos pela MB51 + SCRAP ou marcados OK</text>` +
    legend(
      PROGRESS_CLASSES.map((name) => ({ color: COLORS[name], text: `Classe ${name}` })),
      20,
      68,
    );
  for (let row = 0; row < rows; row++) {
    const base = top + row * rowHeight + plot;
    for (const tick of [0, 25, 50, 75, 100]) {
      const y = base - (plot * tick) / 100;
      body += `<line x1="${left}" x2="${CHART_WIDTH - right}" y1="${y}" y2="${y}" stroke="${GRID}"${tick ? ' stroke-dasharray="3 4"' : ""}/>`;
      if (tick % 50 === 0) body += `<text x="${left - 8}" y="${y + 4}" text-anchor="end" font-size="10" fill="${MUTED}">${tick}%</text>`;
    }
    summary.slice(row * perRow, (row + 1) * perRow).forEach((item, col) => {
      const x = left + col * slot + slot / 2;
      PROGRESS_CLASSES.forEach((name, i) => {
        const group: ClassProgress = item.classes[name];
        const value = group.percent ?? 0,
          h = (plot * value) / 100,
          bx = x + (i - 1) * (bar + gap) - bar / 2,
          y = base - Math.max(h, 2);
        body += `<rect x="${bx}" y="${y}" width="${bar}" height="${Math.max(h, 2)}" fill="${group.percent !== null ? COLORS[name] : "#cbd2d9"}"${group.percent === null ? ' opacity="0.6"' : ""}><title>OP ${esc(item.op)} · Classe ${name}: ${esc(progressLabel(group))}</title></rect>`;
        body += `<text transform="translate(${bx + bar / 2 + 3.5},${y - 4}) rotate(-90)" font-size="9.5" fill="#374151">${esc(progressLabel(group))}</text>`;
      });
      const state = stateOf(statuses, item.op);
      const note = state === "complete" ? "Concluída*" : item.complete ? "BOM atendida" : item.review > 0 ? "Conferir" : "";
      body += `<text x="${x}" y="${base + 18}" text-anchor="middle" font-size="11" font-weight="600" fill="${INK}">${esc(labels.get(item.op))}</text>`;
      if (note) body += `<text x="${x}" y="${base + 32}" text-anchor="middle" font-size="9.5" fill="${state === "complete" ? "#267854" : MUTED}">${esc(note)}</text>`;
    });
  }
  body += `<text x="${CHART_WIDTH / 2}" y="${height - 8}" text-anchor="middle" font-size="10.5" fill="${MUTED}">Final da OP · * Concluída = status da equipe · itens OK contam como atendidos · — = sem dados</text>`;
  const alt = `Percentual de materiais atendidos por classe em ${summary.length} OPs`;
  return { id: "consumo", title: "Materiais atendidos por OP e classe", alt, svg: svgDocument(CHART_WIDTH, height, alt, body), width: CHART_WIDTH, height, file: "Consumo por classe.png" };
}

/** Datas curtas embaixo das OPs no gráfico de status (saída da linha). */
export const chartDates = (byOp: Map<string, OpChassis>) => new Map([...byOp].map(([op, row]) => [op, exitShort(row)]));

/* ------------------------------------------------------------------------ */
/* Conteúdo                                                                  */
/* ------------------------------------------------------------------------ */

/** Materiais que o Warehouse precisa mandar: o que o 7000 não cobre. Classe A primeiro. */
export function materialsToSend(items: WarehouseItem[]) {
  const rank = (item: WarehouseItem) => Math.min(...item.classes.map((cls) => ({ A: 0, B: 1, C: 2 })[cls] ?? 3), 3);
  return items.filter((item) => item.request !== null && item.request > 0).sort((a, b) => rank(a) - rank(b) || a.material.localeCompare(b.material));
}

export function classTotals(summary: OpProgress[]) {
  return PROGRESS_CLASSES.map((name) => {
    const total: ClassProgress = { total: 0, done: 0, pending: 0, review: 0, percent: null };
    for (const item of summary) for (const field of ["total", "done", "pending", "review"] as const) total[field] += item.classes[name][field];
    total.percent = total.total && total.review !== total.total ? (total.done / total.total) * 100 : null;
    return { name, ...total };
  });
}

const situation = (item: WarehouseItem) =>
  item.state === "short"
    ? `Reposição: ${item.uncovered === 1 ? "falta" : "faltam"} ${num(item.uncovered ?? 0)} ${item.unit} além do 2000`
    : item.state === "transfer"
      ? "Transferir do 2000"
      : "Conferir o saldo do 2000";
const opList = (ops: string[], labels: Map<string, string>) => {
  const names = ops.map((op) => labels.get(op) || op);
  return names.length > 4 ? `${names.slice(0, 4).join(", ")} +${names.length - 4}` : names.join(", ");
};
/** OPs em faixas para a tabela do HTML: 5007, 5008, 5009, 5010 → "5007 a 5010"; 5007, 5009 → "5007, 5009".
 * Mais de 4 faixas: as 4 primeiras e "+N" com as OPs que sobram. */
export function opRanges(ops: string[], labels: Map<string, string>) {
  const unique = [...new Set(ops)];
  if (!unique.every((op) => /^\d+$/.test(op))) return opList(ops, labels);
  const sorted = unique.sort((a, b) => Number(a) - Number(b));
  const name = (op: string) => labels.get(op) || op;
  const parts: { text: string; size: number }[] = [];
  for (let i = 0; i < sorted.length; ) {
    let j = i;
    while (j + 1 < sorted.length && Number(sorted[j + 1]) === Number(sorted[j]) + 1) j++;
    const size = j - i + 1;
    // Espaço que não quebra: a faixa fica inteira na mesma linha da tabela.
    parts.push({ text: size >= 3 ? `${name(sorted[i])}\u00a0a\u00a0${name(sorted[j])}` : sorted.slice(i, j + 1).map(name).join(", "), size });
    i = j + 1;
  }
  const shown = parts.slice(0, 4),
    rest = sorted.length - shown.reduce((sum, part) => sum + part.size, 0);
  return shown.map((part) => part.text).join(", ") + (rest > 0 ? ` +${rest}` : "");
}
const stamp = (value?: string) => (value && Number.isFinite(Date.parse(value)) ? new Date(value).toLocaleString("pt-BR", { dateStyle: "short", timeStyle: "short" }).replace(", ", " às ") : "");

export type GraficoEmailInput = {
  bom: { name: string; revision: string; updatedAt?: string };
  summary: OpProgress[];
  statuses: OpStatuses;
  /** Itens do resumo do Warehouse (warehouseReport). */
  items: WarehouseItem[];
  /** MB51 lida: sem ela não há consumo por classe nem lista de faltas. */
  consumption: boolean;
  /** Incluir a lista dos materiais a enviar. */
  materials: boolean;
  charts: ChartImage[];
  /** KPIs ativados por padrão, também no texto simples e no mailto. */
  kpis?: boolean;
  /** Linhas consolidadas, para separar conciliação sistêmica e marcações OK. */
  rows?: Row[];
  /** Disponibilidade do Warehouse, independente de incluir a lista no corpo. */
  warehouseReady?: boolean;
  sources?: KpiSource[];
  /** Itens OK e em falta de cada OP pela MB51 (lib/order-situation.ts). */
  situations?: OrderSituation[];
  /** SCRAP das OPs deste e-mail; sem ele a seção não aparece. */
  scrap?: ScrapOrders;
  /** Nome da planilha anexada (se houver). */
  attachment?: string;
  sender?: string;
  link?: string;
  now?: Date;
  /** OPs não iniciadas que ficaram de fora (emailScope). */
  skipped?: number;
  /** Chassi (VI) e datas da linha de cada OP, do controle de produção. */
  chassis?: { lot: string; importedAt: string; byOp: Map<string, OpChassis>; factoryLine?: string; dateBased?: boolean; reviewByOp?: Map<string,string> };
};

const plural = (value: number, one: string, many: string) => `${count(value)} ${value === 1 ? one : many}`;

export function graficoEmail(input: GraficoEmailInput): FormEmail & { toSend: WarehouseItem[] } {
  const { bom, summary, statuses, charts, now = new Date() } = input;
  const depot=productionDepot(bom);
  const bomLabel = `${bom.name} · ${bom.revision}`;
  const ops = summary.map((item) => item.op);
  const labels = shortOpLabels(ops);
  const states = { complete: 0, waiting: 0, not_started: 0 };
  for (const op of ops) states[stateOf(statuses, op)]++;
  const withMaterials = input.materials && input.consumption;
  const toSend = withMaterials ? materialsToSend(input.items) : [];
  const unknownStocks = input.items.filter((item) => item.request === null || item.state === "review").length;
  const metrics = input.kpis === false ? [] : graficoKpis({ ...input, warehouseReady: input.warehouseReady ?? input.materials });
  const sources = metrics.length && input.consumption ? input.sources || [] : [];
  const kpiBlocks: Block[] = metrics.length ? [
    { type: "table", title: "KPIs do acompanhamento", head: ["Indicador", "Resultado", "Critério"], right: [], rows: metrics.map((metric) => [metric.label, metric.value, metric.criterion]), more: KPI_METHOD },
  ] : [];
  const sourceBlocks: Block[] = sources.length ? [
    { type: "table", title: "Fontes e atualização dos KPIs", head: ["Base", "Fonte", "Atualização"], right: [], rows: sources.map((source) => [source.name, source.source || "Não lida", stamp(source.updatedAt) || "Sem data confirmada"]), more: "Escopo: a BOM e as OPs deste e-mail. Os indicadores de estoque consideram somente as OPs aguardando Warehouse." },
  ] : [];
  const date = now.toLocaleDateString("pt-BR");
  const subject = withMaterials
    ? `Acompanhamento das OPs ${bomLabel} – materiais a enviar pelo Warehouse (${date})`
    : `Acompanhamento das OPs ${bomLabel} (${date})`;
  const read = stamp(bom.updatedAt);
  const scoped = input.skipped !== undefined;
  const which = scoped ? `ordens de produção em andamento e concluídas da **${bomLabel}**` : `ordens de produção da **${bomLabel}**`;
  const intro = withMaterials
    ? `Segue o acompanhamento das ${which}${read ? `, com a MB51 consultada em **${read}**` : ""}, e a lista dos materiais que ainda precisam ser enviados pelo Warehouse para a produção (depósito ${depot}).`
    : `Segue o acompanhamento das ${which}${input.consumption && read ? `, com a MB51 consultada em **${read}**` : ""}.`;
  const facts: [string, string][] = [
    [
      "Ordens de produção",
      scoped
        ? `${count(ops.length)} (${plural(states.complete, "concluída", "concluídas")}, ${count(states.waiting)} aguardando Warehouse)${input.skipped ? ` · ${input.skipped === 1 ? "1 não iniciada fica" : `${count(input.skipped)} não iniciadas ficam`} de fora` : ""}`
        : `${count(ops.length)} (${count(states.complete)} concluídas, ${count(states.waiting)} aguardando Warehouse, ${count(states.not_started)} não iniciadas)`,
    ],
  ];
  const chassis = input.chassis && input.chassis.byOp.size ? input.chassis : null;
  if (chassis) facts.push(["Chassi e saída da linha", `lote ${chassis.lot} · controle de produção de ${stamp(chassis.importedAt) || "—"}`]);
  if (input.consumption)
    for (const cls of classTotals(summary))
      if (cls.total) facts.push([`Classe ${cls.name}`, `${progressLabel(cls)} dos materiais atendidos (${count(cls.done)} de ${count(cls.total)}; ${count(cls.pending)} com diferença)`]);
  if (withMaterials) {
    const transfer = toSend.filter((item) => item.state === "transfer").length,
      short = toSend.filter((item) => item.state === "short").length,
      review = toSend.filter((item) => item.state === "review").length;
    const parts = [transfer && `${count(transfer)} com saldo no 2000 para transferir`, short && `${count(short)} ${short === 1 ? "precisa" : "precisam"} de reposição`, review && `${count(review)} com o saldo do 2000 a conferir`].filter(Boolean);
    facts.push(["Materiais a enviar", toSend.length ? `${count(toSend.length)}${parts.length ? ` (${parts.join("; ")})` : ""}` : unknownStocks ? "envio ainda não confirmado" : "nenhum"]);
    if (unknownStocks) facts.push(["Saldos a conferir", count(unknownStocks) + " grupos material + unidade"]);
  }
  const imageBlocks: Block[] = charts.map((chart) => ({ type: "image", title: chart.title, heading: false, src: chart.src, alt: chart.alt, width: chart.width, height: chart.height }));
  // OP → chassi (VI) e saída da linha, logo depois do gráfico de status.
  if (chassis) {
    const table: Block = {
      type: "table",
      title: "Chassi e saída da linha de cada OP",
      head: ["OP", "Chassi (VI)", "Saída da linha", "Status"],
      right: [],
      nowrap: [0, 1],
      prefix: ["OP ", "chassi ", "saída: ", ""],
      rows: ops.map((op) => {
        const row = chassis.byOp.get(op);
        return [op, row?.vin || "—", row?exitText(row)+(row.manualLink?' · vínculo manual confirmado':''):(chassis.reviewByOp?.get(op)||exitText(row)), STATUS[stateOf(statuses, op)].label];
      }),
      more: chassisLinkNote(chassis),
    };
    const at = charts.findIndex((chart) => chart.id === "status");
    imageBlocks.splice(at >= 0 ? at + 1 : 0, 0, table);
  }
  const extra = toSend.length - EMAIL_MATERIALS;
  const table: Block[] =
    withMaterials && toSend.length
      ? [
          {
            type: "table",
            title: "Materiais a enviar pelo Warehouse",
            head: ["Material", "Descrição", "Classe", "Enviar", "Saldo 2000", "Situação", "OPs"],
            right: [3, 4],
            nowrap: [0],
            prefix: ["", "", "Classe ", "enviar ", "saldo 2000: ", "", "OPs "],
            rows: toSend.slice(0, EMAIL_MATERIALS).map((item) => [
              item.material,
              item.description || "—",
              item.classes.join("/") || "—",
              `${num(item.request!)} ${item.unit}`,
              item.s2000 === null ? "—" : `${num(item.s2000)} ${item.unit}`,
              situation(item),
              opList(item.ops, labels),
            ]),
            more:
              extra > 0
                ? `… e mais ${count(extra)} ${extra === 1 ? "material" : "materiais"}. ${input.attachment ? "A lista completa, com as quantidades por OP, está na planilha em anexo." : "A lista completa está na aba WAREHOUSE do portal."}`
                : input.attachment
                  ? "As quantidades por OP estão na planilha em anexo."
                  : "",
          },
        ]
      : [];
  const transfer = toSend.some((item) => item.state === "transfer" || item.state === "review"),
    short = toSend.some((item) => item.state === "short");
  const request: Block[] = withMaterials
    ? [
        {
          type: "p",
          text: !toSend.length && unknownStocks
            ? "Há " + count(unknownStocks) + " grupos de material e unidade com saldo a conferir. É necessário confirmar esses saldos antes de concluir se há materiais a solicitar ao Warehouse."
            : !toSend.length
            ? `No momento não há materiais pendentes de envio pelo Warehouse nesta BOM: o saldo do ${depot} cobre as diferenças de consumo das OPs ${scoped ? "aguardando Warehouse" : "abertas"}.`
            : transfer && short
              ? `Solicito, por gentileza, a transferência do depósito 2000 para o ${depot} dos materiais com saldo e, para os itens sem saldo suficiente, o retorno com a previsão de reposição.`
              : short
                ? "Solicito, por gentileza, o retorno com a previsão de reposição dos materiais listados, que não têm saldo suficiente no depósito 2000."
                : `Solicito, por gentileza, a transferência dos materiais listados do depósito 2000 para o ${depot}.`,
        },
      ]
    : [];
  const ending: Block[] = [
    ...request,
    { type: "p", text: "Agradeço desde já e fico à disposição para qualquer esclarecimento." },
    { type: "closing", sender: (input.sender || "").trim() },
  ];
  const opening: Block[] = [
    { type: "p", text: `Prezados, ${greeting(now)}.` },
    { type: "p", text: intro },
    { type: "facts", title: "Resumo", rows: facts },
  ];
  const link: Block[] = input.link ? [{ type: "link", text: "O acompanhamento também pode ser consultado no portal Controle de Produção:", href: input.link }] : [];
  const orderBlocks: Block[] = !input.situations?.length ? [] : [
    {
      type: "table",
      title: "Itens OK e em falta de cada OP (MB51)",
      head: ["OP", "Situação", "OK", "Em falta", "Conferir", "O que falta"],
      right: [2, 3, 4],
      nowrap: [0],
      prefix: ["OP ", "", "OK: ", "em falta: ", "conferir: ", ""],
      rows: input.situations.map((item) => [item.op, orderState(item).text, count(item.ok), count(item.missing.length), count(item.review), orderMissing(item, "; ", !!input.attachment) || "—"]),
      more: "",
    },
  ];
  const scrapBlocks: Block[] = !input.scrap || !input.consumption ? [] : input.scrap.items.length ? [
    {
      type: "table",
      title: "SCRAP das OPs",
      head: ["Material", "Descrição", "OP", "Saída do 1500", "SCRAP FORM", "BOM e consumo", "Situação"],
      right: [],
      nowrap: [0, 2],
      prefix: ["", "", "OP ", "1500: ", "SCRAP FORM: ", "", ""],
      rows: input.scrap.items.slice(0, EMAIL_SCRAP).map((item) => [item.material, item.description || "—", item.op, scrapPosted(item), scrapForm(item, ", "), scrapBalance(item, ", "), item.label]),
      more: scrapMore(input.scrap),
    },
  ] : [{ type: "p", text: `SCRAP das OPs: ${scrapNone(input.scrap)}` }];
  const blocks: Block[] = [...opening, ...kpiBlocks, ...imageBlocks, ...table, ...orderBlocks, ...scrapBlocks, ...sourceBlocks, ...link, ...ending];
  // mailto tem limite de tamanho: sem gráficos e sem a tabela.
  const short_: Block[] = [
    ...opening,
    ...(metrics.length ? [{ type: "facts" as const, title: "KPIs do acompanhamento", rows: metrics.map((metric): [string, string] => [metric.label, metric.value]) }] : []),
    { type: "p", text: input.attachment ? "A lista dos materiais, com as quantidades por OP, segue na planilha em anexo." : "A lista dos materiais está na aba WAREHOUSE do portal." },
    ...link,
    ...ending,
  ];
  const html = renderReport(reportBlocks({ ...input, bomLabel, ops, labels, states, withMaterials, toSend, read, scoped, intro, request: request[0]?.type === "p" ? request[0].text : "", chassis, now }));
  return { subject, text: renderText(blocks), html, short: renderText(short_), toSend };
}

/* ------------------------------------------------------------------------ */
/* HTML em formato de relatório (lib/email-report.ts)                        */
/* ------------------------------------------------------------------------ */

const STATUS_TONE: Record<keyof typeof STATUS, Tone> = { complete: "green", waiting: "amber", not_started: "gray" };
/** Selo curto da situação; o detalhe (quanto falta) vai na coluna do saldo do 2000. */
const situationPill = (item: WarehouseItem): ReportCell =>
  item.state === "short" ? { text: "Reposição", tone: "red" } : item.state === "transfer" ? { text: "Transferir do 2000", tone: "blue" } : { text: "Conferir saldo do 2000", tone: "amber" };

/** Até quantos materiais em falta aparecem por OP no corpo; todos vão na planilha. */
const ORDER_ITEMS = 5;
const orderState = (item: OrderSituation): { text: string; tone: Tone } =>
  item.divergent ? { text: "Concluída, em aberto na MB51", tone: "red" }
  : item.missing.length ? { text: "Com falta", tone: "amber" }
  : item.review ? { text: "Conferir", tone: "gray" }
  : item.total ? { text: "Completa", tone: "green" }
  : { text: "Sem dados", tone: "gray" };
const missingItem = (item: OrderItem) => `${item.material} ${item.description}`.trim() + `: ${num(item.pending)} ${item.unit}`.trimEnd();
function orderMissing({ missing }: OrderSituation, line: string, sheet: boolean) {
  const extra = missing.length - ORDER_ITEMS;
  return missing.slice(0, ORDER_ITEMS).map(missingItem).join(line) + (extra > 0 ? `${line}e mais ${count(extra)}${sheet ? " na planilha" : ""}` : "");
}
/** Até quantas linhas de SCRAP vão no corpo. */
export const EMAIL_SCRAP = 40;
const SCRAP_TONE: Record<ScrapState, Tone> = { matched: "green", posted: "green", different: "red", "no-form": "amber", "not-posted": "amber", excess: "gray", review: "red" };
const scrapPosted = (item: ScrapOrderItem, line = "") =>
  item.posted === null ? "conferir" : item.posted ? `${num(item.posted)} ${item.unit}`.trim() + (line && item.documents.length ? `${line}Doc. ${item.documents.slice(0, 2).join(", ")}${item.documents.length > 2 ? ` +${item.documents.length - 2}` : ""}` : "") : "—";
const scrapForm = (item: ScrapOrderItem, line: string) =>
  item.formQuantity ? `${num(item.formQuantity)} ${item.unit}`.trim() + `${line}${item.forms.slice(0, 2).join(", ")}${item.forms.length > 2 ? ` +${item.forms.length - 2}` : ""}` : "—";
const scrapBalance = (item: ScrapOrderItem, line: string) =>
  item.required === null
    ? `fora da BOM${item.consumed ? `${line}consumo ${num(item.consumed)}` : ""}`
    : `BOM ${num(item.required)}${line}consumo ${item.consumed === null ? "—" : num(item.consumed)}${item.excess ? `, ${num(item.excess)} a mais` : ""}${item.closesWithScrap ? `${line}só fecha com o SCRAP` : ""}`;
const scrapNone = (scrap: ScrapOrders) => `nada saiu do depósito 1500 para estas OPs${scrap.formsRead ? ", nenhum SCRAP FORM cita essas ordens" : ""} e nenhum consumo passou da BOM.`;
function scrapMore({ items, systematic }: ScrapOrders) {
  const extra = items.length - EMAIL_SCRAP,
    codes = systematic.slice(0, 5).map((item) => item.material).join(", ");
  return [
    extra > 0 ? `… e mais ${plural(extra, "linha", "linhas")}.` : "",
    systematic.length ? `Fora da lista: ${plural(systematic.length, "material passa", "materiais passam")} da BOM na maioria das OPs (${codes}${systematic.length > 5 ? ` e mais ${systematic.length - 5}` : ""}). Isso parece quantidade da BOM, não SCRAP.` : "",
  ].filter(Boolean).join(" ");
}

type ReportInput = Omit<GraficoEmailInput, "chassis"> & {
  bomLabel: string;
  ops: string[];
  labels: Map<string, string>;
  states: { complete: number; waiting: number; not_started: number };
  withMaterials: boolean;
  toSend: WarehouseItem[];
  read: string;
  scoped: boolean;
  intro: string;
  request: string;
  chassis: GraficoEmailInput["chassis"] | null;
  now: Date;
};

function reportBlocks(input: ReportInput): ReportBlock[] {
  const depot=productionDepot(input.bom);
  const { bomLabel, ops, labels, states, withMaterials, toSend, read, scoped, intro, request, chassis, now, charts, summary, statuses } = input;
  const date = now.toLocaleDateString("pt-BR");
  const blocks: ReportBlock[] = [
    { type: "header", eyebrow: "WBYD · CONTROLE DE PRODUÇÃO · BR02", title: withMaterials ? "Acompanhamento das OPs e materiais a enviar" : "Acompanhamento das OPs", subtitle: `${bomLabel} · ${date}` },
    { type: "p", text: `Prezados, ${greeting(now)}.` },
    { type: "p", text: intro },
  ];

  // Indicadores: o que a pessoa precisa saber antes de rolar o e-mail.
  const kpis: Extract<ReportBlock, { type: "kpis" }>["items"] = [
    {
      label: scoped ? "OPs neste e-mail" : "Ordens de produção",
      value: count(ops.length),
      note: scoped ? `${count(states.complete)} concluídas · ${count(states.waiting)} aguardando` : `${count(states.complete)} concluídas · ${count(states.waiting)} aguardando · ${count(states.not_started)} não iniciadas`,
      tone: "blue",
    },
  ];
  const transfer = toSend.filter((item) => item.state === "transfer").length,
    short = toSend.filter((item) => item.state === "short").length,
    review = toSend.filter((item) => item.state === "review").length;
  const unknownStocks = input.items.filter((item) => item.request === null || item.state === "review").length;
  if (withMaterials)
    kpis.push({
      label: "Materiais a enviar",
      value: !toSend.length && unknownStocks ? "—" : count(toSend.length),
      note: toSend.length ? [transfer && `${count(transfer)} transferir`, short && `${count(short)} reposição`, review && `${count(review)} conferir`].filter(Boolean).join(" · ") : unknownStocks ? count(unknownStocks) + " saldos a conferir" : "nada pendente",
      tone: unknownStocks && !toSend.length ? "amber" : !toSend.length ? "green" : short ? "red" : "blue",
    });
  const totals = input.consumption ? classTotals(summary) : [];
  const total = summary.reduce((sum, op) => sum + op.total, 0),
    done = summary.reduce((sum, op) => sum + op.done, 0),
    toReview = summary.reduce((sum, op) => sum + op.review, 0);
  if (input.consumption && total) kpis.push({ label: "Materiais atendidos", value: progressLabel({ total, done, pending: total - done - toReview, review: toReview, percent: (done / total) * 100 }), note: read ? `MB51 de ${read} · inclui itens OK` : `${count(done)} de ${count(total)} · inclui itens OK`, tone: done === total ? "green" : "amber" });
  if (chassis && kpis.length < 4) {
    const out = ops.filter((op) => chassis.byOp.get(op)?.exit).length;
    kpis.push({ label: "Saíram da linha", value: `${count(out)} de ${count(ops.length)}`, note: `lote ${chassis.lot}`, tone: out === ops.length ? "green" : "gray" });
  }
  blocks.push({ type: "kpis", items: kpis });
  if (input.kpis !== false) {
    const metrics = graficoKpis({ ...input, warehouseReady: input.warehouseReady ?? input.materials });
    blocks.push(
      { type: "section", title: "KPIs do acompanhamento", note: "Mesma BOM e mesmas OPs deste e-mail. Conclusão operacional e conciliação sistêmica são apresentadas separadamente." },
      { type: "table", columns: [{ label: "Indicador", bold: true }, { label: "Resultado" }, { label: "Critério de cálculo" }], rows: metrics.map((metric) => [metric.label, metric.value, metric.criterion]), more: KPI_METHOD },
    );
  }
  if (scoped && input.skipped)
    blocks.push({ type: "p", muted: true, text: `OPs: ${input.skipped === 1 ? "1 não iniciada fica" : `${count(input.skipped)} não iniciadas ficam`} de fora deste e-mail; vão só as aguardando Warehouse e as concluídas.` });

  // O pedido em destaque, logo no começo.
  if (withMaterials)
    blocks.push(
      toSend.length
        ? {
            type: "callout",
            tone: short && !transfer && !review ? "red" : "blue",
            title: "O que precisamos do Warehouse",
            text: request,
            items: [
              ...(transfer ? [`**${count(transfer)}** ${transfer === 1 ? "material com saldo" : "materiais com saldo"} no 2000 para transferir ao ${depot}`] : []),
              ...(short ? [`**${count(short)}** ${short === 1 ? "material precisa" : "materiais precisam"} de reposição (sem saldo suficiente no 2000)`] : []),
              ...(review ? [`**${count(review)}** com o saldo do 2000 a conferir`] : []),
              input.attachment ? `As quantidades por OP estão na planilha em anexo (**${input.attachment}**).` : "A lista completa está na aba WAREHOUSE do portal.",
            ],
          }
        : { type: "callout", tone: unknownStocks ? "amber" : "green", title: unknownStocks ? "Confirmar os saldos do Warehouse" : "Nada pendente com o Warehouse", text: request },
    );

  if (withMaterials && toSend.length) {
    const extra = toSend.length - EMAIL_MATERIALS;
    blocks.push(
      { type: "section", title: "Materiais a enviar pelo Warehouse", note: `Classe A primeiro. Enviar = o que o ${depot} não cobre nas OPs aguardando Warehouse.` },
      {
        type: "table",
        columns: [
          { label: "Material", nowrap: true, bold: true },
          { label: "Descrição" },
          { label: "Classe", align: "center", nowrap: true },
          { label: "Enviar", align: "right", nowrap: true, bold: true },
          { label: "Saldo 2000", align: "right", nowrap: true },
          { label: "Situação", pill: true, nowrap: true },
          { label: "OPs" },
        ],
        rows: toSend.slice(0, EMAIL_MATERIALS).map((item) => [
          item.material,
          item.description || "—",
          item.classes.join("/") || "—",
          `${num(item.request!)} ${item.unit}`,
          (item.s2000 === null ? "—" : `${num(item.s2000)} ${item.unit}`) + (item.state === "short" ? `\n${item.uncovered === 1 ? "falta" : "faltam"} ${num(item.uncovered ?? 0)} ${item.unit}` : ""),
          situationPill(item),
          opRanges(item.ops, labels),
        ]),
        more:
          extra > 0
            ? `… e mais ${count(extra)} ${extra === 1 ? "material" : "materiais"}. ${input.attachment ? "A lista completa, com as quantidades por OP, está na planilha em anexo." : "A lista completa está na aba WAREHOUSE do portal."}`
            : "",
      },
    );
  }
  if (totals.some((cls) => cls.total)) {
    blocks.push(
      { type: "section", title: "Materiais atendidos por classe", note: "Materiais da BOM atendidos pela MB51 + SCRAP ou marcados OK, nas OPs deste e-mail." },
      { type: "progress", rows: totals.filter((cls) => cls.total).map((cls) => ({ label: `Classe ${cls.name}`, percent: cls.percent, value: `${progressLabel(cls)} · ${count(cls.done)} de ${count(cls.total)}${cls.pending ? ` · ${count(cls.pending)} com diferença` : ""}`, color: COLORS[cls.name] })) },
    );
  }
  for (const chart of charts) {
    blocks.push({ type: "image", src: chart.src, alt: chart.alt, width: chart.width, height: chart.height });
    // OP → chassi (VI) e saída da linha, logo depois do gráfico de status.
    if (chart.id === "status" && chassis) blocks.push(...chassisBlocks(ops, chassis, statuses));
  }
  if (chassis && !charts.some((chart) => chart.id === "status")) blocks.push(...chassisBlocks(ops, chassis, statuses));
  if (input.situations?.length) {
    const list = input.situations,
      divergent = list.filter((item) => item.divergent).length,
      full = list.filter((item) => item.total && item.ok === item.total).length;
    blocks.push(
      { type: "section", title: "Itens OK e em falta de cada OP", note: `Todos os materiais da BOM contra a MB51 (261 − 262), sem marcação manual. ${count(full)} de ${plural(list.length, "OP está completa", "OPs estão completas")}.${input.attachment ? " A planilha em anexo traz todos os itens, OP por OP." : ""}` },
      ...(divergent ? [{ type: "callout" as const, tone: "red" as const, title: `${plural(divergent, "OP concluída", "OPs concluídas")} com item em aberto na MB51`, text: "A equipe marcou como Concluída, mas o SAP ainda não tem todo o consumo. Confira antes de encerrar a ordem." }] : []),
      {
        type: "table",
        columns: [{ label: "OP", bold: true, nowrap: true }, { label: "OK", align: "right", nowrap: true }, { label: "Em falta", align: "right", nowrap: true }, { label: "Conferir", align: "right", nowrap: true }, { label: "O que falta" }, { label: "Situação", pill: true, nowrap: true }],
        rows: list.map((item) => [item.op, count(item.ok), count(item.missing.length), count(item.review), orderMissing(item, "\n", !!input.attachment) || "—", orderState(item)]),
      },
    );
  }
  if (input.scrap && input.consumption) {
    const { scrap } = input;
    const stock = scrap.stock1500 ? ` Hoje, ${plural(scrap.stock1500, "material desta BOM tem", "materiais desta BOM têm")} saldo no 1500.` : "";
    blocks.push({ type: "section", title: "SCRAP das OPs", note: `Saída do depósito 1500 na MB51 (261 − 262), SCRAP FORM do portal e consumo acima da BOM, por material e OP. Já faz parte do consumo da OP; não é somado de novo.${stock}` });
    if (scrap.items.length)
      blocks.push({
        type: "table",
        columns: [{ label: "Material", bold: true }, { label: "OP", nowrap: true }, { label: "Saída do 1500", nowrap: true }, { label: "SCRAP FORM", nowrap: true }, { label: "BOM e consumo" }, { label: "Situação", pill: true, nowrap: true }],
        rows: scrap.items.slice(0, EMAIL_SCRAP).map((item) => [`${item.material}${item.description ? `\n${item.description}` : ""}`, item.op, scrapPosted(item, "\n"), scrapForm(item, "\n"), scrapBalance(item, "\n"), { text: item.label, tone: SCRAP_TONE[item.state] }]),
        more: scrapMore(scrap),
      });
    else blocks.push({ type: "callout", tone: "green", title: "Nenhum SCRAP nestas OPs", text: scrapNone(scrap)[0].toUpperCase() + scrapNone(scrap).slice(1) + (scrapMore(scrap) ? ` ${scrapMore(scrap)}` : "") });
  }
  if (input.kpis !== false && input.consumption && input.sources?.length) blocks.push(
    { type: "section", title: "Fontes e atualização dos KPIs", note: "Quando cada base foi lida. O estoque considera somente as OPs aguardando Warehouse." },
    { type: "table", columns: [{ label: "Base", bold: true }, { label: "Fonte" }, { label: "Atualização" }], rows: input.sources.map((source) => [source.name, source.source || "Não lida", stamp(source.updatedAt) || "Sem data confirmada"]) },
  );
  if (input.link) blocks.push({ type: "button", text: "Abrir o acompanhamento no portal", href: input.link });
  blocks.push({ type: "p", text: "Agradeço desde já e fico à disposição para qualquer esclarecimento." }, { type: "closing", sender: (input.sender || "").trim() });
  blocks.push({
    type: "footer",
    text: `Preparado no portal Controle de Produção (WBYD) em ${stamp(now.toISOString()) || date}${read ? ` · MB51 consultada em ${read}` : ""}${chassis ? ` · controle de produção de ${stamp(chassis.importedAt) || "—"}` : ""}.`,
  });
  return blocks;
}

const chassisLinkNote = ({ lot, factoryLine, dateBased }: NonNullable<GraficoEmailInput["chassis"]>) => dateBased
  ? `Vínculos OP × VIN por coincidência entre data base da COOIS e saída por turno do Riese; exceções confirmadas manualmente são identificadas. Vínculos não confirmados não são estimados. Lote selecionado: ${lot}.`
  : factoryLine
  ? `Vínculos OP × VIN do lote ${lot} conforme o controle de produção e a sequência da Linha ${factoryLine}.`
  : `Vínculos OP × VIN registrados na coluna OP SAP do controle do lote ${lot}.`;

function chassisBlocks(ops: string[], chassis: NonNullable<GraficoEmailInput["chassis"]>, statuses: OpStatuses): ReportBlock[] {
  return [
    { type: "section", title: "Chassi e saída da linha de cada OP", note: chassisLinkNote(chassis) },
    {
      type: "table",
      columns: [{ label: "OP", nowrap: true, bold: true }, { label: "Chassi (VI)", nowrap: true }, { label: "Saída da linha", nowrap: true }, { label: "Status", pill: true }],
      rows: ops.map((op) => {
        const row = chassis.byOp.get(op),
          state = stateOf(statuses, op);
        return [op, row?.vin || "—", row?exitText(row)+(row.manualLink?' · vínculo manual confirmado':''):(chassis.reviewByOp?.get(op)||exitText(row)), { text: STATUS[state].label, tone: STATUS_TONE[state] }];
      }),
    },
  ];
}

/** "Acompanhamento OPs BC22S02 BOM 1339 08-10-2026 - e-mail.eml" (sem caracteres que o Windows recusa). */
export function graficoFileName(bom: { name: string; revision: string }, now = new Date(), suffix = " - e-mail.eml") {
  const safe = `${bom.name} ${bom.revision}`.replace(/[\\/:*?"<>|·]+/g, " ").replace(/\s+/g, " ").trim();
  return `Acompanhamento OPs ${safe} ${now.toLocaleDateString("pt-BR").replace(/\//g, "-")}${suffix}`;
}


