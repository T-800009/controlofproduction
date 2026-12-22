/**
 * Controle de produção (planilha do Rogério, aba "Controle de Chassi"): um chassi
 * (VI) por linha, com o lote (Ordem de Produção, ex.: DWB1363), a linha de
 * montagem e as datas de entrada e saída da linha. A coluna opcional OP SAP
 * confirma o vínculo com a ordem; o número do lote não identifica a OP.
 *
 * O portal guarda só estas colunas. O resto da planilha (cliente, RH,
 * encarroçador…) não sai do computador de quem importa.
 */
import { normalize } from "./materials.ts";
import { orderKey } from "./mb51-evidence.ts";

export type ChassisRow = {
  /** Ordem na planilha (coluna Aux ou o número da linha). */
  seq: number;
  vin: string;
  model: string;
  /** Ordem de Produção do controle (lote), ex.: DWB1363. */
  lot: string;
  /** Linha de montagem (1 ou 2). */
  line: string;
  /** Entrada na linha: "AAAA-MM-DDTHH:MM" (ou só a data). */
  entry: string;
  /** Saída da linha (dia de produção): "AAAA-MM-DD". */
  exit: string;
  sapOp?: string;
  manualLink?: {reason:string;confirmedAt:string};
  /** Data e hora da saída registradas separadamente no controle. */
  exitAt?: string;
};
/** Controles anteriores podem omitir a OP SAP e a data com horário. */
export type PackedChassis = [number, string, string, string, string, string, string, string?, string?];
export type OpChassis = ChassisRow & { position: number };
export type ChassisControl = { fileName: string; importedAt: string; total: number; rows: ChassisRow[] };

export function pack(row: ChassisRow): PackedChassis {
  const values: PackedChassis = [row.seq, row.vin, row.model, row.lot, row.line, row.entry, row.exit];
  if (row.exitAt) values.push(row.sapOp || "", row.exitAt);
  else if (row.sapOp) values.push(row.sapOp);
  return values;
}
export function unpack([seq, vin, model, lot, line, entry, exit, sapOp, exitAt]: PackedChassis): ChassisRow {
  return { seq, vin, model, lot, line, entry, exit, ...(sapOp ? { sapOp } : {}), ...(exitAt ? { exitAt } : {}) };
}

export type ManualLink={vin:string;op:string;lot:string;model:string;line:string;reason:string;confirmed_at:string};
/** Aplica os vínculos OP × VIN confirmados à mão, sem passar por cima do controle. */
export function withManualLinks(rows:ChassisRow[],links:ManualLink[]=[]){
 const byVin=new Map(links.map(link=>[link.vin,link]));
 return rows.map(row=>{const link=byVin.get(row.vin);if(!link||link.lot!==row.lot||link.model!==row.model||link.line!==row.line||row.sapOp&&row.sapOp!==link.op||rows.some(other=>other.vin!==row.vin&&other.sapOp===link.op))return row;return {...row,sapOp:link.op,manualLink:{reason:link.reason,confirmedAt:link.confirmed_at}};});
}

/** Limites do que o portal aceita guardar (o servidor confere de novo). */
export const CHASSIS_LIMITS = { rows: 20000, text: 40 };
export const DATE = /^\d{4}-\d{2}-\d{2}$/;
export const DATE_TIME = /^\d{4}-\d{2}-\d{2}(?:T\d{2}:\d{2})?$/;
export const SAP_OP = /^(?=\d*[1-9])\d{8,18}$/;

type XlsxModule = typeof import("xlsx");
type WorkBook = import("xlsx").WorkBook;
type Field = "seq" | "vin" | "model" | "lot" | "line" | "entry" | "exit" | "exitTime" | "sapOp";

/** Cabeçalho da planilha → campo. "Data Saída" é o dia de produção; "Data & Horário Saída" fica de reserva. */
function fieldOf(header: unknown): Field | null {
  const n = normalize(header);
  if (!n) return null;
  if (n === "aux") return "seq";
  if (n.includes("vin") || n.startsWith("chassinumero") || n === "chassi") return "vin";
  if (n.startsWith("modelo") || n === "model") return "model";
  if (["op", "opsap", "ordemsap", "ordemdeproducaosap", "sapproductionorder", "numerodaopsap"].includes(n)) return "sapOp";
  if (n.startsWith("ordemdeproducao") || n === "ordem" || n.startsWith("productionorder")) return "lot";
  if (n.startsWith("linha") || n.startsWith("assyline12")) return "line";
  if (n.startsWith("datadaentrada") || n.startsWith("dataentrada") || n.startsWith("entradanalinha")) return "entry";
  if (n.startsWith("datasaida") || n.startsWith("saidadalinha") || n.startsWith("saidaporturno")) return "exit";
  if (n.includes("saida")) return "exitTime";
  return null;
}

const pad = (value: number) => String(value).padStart(2, "0");
/** Célula de data (número do Excel, texto ISO ou dd/mm/aaaa [hh:mm]) → "AAAA-MM-DD" e "HH:MM". */
function dateParts(x: XlsxModule, value: unknown, hasTimeFormat = false): { date: string; time: string } | null {
  if (typeof value === "number" && Number.isFinite(value) && value > 20000 && value < 80000) {
    // import("xlsx") no navegador tem SSF; no Node (CommonJS) ele fica em default.
    const ssf = x.SSF ?? (x as unknown as { default?: XlsxModule }).default?.SSF;
    const code = ssf?.parse_date_code(value);
    if (!code || !code.y) return null;
    return { date: `${code.y}-${pad(code.m)}-${pad(code.d)}`, time: code.H || code.M || hasTimeFormat ? `${pad(code.H)}:${pad(code.M)}` : "" };
  }
  if (value instanceof Date && Number.isFinite(value.getTime())) return { date: `${value.getFullYear()}-${pad(value.getMonth() + 1)}-${pad(value.getDate())}`, time: value.getHours() || value.getMinutes() ? `${pad(value.getHours())}:${pad(value.getMinutes())}` : "" };
  const text = String(value ?? "").trim();
  let match = /^(\d{4})-(\d{2})-(\d{2})(?:[T ](\d{1,2}):(\d{2}))?/.exec(text);
  if (match) return { date: `${match[1]}-${match[2]}-${match[3]}`, time: match[4] ? `${pad(Number(match[4]))}:${match[5]}` : "" };
  match = /^(\d{1,2})\/(\d{1,2})\/(\d{4})(?:\s+(\d{1,2}):(\d{2}))?/.exec(text);
  if (match) return { date: `${match[3]}-${pad(Number(match[2]))}-${pad(Number(match[1]))}`, time: match[4] ? `${pad(Number(match[4]))}:${match[5]}` : "" };
  return null;
}
const plainText = (value: unknown) =>
  String(value ?? "")
    .replace(/[\u0000-\u001f\u007f]+/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, CHASSIS_LIMITS.text);

/** Lê a aba "Controle de Chassi" (ou a primeira aba com VIN e Ordem de Produção). */
export function readChassisWorkbook(x: XlsxModule, book: WorkBook): { sheet: string; rows: ChassisRow[] } {
  // "Controle de Chassi" primeiro; outras abas com VIN (ex.: Situação Pátio) só se ela não existir.
  const rank = (name: string) => (normalize(name).includes("controledechassi") ? 0 : normalize(name).includes("chassi") ? 1 : 2);
  const names = [...book.SheetNames].sort((a, b) => rank(a) - rank(b));
  for (const name of names) {
    const sheet = book.Sheets[name];
    const table = x.utils.sheet_to_json<unknown[]>(sheet, { header: 1, raw: true, defval: "", blankrows: true });
    for (let headerRow = 0; headerRow < Math.min(table.length, 25); headerRow++) {
      const columns = new Map<Field, number>();
      (table[headerRow] || []).forEach((cell, index) => {
        const field = fieldOf(cell);
        if (field && !columns.has(field)) columns.set(field, index);
      });
      if (!columns.has("vin") || !columns.has("lot")) continue;
      if (!columns.has("exit") && !columns.has("exitTime") && !columns.has("entry")) continue;
      const origin = x.utils.decode_range(sheet["!ref"] || "A1").s;
      const clockColumn = columns.get("exitTime");
      const rows: ChassisRow[] = [];
      const seen = new Map<string, string>();
      for (let index = headerRow + 1; index < table.length; index++) {
        const line = table[index] || [];
        const cell = (field: Field) => (columns.has(field) ? line[columns.get(field)!] : "");
        const vin = plainText(cell("vin")).toUpperCase();
        if (!vin || !/[A-Z0-9]{4}/.test(vin)) continue;
        const opCell = cell("sapOp");
        const opText = String(opCell ?? "").trim().replace(/\.0+$/, "");
        const sapOp = /^[-*]*$/.test(opText) ? "" : opText;
        if (sapOp && (!SAP_OP.test(sapOp) || (typeof opCell === "number" && !Number.isSafeInteger(opCell)))) {
          throw Error(`OP SAP inválida na linha ${index + 1} da aba ${name}. Use o número completo da ordem.`);
        }
        if (seen.has(vin)) {
          if (seen.get(vin) !== orderKey(sapOp)) throw Error(`O mesmo VIN aparece com vínculos de OP diferentes na aba ${name}. Confira a linha ${index + 1}.`);
          continue;
        }
        seen.set(vin, orderKey(sapOp));
        const lot = plainText(cell("lot")).toUpperCase();
        const entry = dateParts(x, cell("entry"));
        const clockCell = clockColumn === undefined ? undefined : sheet[x.utils.encode_cell({ r: origin.r + index, c: origin.c + clockColumn })];
        const clock = dateParts(x, cell("exitTime"), /h{1,2}\s*:/i.test(clockCell?.z || ""));
        const exit = dateParts(x, cell("exit")) || clock;
        const seq = Number(cell("seq"));
        rows.push({
          seq: Number.isSafeInteger(seq) && seq > 0 ? seq : index + 1,
          vin,
          model: plainText(cell("model")),
          lot: /^[-*]+$/.test(lot) ? "" : lot,
          line: plainText(cell("line")),
          entry: entry ? entry.date + (entry.time ? "T" + entry.time : "") : "",
          exit: exit ? exit.date : "",
          ...(sapOp ? { sapOp } : {}),
          ...(clock ? { exitAt: clock.date + (clock.time ? "T" + clock.time : "") } : {}),
        });
        if (rows.length > CHASSIS_LIMITS.rows) throw Error(`O controle tem mais de ${CHASSIS_LIMITS.rows.toLocaleString("pt-BR")} chassis. Envie só a aba Controle de Chassi.`);
      }
      if (rows.length) return { sheet: name, rows };
    }
  }
  throw Error('Não achei a aba do controle de produção: falta uma aba com as colunas "Chassi Número (VIN)" e "Ordem de Produção".');
}

/** Número do lote: DWB1363 → 1363; DW0032 → 32. */
export function lotNumber(lot: string): number | null {
  const match = /^[A-Z]{1,4}[-\s]?0*(\d{1,6})$/i.exec(lot.trim());
  return match ? Number(match[1]) : null;
}
/** Número da BOM no portal: "BOM 1363" → 1363 (datas como 02/09/2026 não contam). */
export function bomLotNumber(bom: { name: string; revision: string }): number | null {
  for (const text of [bom.revision, bom.name]) {
    const clean = String(text || "").replace(/\b\d{1,2}[/.-]\d{1,2}[/.-]\d{2,4}\b/g, " ");
    const match = /(?:BOM|DW[A-Z]?|OP|REV)\s*[-.:#]?\s*(\d{3,6})/i.exec(clean) || /(?<!\d)(\d{3,6})(?!\d)/.exec(clean);
    if (match) return Number(match[1]);
  }
  return null;
}
/** Chassis do lote da BOM (DWB1363 para a BOM 1363). Com dois lotes de mesmo número, fica o maior. */
export function lotForBom(rows: ChassisRow[], bom: { name: string; revision: string }): { number: number | null; lot: string; chassis: ChassisRow[] } {
  const number = bomLotNumber(bom);
  if (number === null) return { number, lot: "", chassis: [] };
  const lots = new Map<string, ChassisRow[]>();
  for (const row of rows) if (lotNumber(row.lot) === number) (lots.get(row.lot) || lots.set(row.lot, []).get(row.lot)!).push(row);
  const best = [...lots.entries()].sort((a, b) => b[1].length - a[1].length || a[0].localeCompare(b[0]))[0];
  return best ? { number, lot: best[0], chassis: best[1] } : { number, lot: "", chassis: [] };
}

const opKey = (op: string) => (/^\d{1,30}$/.test(op) ? op.padStart(30, "0") : "~" + op);
/** OPs em ordem crescente (19000003057 antes de 19000003210). */
export const sortOps = (ops: string[]) => [...new Set(ops)].sort((a, b) => (opKey(a) < opKey(b) ? -1 : opKey(a) > opKey(b) ? 1 : 0));
/** Ordem de entrada na linha; quem ainda não entrou fica no fim, na ordem da planilha. */
export const lineOrder = (chassis: ChassisRow[]) => [...chassis].sort((a, b) => Number(!a.entry) - Number(!b.entry) || a.entry.localeCompare(b.entry) || a.seq - b.seq);

/** Uma OP em mais de um VIN fica em conflito até o vínculo ser conferido. */
export function chassisByOp(chassis: ChassisRow[]): Map<string, ChassisRow | null> {
  const out = new Map<string, ChassisRow | null>();
  for (const row of chassis) {
    if (!row.sapOp || !SAP_OP.test(row.sapOp)) continue;
    const key = orderKey(row.sapOp);
    out.set(key, out.has(key) ? null : row);
  }
  return out;
}

/** Somente os vínculos declarados no controle. A posição ordena a exibição. */
export function pairOps(ops: string[], chassis: ChassisRow[]): Map<string, OpChassis> {
  const explicit = chassisByOp(chassis);
  const out = new Map<string, OpChassis>();
  sortOps(ops).forEach((op, index) => {
    const row = explicit.get(orderKey(op));
    if (row) out.set(op, { ...row, position: index + 1 });
  });
  return out;
}

const br = (iso: string) => (DATE.test(iso.slice(0, 10)) ? `${iso.slice(8, 10)}/${iso.slice(5, 7)}/${iso.slice(0, 4)}` : "");
/** Data de saída da linha para o e-mail. */
export function exitText(row?: OpChassis | ChassisRow | null): string {
  if (!row) return "vínculo OP × VIN a confirmar";
  if (row.exit) return br(row.exit);
  if (row.entry) return `na linha desde ${br(row.entry)}`;
  return "ainda não entrou na linha";
}
/** Versão curta, embaixo da OP no gráfico: "06/10", "linha" ou "—". */
export function exitShort(row?: OpChassis | ChassisRow | null): string {
  if (row?.exit) return `${row.exit.slice(8, 10)}/${row.exit.slice(5, 7)}`;
  return row?.entry ? "linha" : "—";
}
