import { chassisByOp, SAP_OP, type ChassisRow } from "./chassis.ts";
import { cooisAliases } from "./coois.ts";
import { number, pick, type Row } from "./materials.ts";
import { orderKey } from "./mb51-evidence.ts";

const DAY = 86_400_000;
export const MAX_DATE_GAP = 3;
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
const day = (value: string) => Date.parse(value) / DAY;
type Order = { op: string; model: string; date: string; start: string; family: string };
export type ChassisDateLink = { chassis: ChassisRow; opDate: string; basis: "date" | "sequence"; daysApart: number | null };
export type ChassisDateResult = { links: Map<string, ChassisDateLink>; dates: Map<string, string>; conflicts: Set<string> };

/** Uma linha por OP completa; datas/modelos conflitantes nunca escolhem uma cópia. */
function datedOrders(rows: Row[]) {
  const aliases = cooisAliases();
  const records = new Map<string, Order>(), conflicts = new Set<string>();
  for (const row of rows) {
    const op = orderKey(pick(row, aliases.op));
    if (!SAP_OP.test(op)) continue;
    const model = chassisModelCode(pick(row, aliases.description));
    const start = productionDate(pick(row, aliases.start));
    const date = productionDate(pick(row, aliases.finish)) || start;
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
  const usedVins = new Set<string>();
  for (const family of new Set(orders.map(row => row.family))) {
    const ops = orders.filter(row => row.family === family && !explicit.has(row.op) && !scope.sequenceOps?.has(row.op));
    if (!ops.length) continue;
    const first = day(ops[0].date) - MAX_DATE_GAP, last = day(ops.at(-1)!.date) + MAX_DATE_GAP;
    const opDays = new Set(ops.map(row => row.date));
    const familyRows = control.filter(row => chassisFamily(row.model) === family);
    const lastDatedSeq = new Map<string, number>(), lastExit = new Map<string, string>();
    for (const row of familyRows) {
      if (row.entry || row.exit) lastDatedSeq.set(row.line, Math.max(lastDatedSeq.get(row.line) || 0, row.seq));
      if (row.exit && row.exit > (lastExit.get(row.line) || "")) lastExit.set(row.line, row.exit);
    }
    const chassis = familyRows.filter(row => {
      if (row.sapOp || duplicatedVins.has(row.vin) || usedVins.has(row.vin)) return false;
      const exit = productionDate(row.exit), entry = productionDate(row.entry);
      // Outro lote só entra quando a data da saída consta nas OPs selecionadas.
      // Isso permite conferir OPs antigas ainda cadastradas nesta BOM, sem
      // transformá-las em VINs novos do lote atual.
      if (scope.lot && row.lot !== scope.lot) return !scope.sameLot && !!exit && opDays.has(exit);
      if (exit) return day(exit) >= first && day(exit) <= last;
      if (entry) return day(entry) >= first - 14 && day(entry) <= last;
      return !!scope.lot && row.seq > (lastDatedSeq.get(row.line) || 0);
    }).sort((a, b) => {
      const stage = (row: ChassisRow) => row.exit ? 0 : row.entry ? 1 : 2;
      return stage(a) - stage(b) || a.exit.localeCompare(b.exit) || a.entry.localeCompare(b.entry) || a.seq - b.seq || a.vin.localeCompare(b.vin);
    });
    const n = ops.length, m = chassis.length, width = m + 1;
    if (!m) continue;
    const cost = (op: Order, row: ChassisRow) => {
      if (!compatibleChassisModel(op.model, chassisModelCode(row.model))) return Infinity;
      if (row.exit) { const gap = Math.abs(day(op.date) - day(row.exit)); return gap <= MAX_DATE_GAP ? gap : Infinity; }
      const anchor = productionDate(row.entry) || lastExit.get(row.line);
      if (!anchor) return Infinity;
      const gap = day(op.date) - day(anchor);
      return gap >= -MAX_DATE_GAP && gap <= (row.entry ? 14 : 21) ? 0.5 : Infinity;
    };
    const add = (op: Order, row: ChassisRow) => {
      if (usedVins.has(row.vin)) return;
      usedVins.add(row.vin);
      links.set(op.op, { chassis: row, opDate: op.date, basis: row.exit ? "date" : "sequence", daysApart: row.exit ? day(row.exit) - day(op.date) : null });
    };
    // Duas linhas de custo e um byte por decisão. A fila inclui os chassis
    // ainda na linha, para uma OP futura não tomar o VIN de uma OP anterior.
    if (n * m <= 8_000_000) {
      const from = new Uint8Array((n + 1) * width);
      let before = new Float64Array(width), current = new Float64Array(width);
      for (let j = 1; j <= m; j++) { before[j] = before[j - 1] + 4 - j * 1e-8; from[j] = 3; }
      for (let i = 1; i <= n; i++) {
        const skipOp = 4 - i * 1e-8;
        current[0] = before[0] + skipOp; from[i * width] = 2;
        for (let j = 1; j <= m; j++) {
          let best = before[j - 1] + cost(ops[i - 1], chassis[j - 1]), step = 1;
          if (before[j] + skipOp < best) { best = before[j] + skipOp; step = 2; }
          const skipChassis = 4 - j * 1e-8;
          if (current[j - 1] + skipChassis < best) { best = current[j - 1] + skipChassis; step = 3; }
          current[j] = best; from[i * width + j] = step;
        }
        [before, current] = [current, before];
      }
      for (let i = n, j = m; i && j;) {
        const step = from[i * width + j];
        if (step === 1) add(ops[--i], chassis[--j]);
        else if (step === 2) i--; else j--;
      }
    } else {
      // Controles muito grandes conservam apenas pares do mesmo dia.
      const used = new Set<string>();
      for (const row of chassis) {
        const op = ops.find(op => !used.has(op.op) && row.exit === op.date && cost(op, row) === 0);
        if (op) { used.add(op.op); add(op, row); }
      }
    }
  }
  return { links, dates, conflicts };
}
