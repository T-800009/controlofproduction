/**
 * BOM × VIN: cada OP da BOM com o chassi (VIN) do controle de produção do Rogério.
 * Usa a OP SAP do controle ou o cruzamento das datas da COOIS com o Riese.
 */
import { bomLotNumber, chassisByOp, lineOrder, lotForBom, sortOps, type ChassisRow } from "./chassis.ts";
import { cooisAliases } from "./coois.ts";
import { number as numericValue, pick, type Row } from "./materials.ts";
import { orderKey } from "./mb51-evidence.ts";
import { OP_STATUS_LABELS, type OpStatuses } from "./op-status.ts";
import { chassisModelCode, chassisFamily, compatibleChassisModel as compatibleModel, modelCodes, pairChassisByDate } from "./chassis-dates.ts";
export { chassisModelCode } from "./chassis-dates.ts";

export const VIN_LINK_HELP = "O portal confere a OP e a versão de produção na COOIS. A coluna Critério indica se o vínculo veio da OP SAP registrada, da sequência do lote ou do cruzamento da data de conclusão da OP com a saída registrada pelo Riese.";

export type VinState = "out" | "line" | "waiting" | "missing";
export const VIN_STATE_LABELS: Record<VinState, string> = {
  out: "Saiu da linha",
  line: "Na linha",
  waiting: "Ainda não entrou na linha",
  missing: "Sem chassi no controle",
};
const REVIEW_LABELS = {
  coois: "Modelo a confirmar na COOIS",
  "coois-conflict": "Modelos divergentes na COOIS",
  "version-conflict": "Versões divergentes na COOIS",
  "bom-version": "Versão de produção diferente da BOM",
  "bom-model": "Modelo da OP incompatível com a BOM",
  "chassis-model": "Modelo do chassi incompatível",
  "chassis-unknown": "Modelo a confirmar no controle de chassi",
  "chassis-lot": "Chassi vinculado a outro lote",
  "vin-unconfirmed": "Vínculo OP × VIN a confirmar",
  "vin-conflict": "OP vinculada a mais de um VIN",
  "date-conflict": "Datas divergentes para a OP na COOIS",
};
type VinReview = keyof typeof REVIEW_LABELS;
export type VinRow = { position: number; op: string | null; chassis: ChassisRow | null; state: VinState; orderModel?: string; review?: VinReview; opDate?: string; linkBasis?: "explicit" | "date" | "sequence" | "lot-sequence"; daysApart?: number | null; lotMismatch?: boolean };
export type BomVinReport = {
  /** Lote do controle (ex.: DWB1363) e o número que veio da BOM (1363). */
  lot: string;
  number: number | null;
  ops: number;
  chassis: number;
  paired: number;
  out: number;
  line: number;
  waiting: number;
  opsWithoutChassis: number;
  opsToReview: number;
  chassisWithoutOp: number;
  factoryLine: string;
  dateBased: boolean;
  rows: VinRow[];
};
type Bom = { name: string; revision: string; model?: string; ops?: string[] };

const bomModelCode = (bom: Bom) => chassisModelCode(bom.model) || chassisModelCode(`${bom.name} ${bom.revision}`);

type CooisIdentity = { model?: string | null; version?: number | null; singleChassis?: boolean };

function cooisIdentities(rows: Row[]) {
  const aliases = cooisAliases();
  const identities = new Map<string, CooisIdentity>();
  for (const row of rows) {
    const op = orderKey(pick(row, aliases.op));
    if (!op) continue;
    const identity = identities.get(op) ?? {};
    const codes = modelCodes(pick(row, aliases.description));
    if (codes.length) {
      identity.model = codes.length === 1 && (identity.model === undefined || identity.model === codes[0]) ? codes[0] : null;
    }
    const version = numericValue(pick(row, aliases.version));
    if (version !== null && Number.isSafeInteger(version) && version > 0) {
      identity.version = identity.version === undefined || identity.version === version ? version : null;
    }
    const quantity = numericValue(pick(row, aliases.orderQuantity));
    if (quantity !== null) identity.singleChassis = quantity === 1 && identity.singleChassis !== false;
    identities.set(op, identity);
  }
  return identities;
}

// Pontos de partida da produção e intervalos de VIN do controle de chassis.
// DWB1587 retoma no VIN 1261 depois de um intervalo ocupado por outro lote.
const PRODUCTION_SEQUENCES = [
  { lot: "DWB1363", model: "BC22S02", line: "2", blocks: [
    { firstOp: 19000003230, lastOp: 19000003241, firstVin: 1136 },
    { firstOp: 19000003648, lastOp: 19000003657, firstVin: 1148 },
  ] },
  { lot: "DWB1587", model: "BC12S01", line: "1", blocks: [
    { firstOp: 19000004031, lastOp: 19000004058, firstVin: 1208 },
    { firstOp: 19000004059, lastOp: 19000004076, firstVin: 1261 },
  ] },
];

function sequenceLinks(run: (typeof PRODUCTION_SEQUENCES)[number], chassis: ChassisRow[]) {
  const expected = new Map<number, string>();
  for (const { firstOp, lastOp, firstVin } of run.blocks) {
    for (let op = firstOp; op <= lastOp; op++) expected.set(firstVin + op - firstOp, String(op));
  }
  const byOp = new Map<string, ChassisRow | null>();
  const reserved = new Set<string>();
  for (const row of chassis) {
    if (row.line !== run.line || !/^[A-Z0-9]{13}\d{4}$/.test(row.vin)) continue;
    const op = expected.get(Number(row.vin.slice(-4)));
    if (!op) continue;
    reserved.add(row.vin);
    byOp.set(op, byOp.has(op) || row.sapOp ? null : row);
  }
  return { byOp, reserved, orders: new Set(expected.values()) };
}

const chassisState = (row: ChassisRow | null): VinState => !row ? "missing" : row.exit ? "out" : row.entry ? "line" : "waiting";

export function bomVinReport(bom: Bom, control: ChassisRow[], coois: Row[]): BomVinReport {
  const { number, lot, chassis } = lotForBom(control, bom);
  const ordered = lineOrder(chassis);
  const sortedOps = sortOps((bom.ops || []).map((op) => String(op).trim()).filter(Boolean));
  const opsByKey = new Map(sortedOps.map((op) => [orderKey(op), op]));
  const ops = [...opsByKey.values()];
  const identities = cooisIdentities(coois);
  const assignments = chassisByOp(control);
  const bomModel = bomModelCode(bom);
  const versionKnown = number !== null && ops.some((op) => identities.get(orderKey(op))?.version === number);
  const run = versionKnown ? PRODUCTION_SEQUENCES.find((item) => item.lot === lot && item.model === bomModel) : undefined;
  const sequence = run ? sequenceLinks(run, chassis) : null;
  const dateOps = ops.filter((op) => {
    const version = identities.get(orderKey(op))?.version;
    return version !== null && (version === undefined || number === null || version === number);
  });
  const dateCandidates = sequence ? control.filter((row) => !sequence.reserved.has(row.vin) || row.sapOp) : control;
  const dated = pairChassisByDate(dateCandidates, coois, { ops: dateOps, lot, sameLot: versionKnown, sequenceOps: sequence?.orders });
  const rows: VinRow[] = [];
  const linked = new Set<string>();
  for (const [index, op] of ops.entries()) {
    const key = orderKey(op);
    const identity = identities.get(key);
    const orderModel = identity?.model;
    const orderVersion = identity?.version;
    const explicit = assignments.get(key);
    const bySequence = explicit === undefined && run && orderModel === run.model && orderVersion === number && identity?.singleChassis
      ? sequence?.byOp.get(key) : undefined;
    const byDate = explicit === undefined ? dated.links.get(key) : undefined;
    const candidate = explicit === undefined ? bySequence ?? byDate?.chassis : explicit;
    const candidateModel = chassisModelCode(candidate?.model);
    let review: VinReview | undefined;
    if (orderModel === null) review = "coois-conflict";
    else if (!orderModel) review = "coois";
    else if (orderVersion === null) review = "version-conflict";
    else if (orderVersion !== undefined && number !== null && orderVersion !== number) review = "bom-version";
    else if (!sequence?.orders.has(key) && explicit === undefined && dated.conflicts.has(key)) review = "date-conflict";
    // A identidade vem da OP e do chassi. Um nome de revisão no cadastro não
    // apaga um par encontrado por data entre modelos compatíveis da mesma família.
    else if (bomModel && !compatibleModel(orderModel, bomModel) && !(byDate && chassisFamily(orderModel) === chassisFamily(bomModel))) review = "bom-model";
    else if (candidate === null) review = "vin-conflict";
    else if (!candidate) review = "vin-unconfirmed";
    else if ((!lot || candidate.lot !== lot) && !byDate) review = "chassis-lot";
    else if (!candidateModel) review = "chassis-unknown";
    else if (!compatibleModel(orderModel, candidateModel)) review = "chassis-model";
    const matched = review ? null : candidate ?? null;
    if (matched) linked.add(matched.vin);
    rows.push({ position: index + 1, op, chassis: matched, state: chassisState(matched), orderModel: orderModel || "", review,
      opDate: dated.dates.get(key) || "", linkBasis: matched ? (bySequence ? "lot-sequence" : byDate?.basis || "explicit") : undefined,
      daysApart: byDate?.daysApart, lotMismatch: !!matched && !!lot && matched.lot !== lot });
  }
  for (const row of ordered) {
    if (linked.has(row.vin)) continue;
    const model = chassisModelCode(row.model);
    const key = orderKey(row.sapOp);
    const review = assignments.get(key) === null ? "vin-conflict"
      : opsByKey.has(key) ? "vin-unconfirmed"
      : !model || !bomModel ? "chassis-unknown"
      : !compatibleModel(bomModel, model) ? "chassis-model" : undefined;
    rows.push({ position: rows.length + 1, op: null, chassis: row, state: chassisState(row), review });
  }
  return {
    lot,
    number,
    ops: ops.length,
    chassis: ordered.length,
    paired: linked.size,
    out: rows.filter((row) => row.state === "out").length,
    line: rows.filter((row) => row.state === "line").length,
    waiting: rows.filter((row) => row.state === "waiting").length,
    opsWithoutChassis: ops.length - linked.size,
    opsToReview: rows.filter((row) => row.op && row.review).length,
    chassisWithoutOp: rows.filter((row) => !row.op && row.chassis).length,
    factoryLine: run && rows.some(row => row.linkBasis === "lot-sequence") ? run.line : "",
    dateBased: rows.some(row => row.linkBasis === "date" || row.linkBasis === "sequence"),
    rows,
  };
}

/** "2026-10-06T15:30" → "06/10/2026 15:30"; "2026-10-07" → "07/10/2026". */
export function vinDate(iso: string) {
  const match = /^(\d{4})-(\d{2})-(\d{2})(?:T(\d{2}:\d{2}))?/.exec(iso || "");
  return match ? `${match[3]}/${match[2]}/${match[1]}${match[4] ? " " + match[4] : ""}` : "";
}

/** Texto da situação de uma linha da tabela (com a data quando houver). */
export function vinSituation(row: VinRow) {
  if (!row.chassis) return row.review ? REVIEW_LABELS[row.review] : "Sem chassi no controle";
  if (row.state === "out") return `Saiu da linha em ${vinDate(row.chassis.exit)}`;
  if (row.state === "line") return `Na linha desde ${vinDate(row.chassis.entry)}`;
  return "Ainda não entrou na linha";
}
export const vinModel = (row: VinRow) => (row.op ? row.orderModel : row.chassis?.model) || "";
export const vinControlModel = (row: VinRow) => row.chassis?.model || vinModel(row);

/** Exibição e Excel seguem o Aux do controle. OPs sem chassi ficam no fim. */
export function vinControlRows(rows: VinRow[]) {
  const sequence = (row: VinRow) => row.chassis?.seq ?? Number.MAX_SAFE_INTEGER;
  return [...rows].sort((a, b) => sequence(a) - sequence(b) || a.position - b.position);
}
/** Status da OP no portal; chassi que sobrou no lote não tem OP nesta BOM. */
export const vinPortalStatus = (row: VinRow, statuses: OpStatuses) => (row.op ? OP_STATUS_LABELS[statuses[row.op]?.status || "not_started"] : "Chassi sem OP nesta BOM");

export function vinLinkBasis(row: VinRow) {
  if (row.linkBasis === "explicit") return "OP SAP do controle";
  if (row.linkBasis === "lot-sequence") return "Sequência do lote";
  if (row.linkBasis === "sequence") return "Sequência após a última saída";
  if (row.linkBasis === "date") return row.daysApart === 0 ? "Mesma data de conclusão" : `Data e ordem de produção (${Math.abs(row.daysApart || 0)} dia(s) de diferença)`;
  return "";
}

export const VIN_CONTROL_COLUMNS = ["Nº", "VIN (chassi)", "Modelo", "Ordem de produção", "Linha", "Entrada na linha", "Saída (data e hora)", "Saída por turno", "OP SAP"];
export const VIN_COLUMNS = [...VIN_CONTROL_COLUMNS, "Situação", "Status no portal", "Data de conclusão da OP", "Critério do vínculo", "Modelo COOIS"];

/** Planilha OP × VIN: informações no topo e uma linha por OP (e por chassi que sobrou). */
export function bomVinSheet(report: BomVinReport, { bomLabel, control, cooisReadAt = "", statuses = {}, generatedAt = new Date() }: { bomLabel: string; control: string; cooisReadAt?: string; statuses?: OpStatuses; generatedAt?: Date }) {
  const info: (string | number)[][] = [
    ["BOM × VIN", bomLabel],
    ["Lote do controle", report.lot || "não encontrado"],
    ["Controle de produção", control],
    ["COOIS", cooisReadAt || "Leitura indisponível"],
    ["Ligação", VIN_LINK_HELP],
    ["Resumo", `${report.ops} OPs · ${report.paired} VINs vinculados · ${report.chassis} chassis no lote · ${report.out} chassis com saída · ${report.line} chassis na linha`],
    ["Gerado em", generatedAt.toLocaleString("pt-BR")],
    [],
    VIN_COLUMNS,
  ];
  const lines = vinControlRows(report.rows).map((row) => [
    row.chassis?.seq ?? "",
    row.chassis?.vin || "—",
    vinControlModel(row),
    row.chassis?.lot || "",
    row.chassis?.line || "",
    vinDate(row.chassis?.entry || ""),
    vinDate(row.chassis?.exitAt || ""),
    vinDate(row.chassis?.exit || ""),
    row.op || "—",
    vinSituation(row),
    vinPortalStatus(row, statuses),
    vinDate(row.opDate || ""),
    vinLinkBasis(row),
    row.orderModel || "",
  ]);
  return [...info, ...lines];
}
