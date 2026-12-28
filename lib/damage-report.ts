/**
 * Relatório de Avarias da Qualidade (FO.QA.A.049, rev.01 e rev.02) em PDF → itens
 * da baixa em centro de custo. Lê a tabela de Rastreabilidade pela posição do texto:
 * código, quantidade, observação e, quando a tabela tem, o valor. O relatório não traz
 * depósito nem centro de custo: isso continua sendo do formulário.
 */
import type { PageText, TextRun } from "./pdf-text.ts";
import { CC_DEFAULTS, type CcDefaults, type CcItem } from "./cc-form.ts";
import { legacyQuantity } from "./legacy-import.ts";
import { cents, materialCode, parseBrNumber, roundPrice, text } from "./scrap-form.ts";

export type DamageReport = {
  items: CcItem[];
  /** RA-0017-2026 (rev.02) ou 10/2026 (rev.01). */
  number: string;
  mainReason: string;
  reason: string;
  action: string;
  /** Total dos itens com valor, antes de o custo unitário ir para duas casas (negativo = saída). */
  fileCost: number;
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
  unit: /^(valor|custo|preco) unit/,
  total: /^(valor|custo|preco) total/,
};
/** Próximo quadro do formulário: a tabela acabou. */
const NEXT = /^(evidencia|foto \d|plano de acao|acoes de correcao|acao de contencao|acao corretiva|descricao do problema|tipo de acao|elaborado|responsavel|aprovac|assinatura|valor total|total geral|valores\b)/;
const isCode = (value: string) => /^[A-Z0-9][A-Z0-9./-]{4,39}$/.test(value) && /\d{3}/.test(value) && !/^FO\.|^RA-|^\d{1,2}[/.-]\d{1,2}[/.-]\d{2,4}$/.test(value);
/** "3", "356", "5 PC". Zero não é baixa. */
const amountOf = (value: string) => {
  const amount = legacyQuantity(value.replace(/\s*(pcs?|pecas?|peças?|und?)\.?$/i, ""));
  return amount ? Math.abs(amount) : null;
};
/** "2.373,49", "0,1989", "R$ 93,33"; "---" = sem valor. */
const moneyOf = (value: string) => {
  const clean = value.replace(/R\$|\s/g, "");
  if (!/^\d[\d.,]*$/.test(clean)) return null;
  const amount = parseBrNumber(/^\d{1,3}(,\d{3})*\.\d+$/.test(clean) && clean.includes(",") ? clean.replace(/,/g, "") : clean);
  return amount && amount > 0 ? amount : null;
};

type Row = { code: string; quantity: number | null; note: string; unit: number | null; total: number | null };
type Head = { [key in "code" | "quantity" | "note"]: Piece } & { item?: Piece; invoice?: Piece; unit?: Piece; total?: Piece };
/** Títulos da tabela nesta página. */
function header(all: Piece[]): Head | null {
  for (const quantity of all.filter((piece) => HEAD.quantity.test(plain(piece.text)))) {
    const line = all.filter((piece) => Math.abs(piece.y - quantity.y) <= 8);
    const find = (key: keyof typeof HEAD) => line.find((piece) => HEAD[key].test(plain(piece.text)));
    const code = find("code"), note = find("note");
    if (code && note && code.center < quantity.center && quantity.center < note.center) return { code, quantity, note, item: find("item"), invoice: find("invoice"), unit: find("unit"), total: find("total") };
  }
  return null;
}
/** Linhas abaixo dos títulos; `top` infinito = continuação da tabela na página seguinte. */
function rowsBelow(all: Piece[], head: Head, top: number): { rows: Row[]; ended: boolean } {
  const { code, quantity, note, item, invoice, unit, total } = head;
  const below = all.filter((piece) => piece.y < top - 4);
  // Título quebrado em duas linhas não é descrição do primeiro item.
  const titles = (piece: Piece) => piece.y > top - 16 && (Object.values(HEAD).some((test) => test.test(plain(piece.text))) || /^(do )?componente$|^fiscal$|^(unit|total)( r)?$/.test(plain(piece.text)));
  const stop = Math.max(-Infinity, ...below.filter((piece) => !titles(piece) && NEXT.test(plain(piece.text))).map((piece) => piece.y));
  const body = below.filter((piece) => piece.y > stop + 1 && !titles(piece));
  // Item também é coluna: é um número ao lado da quantidade e não pode ser lido no lugar dela.
  const columns = [code, ...(item ? [item] : []), quantity, ...(invoice ? [invoice] : []), note, ...(unit ? [unit] : []), ...(total ? [total] : [])];
  // Colunas de valor depois da observação (relatório "com valores").
  const values = [unit, total].filter((column): column is Piece => !!column && column.center > note.center);
  const valuesAt = Math.min(Infinity, ...values.map((column) => column.x));
  const side = (piece: Piece) => {
    if (values.length && (piece.x >= valuesAt - 12 || (piece.x > note.end && moneyOf(piece.text) !== null))) return values.reduce((best, column) => (Math.abs(column.center - piece.center) < Math.abs(best.center - piece.center) ? column : best));
    // Descrição curta alinhada à esquerda fica longe do título centralizado, mas já passou da coluna anterior.
    if (piece.center > (invoice || quantity).end && legacyQuantity(piece.text) === null) return note;
    return columns.reduce((best, column) => (Math.abs(column.center - piece.center) < Math.abs(best.center - piece.center) ? column : best));
  };
  const rows = body
    .filter((piece) => side(piece) === code && isCode(materialCode(piece.text)))
    .map((piece) => ({ y: piece.y, code: materialCode(piece.text), quantity: null as number | null, unit: null as number | null, total: null as number | null, parts: [] as Piece[] }));
  if (rows.length)
    for (const piece of [...body].sort((a, b) => Math.abs(a.center - quantity.center) - Math.abs(b.center - quantity.center))) {
      const column = side(piece);
      const row = rows.reduce((best, entry) => (Math.abs(entry.y - piece.y) < Math.abs(best.y - piece.y) ? entry : best));
      const distance = Math.abs(row.y - piece.y);
      if (column === note && distance <= 30) row.parts.push(piece);
      else if (column === quantity && row.quantity === null && distance <= 14) row.quantity = amountOf(piece.text);
      else if (column === unit && distance <= 14) row.unit ??= moneyOf(piece.text);
      else if (column === total && distance <= 14) row.total ??= moneyOf(piece.text);
    }
  return {
    rows: rows.map((row) => ({ code: row.code, quantity: row.quantity, unit: row.unit, total: row.total, note: row.parts.sort((a, b) => b.y - a.y || a.x - b.x).map((part) => part.text).join(" ") })),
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

/**
 * Custo unitário da linha em duas casas: o do relatório ou, sem ele, total ÷ quantidade.
 * `exact` é o total da linha como o relatório diz. Se os dois não combinam, vale o
 * unitário e a pessoa é avisada.
 */
function rowCost({ quantity, unit, total }: Row): { cost: number | null; exact: number; differs: boolean } {
  if (!quantity) return { cost: roundPrice(unit), exact: 0, differs: false };
  const differs = unit !== null && total !== null && Math.abs(unit * quantity - total) > 0.01 * quantity + 0.01;
  return { cost: roundPrice(unit ?? (total !== null ? total / quantity : null)), exact: total !== null && !differs ? total : (unit ?? 0) * quantity, differs };
}

/** Junta as linhas da tabela em todas as páginas. Erros vêm prontos para a tela. */
export function readDamageReport(pages: PageText[], defaults: Partial<CcDefaults> = {}): DamageReport {
  const all = pages.map((page) => pieces(page.runs));
  if (!all.some((page) => page.length)) throw Error("Este PDF é só imagem (escaneado): o site não consegue ler os itens. Use o PDF salvo pelo Excel.");
  const rows = readRows(all);
  if (!rows) throw Error("Não achei a tabela de Rastreabilidade neste PDF. Use o Relatório de Avarias (FO.QA.A.049) com as colunas Código, Quantidade e Observação.");
  if (!rows.length) throw Error("A tabela de Rastreabilidade deste relatório está vazia.");
  const base = { ...CC_DEFAULTS, ...Object.fromEntries(Object.entries(defaults).filter(([, value]) => value)) } as CcDefaults;
  const items = rows.map((row): CcItem => ({ company: base.company, plant: base.plant, wh: base.wh, material: row.code.slice(0, 40), description: text(row.note, 120), quantity: row.quantity === null ? null : -row.quantity, unitCost: rowCost(row).cost, costCenter: base.costCenter, costCenterDescription: base.costCenterDescription }));
  const whole = all.flat(), words = plain(whole.map((piece) => piece.text).join(" "));
  const number = whole.map((piece) => piece.text.match(/\bRA-\d{3,5}-\d{4}\b/)?.[0]).find(Boolean) || whole.map((piece) => piece.text.match(/^N\S{0,2}\s*Rel(?:at[oó]rio)?\s*[.:]*\s*(\d{1,5}\s*[/-]\s*\d{2,4})\b/i)?.[1].replace(/\s/g, "")).find(Boolean) || "";
  const state = [/identificado e( \S+){0,8}? segregado/.test(words) ? "identified and segregated" : "", /aguardando( \S+){0,8}? descarte/.test(words) ? "awaiting disposal" : ""].filter(Boolean).join(", ");
  return {
    items,
    number,
    mainReason: `Damaged materials listed in the Quality damage report${number ? ` ${number}` : ""}${state ? `, ${state}` : ""}.`,
    reason: "Damaged material",
    action: `Write off the damaged quantities through cost center ${base.costCenter} - ${base.costCenterDescription}.`,
    fileCost: -cents(rows.reduce((sum, row) => sum + cents(rowCost(row).exact), 0)),
    notes: rows.flatMap((row, index) => [
      ...(row.quantity === null ? [`Item ${index + 1} (${row.code}): não li a quantidade.`] : []),
      ...(rowCost(row).differs ? [`Item ${index + 1} (${row.code}): o valor total do relatório não bate com quantidade × valor unitário; usei o unitário.`] : []),
    ]),
  };
}
