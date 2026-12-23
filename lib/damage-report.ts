/**
 * Relatório de Avarias da Qualidade (FO.QA.A.049, rev.01 e rev.02) em PDF → itens
 * da baixa em centro de custo. Lê a tabela de Rastreabilidade pela posição do texto:
 * código, quantidade e observação. O relatório não traz depósito, centro de custo
 * nem valor: isso continua sendo do formulário (e da MM60).
 */
import type { PageText, TextRun } from "./pdf-text.ts";
import { CC_DEFAULTS, type CcDefaults, type CcItem } from "./cc-form.ts";
import { legacyQuantity } from "./legacy-import.ts";
import { materialCode, text } from "./scrap-form.ts";

export type DamageReport = {
  items: CcItem[];
  /** RA-0017-2026, quando o modelo tem número. */
  number: string;
  mainReason: string;
  reason: string;
  action: string;
  /** Linhas da tabela que não deu para ler por inteiro. */
  notes: string[];
};
type Piece = { text: string; x: number; end: number; center: number; y: number };

const plain = (value: string) => value.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
/** Trechos na mesma linha e colados viram um pedaço só: o Excel quebra uma célula em vários. */
function pieces(runs: TextRun[]): Piece[] {
  const out: Piece[] = [];
  for (const run of runs.filter((item) => !item.rotated && item.text.trim()).sort((a, b) => (Math.abs(a.y - b.y) > 2 ? b.y - a.y : a.x - b.x))) {
    const last = out.at(-1), gap = last ? run.x - last.end : 0;
    if (last && Math.abs(last.y - run.y) <= 2 && gap < run.size * 0.9 && gap > -run.size) {
      last.text += (gap > run.size * 0.15 && !/\s$/.test(last.text) ? " " : "") + run.text;
      last.end = Math.max(last.end, run.x + run.width);
      last.center = (last.x + last.end) / 2;
    } else out.push({ text: run.text, x: run.x, end: run.x + run.width, center: run.x + run.width / 2, y: run.y });
  }
  return out.map((piece) => ({ ...piece, text: piece.text.replace(/\s+/g, " ").trim() }));
}
const HEAD = {
  code: /^(codigo|numero de|n serie|no serie|serie|part number|material)\b/,
  item: /^item\b/,
  quantity: /^(qtd|qtde|quantidade)\b/,
  invoice: /^nota( fiscal)?$/,
  note: /^(observac|descricao do componente)/,
};
/** Próximo quadro do formulário: a tabela acabou. */
const NEXT = /^(evidencia|foto \d|plano de acao|acoes de correcao|acao de contencao|acao corretiva|descricao do problema|tipo de acao|elaborado|responsavel|aprovac)/;
const isCode = (value: string) => /^[A-Z0-9][A-Z0-9./-]{4,39}$/.test(value) && /\d{3}/.test(value) && !/^FO\.|^RA-|^\d{1,2}[/.-]\d{1,2}[/.-]\d{2,4}$/.test(value);
/** "3", "356", "5 PC". Zero não é baixa. */
const amountOf = (value: string) => {
  const amount = legacyQuantity(value.replace(/\s*(pcs?|pecas?|peças?|und?)\.?$/i, ""));
  return amount ? Math.abs(amount) : null;
};

type Row = { code: string; quantity: number | null; note: string };
type Head = { [key in "code" | "quantity" | "note"]: Piece } & { item?: Piece; invoice?: Piece };
/** Títulos da tabela nesta página. */
function header(all: Piece[]): Head | null {
  for (const quantity of all.filter((piece) => HEAD.quantity.test(plain(piece.text)))) {
    const line = all.filter((piece) => Math.abs(piece.y - quantity.y) <= 8);
    const find = (key: keyof typeof HEAD) => line.find((piece) => HEAD[key].test(plain(piece.text)));
    const code = find("code"), note = find("note");
    if (code && note && code.center < quantity.center && quantity.center < note.center) return { code, quantity, note, item: find("item"), invoice: find("invoice") };
  }
  return null;
}
/** Linhas abaixo dos títulos; `top` infinito = continuação da tabela na página seguinte. */
function rowsBelow(all: Piece[], head: Head, top: number): { rows: Row[]; ended: boolean } {
  const { code, quantity, note, item, invoice } = head;
  const below = all.filter((piece) => piece.y < top - 4);
  const stop = Math.max(-Infinity, ...below.filter((piece) => NEXT.test(plain(piece.text))).map((piece) => piece.y));
  // Título quebrado em duas linhas não é descrição do primeiro item.
  const titles = (piece: Piece) => piece.y > top - 16 && (Object.values(HEAD).some((test) => test.test(plain(piece.text))) || /^(do )?componente$|^fiscal$/.test(plain(piece.text)));
  const body = below.filter((piece) => piece.y > stop + 1 && !titles(piece));
  // Item também é coluna: é um número ao lado da quantidade e não pode ser lido no lugar dela.
  const columns = [code, ...(item ? [item] : []), quantity, ...(invoice ? [invoice] : []), note];
  const side = (piece: Piece) => {
    // Descrição curta alinhada à esquerda fica longe do título centralizado, mas já passou da coluna anterior.
    if (piece.center > (invoice || quantity).end && legacyQuantity(piece.text) === null) return note;
    return columns.reduce((best, column) => (Math.abs(column.center - piece.center) < Math.abs(best.center - piece.center) ? column : best));
  };
  const rows = body
    .filter((piece) => side(piece) === code && isCode(materialCode(piece.text)))
    .map((piece) => ({ y: piece.y, code: materialCode(piece.text), quantity: null as number | null, parts: [] as Piece[] }));
  if (rows.length)
    for (const piece of [...body].sort((a, b) => Math.abs(a.center - quantity.center) - Math.abs(b.center - quantity.center))) {
      const column = side(piece);
      const row = rows.reduce((best, entry) => (Math.abs(entry.y - piece.y) < Math.abs(best.y - piece.y) ? entry : best));
      const distance = Math.abs(row.y - piece.y);
      if (column === note && distance <= 30) row.parts.push(piece);
      else if (column === quantity && row.quantity === null && distance <= 14) row.quantity = amountOf(piece.text);
    }
  return {
    rows: rows.map((row) => ({ code: row.code, quantity: row.quantity, note: row.parts.sort((a, b) => b.y - a.y || a.x - b.x).map((part) => part.text).join(" ") })),
    ended: stop > -Infinity,
  };
}
/** Tabela de rastreabilidade em todas as páginas; null = nenhuma página tem os títulos. */
function readRows(pages: Piece[][]): Row[] | null {
  const rows: Row[] = [];
  let found = false, open: Head | null = null;
  for (const page of pages) {
    const head = header(page);
    if (head) found = true;
    else if (!open) continue;
    const part = rowsBelow(page, (head || open)!, head ? head.quantity.y : Infinity);
    rows.push(...(head ? part.rows : part.rows.filter((row) => row.quantity !== null)));
    open = part.ended ? null : head || open;
  }
  return found ? rows : null;
}

/** É o Relatório de Avarias? Tem a tabela de rastreabilidade e o nome ou o código do formulário. */
export function isDamageReport(pages: PageText[]): boolean {
  const all = pages.map((page) => pieces(page.runs));
  const words = plain(all.flat().map((piece) => piece.text).join(" "));
  return /relatorio de avarias|fo qa a 049|rastreabilidade/.test(words) && readRows(all) !== null;
}

/** Junta as linhas da tabela em todas as páginas. Erros vêm prontos para a tela. */
export function readDamageReport(pages: PageText[], defaults: Partial<CcDefaults> = {}): DamageReport {
  const all = pages.map((page) => pieces(page.runs));
  if (!all.some((page) => page.length)) throw Error("Este PDF é só imagem (escaneado): o site não consegue ler os itens. Use o PDF salvo pelo Excel.");
  const rows = readRows(all);
  if (!rows) throw Error("Não achei a tabela de Rastreabilidade neste PDF. Use o Relatório de Avarias (FO.QA.A.049) com as colunas Código, Quantidade e Observação.");
  if (!rows.length) throw Error("A tabela de Rastreabilidade deste relatório está vazia.");
  const base = { ...CC_DEFAULTS, ...Object.fromEntries(Object.entries(defaults).filter(([, value]) => value)) } as CcDefaults;
  const items = rows.map((row): CcItem => ({ company: base.company, plant: base.plant, wh: base.wh, material: row.code.slice(0, 40), description: text(row.note, 120), quantity: row.quantity === null ? null : -row.quantity, unitCost: null, costCenter: base.costCenter, costCenterDescription: base.costCenterDescription }));
  const whole = all.flat(), words = plain(whole.map((piece) => piece.text).join(" "));
  const number = whole.map((piece) => piece.text.match(/\bRA-\d{3,5}-\d{4}\b/)?.[0]).find(Boolean) || "";
  const state = [/identificado e( \S+){0,8}? segregado/.test(words) ? "identified and segregated" : "", /aguardando( \S+){0,8}? descarte/.test(words) ? "awaiting disposal" : ""].filter(Boolean).join(", ");
  return {
    items,
    number,
    mainReason: `Damaged materials listed in the Quality damage report${number ? ` ${number}` : ""}${state ? `, ${state}` : ""}.`,
    reason: "Damaged material",
    action: `Write off the damaged quantities through cost center ${base.costCenter} - ${base.costCenterDescription}.`,
    notes: rows.flatMap((row, index) => (row.quantity === null ? [`Item ${index + 1} (${row.code}): não li a quantidade.`] : [])),
  };
}
