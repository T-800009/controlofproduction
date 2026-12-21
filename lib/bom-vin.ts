/**
 * BOM × VIN: cada OP da BOM com o chassi (VIN) do controle de produção do Rogério.
 * Usa a OP SAP do controle ou o cruzamento das datas da COOIS com o Riese.
 */
import { chassisByOp, lineOrder, lotForBom, sortOps, type ChassisRow } from "./chassis.ts";
import { cooisAliases } from "./coois.ts";
import { number as numericValue, pick, type Row } from "./materials.ts";
import { orderKey } from "./mb51-evidence.ts";
import { OP_STATUS_LABELS, type OpStatuses } from "./op-status.ts";
import { chassisModelCode, chassisFamily, compatibleChassisModel as compatibleModel, modelCodes, pairChassisByDate, productionDate, type DayCounts } from "./chassis-dates.ts";
export { chassisModelCode } from "./chassis-dates.ts";

export const VIN_LINK_HELP = "O portal confere a OP e a versão de produção na COOIS. O vínculo automático exige a mesma data de conclusão da OP e de saída por turno do Riese, com quantidade de OPs e VINs compatível no dia. A OP SAP registrada no controle é identificada separadamente; datas divergentes bloqueiam o vínculo.";

export type VinState = "out" | "line" | "waiting" | "missing";
export const VIN_STATE_LABELS: Record<VinState, string> = {
  out: "Saiu da linha",
  line: "Na linha",
  waiting: "Ainda não entrou na linha",
  missing: "Sem chassi no controle",
};
export const REVIEW_LABELS = {
  coois: "Modelo a confirmar na COOIS",
  "coois-conflict": "Modelos divergentes na COOIS",
  "version-conflict": "Versões divergentes na COOIS",
  "bom-version": "Versão de produção diferente da BOM",
  "order-quantity": "Quantidade da ordem diferente de um chassi",
  "bom-model": "Modelo da OP incompatível com a BOM",
  "chassis-model": "Modelo do chassi incompatível",
  "chassis-unknown": "Modelo a confirmar no controle de chassi",
  "chassis-lot": "Chassi vinculado a outro lote",
  "vin-unconfirmed": "Vínculo OP × VIN a confirmar",
  "no-exit-date": "Sem chassi livre com saída na data da OP",
  "ambiguous-date": "Chassis e OPs do dia não permitem vínculo seguro",
  "vin-conflict": "OP vinculada a mais de um VIN",
  "date-conflict": "Datas divergentes para a OP na COOIS",
};
export type VinReview = keyof typeof REVIEW_LABELS;
export type VinRow = { position: number; op: string | null; chassis: ChassisRow | null; state: VinState; orderModel?: string; orderVersion?: number; dayCounts?: DayCounts; review?: VinReview; opDate?: string; linkBasis?: "explicit" | "date" | "sequence" | "lot-sequence" | "forecast"; forecast?: boolean; daysApart?: number | null; lotMismatch?: boolean };
export type BomVinReport = {
  /** Lote do controle (ex.: DWB1363) e o número que veio da BOM (1363). */
  lot: string;
  number: number | null;
  ops: number;
  otherVersions: number;
  chassis: number;
  paired: number;
  out: number;
  line: number;
  waiting: number;
  opsWithoutChassis: number;
  opsToReview: number;
  chassisWithoutOp: number;
  /** Pares previstos pelo andamento da linha (não confirmados). */
  forecast: number;
  factoryLine: string;
  dateBased: boolean;
  rows: VinRow[];
};
type Bom = { name: string; revision: string; model?: string; ops?: string[] };

const bomModelCode = (bom: Bom) => chassisModelCode(bom.model) || chassisModelCode(`${bom.name} ${bom.revision}`);

type CooisIdentity = { material?: string | null; model?: string | null; version?: number | null; singleChassis?: boolean };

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
    const material = String(pick(row, aliases.material) || "").replace(/[-\s]/g, "").toUpperCase();
    if (material) identity.material = identity.material === undefined || identity.material === material ? material : null;
    const quantity = numericValue(pick(row, aliases.orderQuantity));
    if (quantity !== null) identity.singleChassis = quantity === 1 && identity.singleChassis !== false;
    identities.set(op, identity);
  }
  return identities;
}

const chassisState = (row: ChassisRow | null): VinState => !row ? "missing" : row.exit ? "out" : row.entry ? "line" : "waiting";

/**
 * options.forecast: completa as OPs livres com os chassis livres pelo andamento
 * da linha (ordem de conclusão da OP × ordem dos chassis). Fica marcado como
 * previsto e não conta como vínculo confirmado.
 */
export function bomVinReport(bom: Bom, control: ChassisRow[], coois: Row[], options: { forecast?: boolean } = {}): BomVinReport {
  const { number, lot, chassis } = lotForBom(control, bom);
  const ordered = lineOrder(chassis);
  const sortedOps = sortOps((bom.ops || []).map((op) => String(op).trim()).filter(Boolean));
  const opsByKey = new Map(sortedOps.map((op) => [orderKey(op), op]));
  const ops = [...opsByKey.values()];
  const aliases = cooisAliases();
  const source = coois.filter(row => opsByKey.has(orderKey(pick(row, aliases.op))));
  const identities = cooisIdentities(source);
  const assignments = chassisByOp(control);
  const bomModel = bomModelCode(bom);
  const versionKnown = number !== null && ops.some((op) => identities.get(orderKey(op))?.version === number);
  const dateOps = ops.filter((op) => {
    const version = identities.get(orderKey(op))?.version;
    return version !== null && (version === undefined || number === null || version === number);
  });
  // A mesma OP pode estar no histórico sem versão e na extração da BOM.
  // Prefira datas da versão expressa apenas para a mesma identidade. Nunca
  // escolha a primeira/última linha entre duas versões ou duas datas válidas.
  const complete = new Set<string>();
  for (const row of source) {
    const key = orderKey(pick(row, aliases.op));
    const id = identities.get(key);
    if (number !== null && id?.version === number && id.model && id.material !== null &&
        id.singleChassis !== false && numericValue(pick(row, aliases.version)) === number &&
        chassisModelCode(pick(row, aliases.description)) === id.model && productionDate(pick(row, aliases.finish))) {
      complete.add(key);
    }
  }
  const datedRows = source.filter(row => !complete.has(orderKey(pick(row, aliases.op))) ||
    String(pick(row, aliases.version) ?? "").trim() !== "");
  const dated = pairChassisByDate(control, datedRows, { ops: dateOps, lot, sameLot: versionKnown });
  const duplicateVins = new Set<string>(), seenVins = new Set<string>();
  for (const row of control) {
    if (seenVins.has(row.vin)) duplicateVins.add(row.vin);
    seenVins.add(row.vin);
  }
  const rows: VinRow[] = [];
  const linked = new Set<string>();
  for (const [index, op] of ops.entries()) {
    const key = orderKey(op);
    const identity = identities.get(key);
    const orderModel = identity?.model;
    const orderVersion = identity?.version;
    const explicit = assignments.get(key);
    const byDate = explicit === undefined ? dated.links.get(key) : undefined;
    const candidate = explicit === undefined ? byDate?.chassis : explicit;
    const candidateModel = chassisModelCode(candidate?.model);
    let review: VinReview | undefined;
    if (orderModel === null) review = "coois-conflict";
    else if (!orderModel) review = "coois";
    else if (orderVersion === null) review = "version-conflict";
    else if (orderVersion !== undefined && number !== null && orderVersion !== number) review = "bom-version";
    else if (identity?.singleChassis === false) review = "order-quantity";
    else if (dated.conflicts.has(key)) review = "date-conflict";
    // A identidade vem da OP e do chassi. Um nome de revisão no cadastro não
    // apaga um par encontrado por data entre modelos compatíveis da mesma família.
    else if (bomModel && !compatibleModel(orderModel, bomModel) && !(byDate && chassisFamily(orderModel) === chassisFamily(bomModel))) review = "bom-model";
    else if (candidate === null || (candidate && duplicateVins.has(candidate.vin))) review = "vin-conflict";
    else if (!candidate) {
      review = !dated.dates.get(key) ? "vin-unconfirmed"
        : dated.dayCounts.get(key)?.chassis ? "ambiguous-date" : "no-exit-date";
    }
    else if ((!lot || candidate.lot !== lot) && !byDate) review = "chassis-lot";
    else if (!candidateModel) review = "chassis-unknown";
    else if (!compatibleModel(orderModel, candidateModel)) review = "chassis-model";
    else if (explicit && !explicit.manualLink && dated.dates.get(key) && productionDate(explicit.exit) && dated.dates.get(key)!==productionDate(explicit.exit)) review = "date-conflict";
    const matched = review ? null : candidate ?? null;
    if (matched) linked.add(matched.vin);
    rows.push({ position: index + 1, op, chassis: matched, state: chassisState(matched), orderModel: orderModel || "", review,
      orderVersion: orderVersion ?? undefined, dayCounts: dated.dayCounts.get(key),
      opDate: dated.dates.get(key) || "", linkBasis: matched ? (byDate?.basis || "explicit") : undefined,
      daysApart: byDate?.daysApart, lotMismatch: !!matched && !!lot && matched.lot !== lot });
  }
  // Previsão pelo andamento da linha: as OPs livres desta BOM (modelo compatível,
  // sem bloqueio de identidade) seguem a ordem de conclusão da OP e a ordem
  // dos chassis livres na linha (entrada/saída). Fica marcado como previsto.
  const forecastReviews = new Set<VinReview | undefined>(["vin-unconfirmed", "no-exit-date", "ambiguous-date"]);
  const opDateOf = (row: VinRow) => row.opDate || "9999-12-31";
  const freeOps = rows.filter(row => row.op && !row.chassis && forecastReviews.has(row.review) &&
      (!bomModel || !row.orderModel || compatibleModel(row.orderModel, bomModel)))
    .sort((a, b) => opDateOf(a).localeCompare(opDateOf(b)) || a.position - b.position);
  const ownOp = (chassis: ChassisRow) => { const key = orderKey(chassis.sapOp); return !key || opsByKey.has(key); };
  const freeChassis = ordered.filter(chassis => !linked.has(chassis.vin) && !duplicateVins.has(chassis.vin) && ownOp(chassis) &&
      (!lot || chassis.lot === lot) && (!bomModel || !chassisModelCode(chassis.model) || compatibleModel(bomModel, chassisModelCode(chassis.model))));
  let forecast = 0;
  for (const [i, row] of (options.forecast ? freeOps : []).entries()) {
    const chassis = freeChassis[i];
    if (!chassis) break;
    row.chassis = chassis; row.state = chassisState(chassis); row.linkBasis = "forecast"; row.forecast = true;
    linked.add(chassis.vin); forecast++;
  }
  for (const row of ordered) {
    if (linked.has(row.vin)) continue;
    const model = chassisModelCode(row.model);
    const key = orderKey(row.sapOp);
    const review = duplicateVins.has(row.vin) || assignments.get(key) === null ? "vin-conflict"
      : opsByKey.has(key) ? "vin-unconfirmed"
      : !model || !bomModel ? "chassis-unknown"
      : !compatibleModel(bomModel, model) ? "chassis-model" : undefined;
    rows.push({ position: rows.length + 1, op: null, chassis: row, state: chassisState(row), review });
  }
  return {
    lot,
    number,
    ops: ops.length,
    otherVersions: rows.filter(row => row.review === "bom-version").length,
    chassis: ordered.length,
    paired: linked.size - forecast,
    out: rows.filter((row) => row.state === "out").length,
    line: rows.filter((row) => row.state === "line").length,
    waiting: rows.filter((row) => row.state === "waiting").length,
    opsWithoutChassis: ops.length - linked.size,
    forecast,
    opsToReview: rows.filter((row) => row.op && row.review).length,
    chassisWithoutOp: rows.filter((row) => !row.op && row.chassis).length,
    factoryLine: "",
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
  if (row.forecast) return row.state === "out" ? `Previsto · saiu em ${vinDate(row.chassis.exit)}` : row.state === "line" ? `Previsto · na linha desde ${vinDate(row.chassis.entry)}` : "Previsto · próximo a entrar na linha";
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
  if(row.chassis?.manualLink)return `Vínculo manual confirmado · ${row.chassis.manualLink.reason}`;
  if (row.linkBasis === "explicit") return row.opDate && productionDate(row.chassis?.exit) === row.opDate ? "OP SAP do controle · mesma data" : "OP SAP do controle · data não validada";
  if (row.linkBasis === "forecast") return "Previsão pelo andamento da linha (a confirmar)";
  if (row.linkBasis === "lot-sequence") return "Sequência do lote";
  if (row.linkBasis === "sequence") return "Sequência após a última saída";
  if (row.linkBasis === "date") return "Mesma data de conclusão";
  return "";
}

export const VIN_CONTROL_COLUMNS = ["Nº", "VIN (chassi)", "Modelo", "Ordem de produção", "Linha", "Entrada na linha", "Saída (data e hora)", "Saída por turno", "OP SAP"];
export const VIN_COLUMNS = [...VIN_CONTROL_COLUMNS, "Situação", "Status no portal", "Data de conclusão da OP", "Critério do vínculo", "Modelo COOIS", "Versão COOIS", "OPs livres no dia", "Chassis livres no dia"];

/** Planilha OP × VIN: informações no topo e uma linha por OP (e por chassi que sobrou). */
export function bomVinSheet(report: BomVinReport, { bomLabel, control, cooisReadAt = "", statuses = {}, generatedAt = new Date() }: { bomLabel: string; control: string; cooisReadAt?: string; statuses?: OpStatuses; generatedAt?: Date }) {
  const info: (string | number)[][] = [
    ["BOM × VIN", bomLabel],
    ["Lote do controle", report.lot || "não encontrado"],
    ["Controle de produção", control],
    ["COOIS", cooisReadAt || "Leitura indisponível"],
    ["Ligação", VIN_LINK_HELP],
    ["Resumo", `${report.ops} OPs · ${report.otherVersions} de outra versão · ${report.paired} VINs vinculados · ${report.chassis} chassis no lote · ${report.out} chassis com saída · ${report.line} chassis na linha`],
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
    row.orderVersion ?? "",
    row.dayCounts?.orders ?? "",
    row.dayCounts?.chassis ?? "",
  ]);
  return [...info, ...lines];
}
