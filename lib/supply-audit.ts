/** Conferência de entregas ao 7000. Estoque atual e entrega do período são contas independentes. */
import { normalize } from './materials.ts';
import { decimalStyle, parseDate, sapNumber, sanitizeMovement, transfersOf, validDepot, validMaterial, type ParsedMovement, type Transfer } from './dossie.ts';
import type { StockProjectsReport } from './stock-projects.ts';

export type SupplyRequest = { material: string; description: string; unit: string; quantity: number; origin: string; reference: string; date: string };
export type SupplyData = { from: string; to: string; requestSource: string; movementSource: string; requests: SupplyRequest[]; movements: ParsedMovement[]; confirmed: boolean };
export type SupplySnapshot = SupplyData & { version: string; updatedAt: string };
export const emptySupply = (): SupplyData => ({ from: '', to: '', requestSource: '', movementSource: '', requests: [], movements: [], confirmed: false });
export const supplyPn = (value: unknown) => String(value ?? '').trim().replace(/\s+/g, '').toUpperCase().replace(/^(\d+)\.0+$/, '$1');
export const supplyKey = (material: unknown, unit: unknown) => JSON.stringify([supplyPn(material), String(unit ?? '').trim().toUpperCase()]);
const clean = (value: unknown, max = 120) => String(value ?? '').replace(/[\u0000-\u001f\u007f]/g, ' ').trim().slice(0, max);
const round = (n: number) => Math.round(n * 1e9) / 1e9;
const iso = (value: string) => /^\d{4}-\d{2}-\d{2}$/.test(value) && parseDate(value) === value;
const inPeriod = (date: string, data: SupplyData) => date >= data.from && date <= data.to;

const REQUEST_COLUMNS = {
 material: ['Material', 'SAP', 'Código SAP', 'Part Number', 'PN', 'Código'],
 description: ['Descrição', 'Texto breve material', 'Description'],
 unit: ['Unidade', 'UMB', 'UM básica', 'UM', 'Unit'],
 quantity: ['Quantidade solicitada', 'Qtd. solicitada', 'Qtd solicitada', 'Solicitado', 'Requested Qty', 'Quantidade'],
 origin: ['Origem', 'Depósito de origem', 'Depósito origem', 'From'],
 reference: ['Solicitação', 'Referência', 'Pedido', 'Request'],
 date: ['Data', 'Data da solicitação', 'Data solicitação', 'Date'],
};

/** Cabeçalho nomeado, sem índices fixos. Uma nova importação substitui o arquivo anterior. */
export function parseSupplyRequests(matrix: unknown[][], defaultOrigin = '2000'): SupplyRequest[] {
 const start = matrix.findIndex((row, i) => i < 40 && REQUEST_COLUMNS.material.some(alias => row.some(cell => normalize(cell) === normalize(alias))) && REQUEST_COLUMNS.quantity.some(alias => row.some(cell => normalize(cell) === normalize(alias))));
 if (start < 0) throw Error('A solicitação precisa das colunas Material, Unidade e Quantidade solicitada.');
 const header = matrix[start], columns = new Map<string, number>();
 for (const [field, aliases] of Object.entries(REQUEST_COLUMNS)) {
  const found = header.flatMap((cell, i) => aliases.some(alias => normalize(alias) === normalize(cell)) ? [i] : []);
  if (found.length > 1) throw Error('A solicitação tem colunas repetidas. Mantenha um cabeçalho único por campo.');
  if (found.length) columns.set(field, found[0]);
 }
 if (!columns.has('unit')) throw Error('A solicitação precisa das colunas Material, Unidade e Quantidade solicitada.');
 const value = (row: unknown[], field: string) => row[columns.get(field) ?? -1];
 const body = matrix.slice(start + 1).filter(row => row.some(cell => cell !== null && cell !== undefined && String(cell).trim()));
 if (!body.length || body.length > 5000) throw Error('Importe de 1 a 5.000 linhas de solicitação por conferência.');
 const decimal = decimalStyle(body.map(row => value(row, 'quantity'))) || 'comma';
 return body.map((row, i) => {
  const material = supplyPn(value(row, 'material')), unit = clean(value(row, 'unit'), 8).toUpperCase();
  const quantity = sapNumber(value(row, 'quantity'), decimal), origin = clean(value(row, 'origin') || defaultOrigin, 10).toUpperCase();
  const rawDate = value(row, 'date'), date = parseDate(rawDate);
  if (!validMaterial(material) || !unit || quantity === null || quantity < 0 || quantity > 1e12 || !validDepot(origin) || origin === '7000' || (rawDate && !date)) throw Error(`Solicitação inválida na linha ${start + i + 2}: confira material, unidade, quantidade, origem e data.`);
  return { material, description: clean(value(row, 'description')), unit, quantity, origin, reference: clean(value(row, 'reference'), 80), date };
 });
}

/** Validação compartilhada: a API aceita somente campos conhecidos e não confia no navegador. */
export function validateSupply(input: unknown): SupplyData {
 const data = input as SupplyData;
 if (!data || !iso(data.from) || !iso(data.to) || data.from > data.to) throw Error('Informe um período válido para a conferência das entregas.');
 if (data.confirmed !== true) throw Error('Confirme que as solicitações e a MB51 cobrem o mesmo período e o destino 7000.');
 if (!Array.isArray(data.requests) || !data.requests.length || data.requests.length > 5000 || !Array.isArray(data.movements) || !data.movements.length || data.movements.length > 20000) throw Error('Importe as solicitações e a MB51 antes de salvar a conferência.');
 const requestSource = clean(data.requestSource, 200), movementSource = clean(data.movementSource, 200);
 if (!requestSource || !movementSource) throw Error('Informe os arquivos de origem da conferência.');
 const requests = data.requests.map(row => {
  const material = supplyPn(row.material), unit = clean(row.unit, 8).toUpperCase(), origin = clean(row.origin, 10).toUpperCase();
  if (!validMaterial(material) || !unit || typeof row.quantity !== 'number' || !Number.isFinite(row.quantity) || row.quantity < 0 || row.quantity > 1e12 || !validDepot(origin) || origin === '7000' || (row.date && !iso(row.date))) throw Error('Há uma solicitação inválida. Confira os dados antes de salvar.');
  return { material, unit, origin, quantity: row.quantity, description: clean(row.description), reference: clean(row.reference, 80), date: row.date || '' };
 });
 const seen = new Map<string, string>();
 const movements: ParsedMovement[] = [];
 for (const raw of data.movements) {
  const material = supplyPn(raw.material);
  if (!validMaterial(material)) throw Error('Há um material inválido na MB51 da conferência.');
  const row = { ...sanitizeMovement(raw), material, description: clean(raw.description) };
  const key = JSON.stringify([row.plant, row.document, row.year, row.item]);
  if (row.item) {
   const signature = JSON.stringify(row);
   if (seen.has(key)) { if (seen.get(key) !== signature) throw Error('Há itens de documento conflitantes na MB51. Corrija a extração antes de salvar.'); continue; }
   seen.set(key, signature);
  }
  movements.push(row);
 }
 const result = { from: data.from, to: data.to, requestSource, movementSource, requests, movements, confirmed: true };
 if (JSON.stringify(result).length > 12_000_000) throw Error('A conferência excede 12 MB. Reduza o período da extração.');
 return result;
}

export type ReceiptState = 'over' | 'within' | 'pending' | 'unlinked' | 'review';
export const RECEIPT_LABELS: Record<ReceiptState, string> = { over: 'Acima do solicitado', within: 'Dentro do solicitado', pending: 'Entrega pendente', unlinked: 'Sem solicitação vinculada', review: 'Conferir documentos' };
export type Receipt = { key: string; material: string; description: string; unit: string; origin: string; requested: number | null; received: number; reversed: number; returned: number; returnReversed: number; net: number; excess: number | null; pending: number | null; references: string[]; state: ReceiptState; proof: Transfer[] };

/** Compara por PN + unidade + origem, no mesmo período. Nunca compensa excesso de um depósito com falta de outro. */
export function receiptReport(data: SupplyData | null) {
 const groups = new Map<string, Receipt>(), uncertain = new Set<string>(), uncertainMaterial = new Set<string>();
 let unresolved = 0, outsidePlant = 0;
 const ready = data?.confirmed === true && iso(data.from) && iso(data.to) && data.from <= data.to && !!data.requestSource && !!data.movementSource;
 if (!data || !ready) return { rows: [] as Receipt[], ready: false, unresolved, outsidePlant };
 const group = (material: string, unit: string, origin: string, description = '') => {
  const key = JSON.stringify([supplyKey(material, unit), origin]);
  let row = groups.get(key);
  if (!row) { row = { key, material, description, unit, origin, requested: null, received: 0, reversed: 0, returned: 0, returnReversed: 0, net: 0, excess: null, pending: null, references: [], state: 'unlinked', proof: [] }; groups.set(key, row); }
  return row;
 };
 for (const row of data.requests) {
  if (row.date && !inPeriod(row.date, data)) continue;
  const found = group(row.material, row.unit, row.origin, row.description);
  found.requested = round((found.requested || 0) + row.quantity);
  if (row.reference && !found.references.includes(row.reference)) found.references.push(row.reference);
 }
 const batches = new Map<string, ParsedMovement[]>();
 for (const row of data.movements) {
  if (!['311', '312', '313', '314', '315', '316', '301', '302'].includes(row.type)) continue;
  if (row.plant && row.plant !== 'BR02') { outsidePlant++; continue; }
  // Dates of entry are not posting dates; mixing the two can move an item across periods.
  if (row.postingDate && !inPeriod(row.postingDate, data)) continue;
  const key = supplyKey(row.material, row.unit);
  if (!row.plant || !row.postingDate || !row.year || !row.item || !row.unit || row.quantity === null || row.special || !['311', '312'].includes(row.type)) {
   uncertain.add(key); if(!row.unit)uncertainMaterial.add(supplyPn(row.material));
   group(row.material,row.unit,row.depot==='7000'?row.counterDepot||'Não identificada':row.depot||'Não identificada',row.description);
   unresolved++; continue;
  }
  const batch = JSON.stringify([key, row.plant, row.batch]);
  const lines=batches.get(batch)||[];lines.push(row);batches.set(batch,lines);
 }
 for (const movements of batches.values()) {
  for (const transfer of transfersOf(movements)) {
   if (transfer.from !== '7000' && transfer.to !== '7000') {
    if (!transfer.from || !transfer.to) { uncertain.add(supplyKey(movements[0].material, transfer.unit)); group(movements[0].material,transfer.unit,'Não identificada',movements[0].description); unresolved++; }
    continue;
   }
   const material = movements[0].material, key = supplyKey(material, transfer.unit);
   const nonAdjacent=transfer.paired&&Math.abs(Number(transfer.items[0])-Number(transfer.items[1]))!==1&&!transfer.lines.some(line=>line.counterDepot);
   const inconsistentCounter=transfer.paired&&transfer.lines.some(line=>line.counterDepot&&line.counterDepot!==((line.quantity||0)<0?transfer.to:transfer.from));
   if (!transfer.from || !transfer.to || transfer.from === transfer.to || nonAdjacent || inconsistentCounter || transfer.lines.some(line => line.postingDate !== transfer.lines[0].postingDate)) { uncertain.add(key); group(material,transfer.unit,'Não identificada',movements[0].description); unresolved++; continue; }
   const origin = transfer.to === '7000' ? transfer.from : transfer.to;
   const found = group(material, transfer.unit, origin, movements[0].description);
   const incoming = transfer.to === '7000', reversal = transfer.type === '312';
   const field = incoming ? (reversal ? 'returnReversed' : 'received') : (reversal ? 'reversed' : 'returned');
   found[field] = round(found[field] + transfer.quantity);
   found.proof.push({ ...transfer, date: transfer.lines[0].postingDate });
  }
 }
 for (const row of groups.values()) {
  row.net = round(row.received - row.reversed - row.returned + row.returnReversed);
  if (uncertain.has(supplyKey(row.material, row.unit)) || uncertainMaterial.has(supplyPn(row.material)) || row.net < 0) row.state = 'review';
  else if (row.requested === null) row.state = 'unlinked';
  else {
   row.excess = round(Math.max(0, row.net - row.requested));
   row.pending = round(Math.max(0, row.requested - row.net));
   row.state = row.excess > 0 ? 'over' : row.pending > 0 ? 'pending' : 'within';
  }
 }
 return { rows: [...groups.values()], ready, unresolved, outsidePlant };
}

export type ManagementItem = { key: string; material: string; description: string; unit: string; stock: StockProjectsReport['items'][number] | null; receipts: Receipt[]; receiptExcess: number | null; receiptValue: number | null; priority: 'over' | 'surplus' | 'review' | 'pending' | 'clear' };
export function supplyManagement(stock: StockProjectsReport | null, data: SupplyData | null) {
 const receipts = receiptReport(data), items = new Map<string, ManagementItem>();
 const add = (material: string, unit: string, description: string) => {
  const key = supplyKey(material, unit);
  if (!items.has(key)) items.set(key, { key, material, unit, description, stock: null, receipts: [], receiptExcess: null, receiptValue: null, priority: 'clear' });
  return items.get(key)!;
 };
 for (const item of stock?.items || []) add(item.material, item.unit, item.description).stock = item;
 for (const receipt of receipts.rows) add(receipt.material, receipt.unit, receipt.description).receipts.push(receipt);
 for (const item of items.values()) {
  const excess = item.receipts.reduce((sum, row) => sum + (row.excess || 0), 0);
  item.receiptExcess = item.receipts.some(row => row.excess !== null) ? round(excess) : null;
  const price = item.stock?.unitValue;
  item.receiptValue = price !== null && price !== undefined && price >= 0 && item.receiptExcess !== null ? round(price * item.receiptExcess) : null;
  item.priority = excess > 0 ? 'over' : (item.stock?.returnQty || 0) > 0 ? 'surplus' : !item.stock || item.stock.state === 'review' || item.receipts.some(row => ['review', 'unlinked'].includes(row.state)) || !receipts.ready ? 'review' : item.receipts.some(row => row.state === 'pending') ? 'pending' : 'clear';
 }
 const order = ['over', 'surplus', 'review', 'pending', 'clear'];
 const rows = [...items.values()].sort((a, b) => order.indexOf(a.priority) - order.indexOf(b.priority) || (b.receiptValue || b.stock?.returnValue || 0) - (a.receiptValue || a.stock?.returnValue || 0) || a.material.localeCompare(b.material));
 return { items: rows, receipts, over: rows.filter(row => (row.receiptExcess || 0) > 0), surplus: rows.filter(row => (row.stock?.returnQty || 0) > 0), review: rows.filter(row => !row.stock||row.stock.state==='review'||row.receipts.some(receipt=>['review','unlinked'].includes(receipt.state))||row.priority==='review'), pending: rows.filter(row => row.receipts.some(receipt=>receipt.state==='pending')) };
}

/** Quantidades de unidades diferentes nunca são somadas num indicador. Valores dos dois alertas também não são somados. */
export function supplyExport(report: ReturnType<typeof supplyManagement>) {
 return {
  summary: report.items.map(item => ({ Material: item.material, Descrição: item.description, Unidade: item.unit, Alerta: item.priority === 'over' ? 'Acima do solicitado' : item.priority === 'surplus' ? 'Saldo além da montagem' : item.priority === 'review' ? 'Conferir dados' : item.priority === 'pending' ? 'Entrega pendente' : 'Sem desvio identificado', 'Saldo 7000': item.stock?.balance ?? null, 'Necessidade restante': item.stock?.demand ?? null, 'Saldo excedente': item.stock?.returnQty ?? null, 'Valor saldo excedente (R$)': item.stock?.returnValue ?? null, 'Entrega acima do solicitado': item.receiptExcess, 'Valor estimado entrega excedente (R$)': item.receiptValue, Projetos: item.stock?.uses.map(use => use.label).join(' | ') || '', Origens: item.receipts.map(row => row.origin).join(' / ') })),
  receipts: report.items.flatMap(item => item.receipts.map(row => ({ Material: row.material, Unidade: row.unit, Origem: row.origin, Destino: '7000', Solicitado: row.requested, 'Recebido bruto': row.received, 'Estorno recebimento': row.reversed, Devolvido: row.returned, 'Estorno devolução': row.returnReversed, 'Recebido líquido': row.net, 'Acima do solicitado': row.excess, 'Falta entregar': row.pending, Situação: RECEIPT_LABELS[row.state], Solicitações: row.references.join(' / ') }))),
  documents: report.items.flatMap(item => item.receipts.flatMap(row => row.proof.map(proof => ({ Material: row.material, Unidade: row.unit, Documento: proof.document, Ano: proof.year, Itens: proof.items.join('/'), Movimento: proof.type, Origem: proof.from, Destino: proof.to, Quantidade: proof.quantity, 'Data lançamento': proof.date, Usuário: proof.user, 'Origem comprovada': proof.paired ? 'Par saída/entrada' : 'Depósito receptor na MB51' })))),
 };
}
