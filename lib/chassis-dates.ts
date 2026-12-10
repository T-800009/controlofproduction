import { chassisByOp, SAP_OP, type ChassisRow } from "./chassis.ts";
import { cooisAliases } from "./coois.ts";
import { number, pick, type Row } from "./materials.ts";
import { orderKey } from "./mb51-evidence.ts";

const DAY = 86_400_000;
export const MAX_DATE_GAP = 0;
export const modelCodes = (value: unknown) => [...new Set(String(value ?? "").toUpperCase().match(/\b(?:BC\d{2}[A-Z0-9]*|D\d[A-Z0-9]*)\b/g))];
export const chassisModelCode = (value: unknown) => { const codes = modelCodes(value); return codes.length === 1 ? codes[0] : ""; };
export const chassisFamily = (value: unknown) => /^(BC\d{2})/.exec(chassisModelCode(value))?.[1] || chassisModelCode(value);
export function compatibleChassisModel(a: string, b: string) {
  const family = /^(BC\d{2})(?:LE|S\d{2})?$/;
  const generic = /^BC\d{2}(?:LE)?$/;
  return a === b || (!!family.exec(a)?.[1] && family.exec(a)?.[1] === family.exec(b)?.[1] && (generic.test(a) || generic.test(b)));
}

/** Data civil da fonte, sem converter meia-noite para o dia anterior. */
export function productionDate(value: unknown): string {
  if (value instanceof Date) return Number.isFinite(value.getTime()) ? value.toISOString().slice(0, 10) : "";
  if (typeof value === "number" || /^\d{5}(?:\.\d+)?$/.test(String(value ?? ""))) {
    const serial = Number(value);
    return serial > 20000 && serial < 80000 ? new Date(Date.UTC(1899, 11, 30) + Math.floor(serial) * DAY).toISOString().slice(0, 10) : "";
  }
  const text = String(value ?? "").trim();
  const gviz = /^Date\((\d{4}),\s*(\d{1,2}),\s*(\d{1,2})/.exec(text);
  const iso = /^(\d{4})-(\d{2})-(\d{2})(?:$|[T ])/.exec(text);
  const br = /^(\d{1,2})[/.](\d{1,2})[/.](\d{4})(?:$|\s)/.exec(text);
  const parts = gviz ? [+gviz[1], +gviz[2] + 1, +gviz[3]] : iso ? [+iso[1], +iso[2], +iso[3]] : br ? [+br[3], +br[2], +br[1]] : null;
  if (!parts) return "";
  const date = new Date(Date.UTC(parts[0], parts[1] - 1, parts[2]));
  return date.getUTCFullYear() === parts[0] && date.getUTCMonth() + 1 === parts[1] && date.getUTCDate() === parts[2] ? date.toISOString().slice(0, 10) : "";
}
type Order = { op: string; model: string; date: string; start: string; family: string };
export type ChassisDateLink = { chassis: ChassisRow; opDate: string; basis: "date" | "sequence"; daysApart: number | null };
export type DayCounts = { orders: number; chassis: number };
export type ChassisDateResult = { dayCounts: Map<string, DayCounts>; links: Map<string, ChassisDateLink>; dates: Map<string, string>; conflicts: Set<string> };

/** Uma linha por OP completa; datas/modelos conflitantes nunca escolhem uma cópia. */
function datedOrders(rows: Row[]) {
  const aliases = cooisAliases();
  const records = new Map<string, Order>(), conflicts = new Set<string>();
  for (const row of rows) {
    const op = orderKey(pick(row, aliases.op));
    if (!SAP_OP.test(op)) continue;
    const model = chassisModelCode(pick(row, aliases.description));
    const start = productionDate(pick(row, aliases.start));
    const date = productionDate(pick(row, aliases.finish));
    const quantity = number(pick(row, aliases.orderQuantity));
    if (!model || !date || (quantity !== null && quantity !== 1)) continue;
    const previous = records.get(op);
    if (previous && (previous.model !== model || previous.date !== date || previous.start !== start)) conflicts.add(op);
    records.set(op, { op, model, date, start, family: chassisFamily(model) });
  }
  return { orders: [...records.values()].filter(row => !conflicts.has(row.op)).sort((a, b) => a.date.localeCompare(b.date) || a.start.localeCompare(b.start) || a.op.localeCompare(b.op, undefined, { numeric: true })), conflicts };
}

/** Cruza as OPs completas da BOM com as datas e a fila física do Riese. */
export function pairChassisByDate(control: ChassisRow[], coois: Row[], scope: { ops?: string[]; lot?: string; sameLot?: boolean; sequenceOps?: ReadonlySet<string> } = {}): ChassisDateResult {
  const parsed = datedOrders(coois);
  const selected = scope.ops ? new Set(scope.ops.map(orderKey)) : null;
  const orders = parsed.orders.filter(row => !selected || selected.has(row.op));
  const conflicts = parsed.conflicts, explicit = chassisByOp(control);
  const links = new Map<string, ChassisDateLink>(), dates = new Map(orders.map(row => [row.op, row.date]));
  const duplicatedVins = new Set<string>(), seen = new Set<string>();
  for (const row of control) { if (seen.has(row.vin)) duplicatedVins.add(row.vin); seen.add(row.vin); }
  // Indexar a saída uma vez, mesmo quando a BOM contém centenas de ordens.
  const dayCounts = new Map<string, DayCounts>();
  const exits = new Map<string, ChassisRow[]>();
  for (const row of control) {
    if (row.sapOp || duplicatedVins.has(row.vin) || (scope.sameLot && row.lot !== scope.lot)) continue;
    const date = productionDate(row.exit);
    if (!date) continue;
    const key = JSON.stringify([chassisFamily(row.model), date]);
    const bucket = exits.get(key) ?? [];
    bucket.push(row);
    exits.set(key, bucket);
  }
  // Cada dia é independente: não preencher buracos com VINs de outro dia.
  // Se sobram OPs ou chassis, não é possível saber qual posição faltou.
  const buckets = new Map<string, Order[]>();
  for (const op of orders) {
    if (explicit.has(op.op)) continue;
    const key = JSON.stringify([op.family, op.date]);
    (buckets.get(key) || buckets.set(key, []).get(key)!).push(op);
  }
  for (const [key, group] of buckets) {
    const { date } = group[0];
    const chassis = (exits.get(key) ?? []).sort((a,b)=>a.seq-b.seq || a.vin.localeCompare(b.vin));
    const counts = { orders: group.length, chassis: chassis.length };
    for (const op of group) dayCounts.set(op.op, counts);
    // Uma fila só; múltiplas linhas ou lotes no mesmo dia são ambíguos.
    if (chassis.length !== group.length ||
        new Set(chassis.map(row=>row.line)).size !== 1 ||
        new Set(chassis.map(row=>row.lot)).size !== 1 ||
        new Set(chassis.map(row=>row.seq)).size !== chassis.length) continue;
    if (!group.every((op,i)=>compatibleChassisModel(op.model,chassis[i].model ? chassisModelCode(chassis[i].model) : ""))) continue;
    for (const [i,op] of group.entries()) links.set(op.op,{chassis:chassis[i],opDate:date,basis:"date",daysApart:0});
  }
  return { links, dates, conflicts, dayCounts };
}
