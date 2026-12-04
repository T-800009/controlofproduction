/**
 * Lê o Excel "Baixar Excel" da aba SCRAP FORM (abas Formulários e Itens) e
 * monta os formulários para recriar no portal com o mesmo número.
 *
 * O Excel não traz o PDF nem as assinaturas: cada formulário volta como
 * rascunho, com os itens, OP/VIN, defeito, causa e valores. A situação que
 * estava na planilha (ex.: "Assinado", "Falta Financeiro") fica em Observações.
 */
import { CAUSES, defaultApprovers, scrapSlots, type ScrapFormData, type ScrapItem } from "./scrap-form.ts";

export type SheetRow = Record<string, unknown>;
export type SheetForm = { number: string; data: ScrapFormData; situation: string };
export type SheetImport = { forms: SheetForm[]; warnings: string[] };

export const SHEET_NUMBER = /^SCRAP-(\d{4})-(\d{4,})$/;
const norm = (value: unknown) => String(value ?? "").normalize("NFD").replace(/[̀-ͯ]/g, "").trim().toLowerCase();
const text = (value: unknown) => (value === null || value === undefined ? "" : String(value).trim());

/** Data do Excel: Date, número serial ou "dd/mm/aaaa" / "aaaa-mm-dd" → "aaaa-mm-dd". */
export function sheetDate(value: unknown): string {
  if (value instanceof Date && !Number.isNaN(value.getTime())) {
    // O xlsx entrega meia-noite local; usa os campos locais para não voltar um dia.
    const y = value.getFullYear(), m = value.getMonth() + 1, d = value.getDate();
    return `${y}-${String(m).padStart(2, "0")}-${String(d).padStart(2, "0")}`;
  }
  if (typeof value === "number" && Number.isFinite(value) && value > 20000 && value < 80000) {
    return new Date(Math.round((value - 25569) * 86_400_000)).toISOString().slice(0, 10);
  }
  const raw = text(value);
  let match = raw.match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (match) return `${match[1]}-${match[2]}-${match[3]}`;
  match = raw.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})$/);
  if (match) return `${match[3]}-${match[2].padStart(2, "0")}-${match[1].padStart(2, "0")}`;
  return "";
}

/** Número da planilha: 1436.219, "1.436,22", "R$ 1.436,22" → número. */
export function sheetNumber(value: unknown): number | null {
  if (typeof value === "number") return Number.isFinite(value) ? value : null;
  let raw = text(value).replace(/R\$|\s/g, "");
  if (!raw) return null;
  if (raw.includes(",")) raw = raw.replace(/\./g, "").replace(",", ".");
  const parsed = Number(raw);
  return Number.isFinite(parsed) ? parsed : null;
}

function causeCode(value: unknown) {
  const raw = norm(value);
  if (!raw) return "";
  const found = CAUSES.find((cause) => norm(cause.pt) === raw || norm(cause.en) === raw || cause.code.toLowerCase() === raw);
  return found?.code || "";
}

function pick(row: SheetRow, ...names: string[]) {
  const wanted = names.map(norm);
  for (const [key, value] of Object.entries(row)) if (wanted.includes(norm(key))) return value;
  return undefined;
}

/** "Logística (Gleiber Souza), Financeiro (Rosymara Santos)" → nomes por quadro. */
function pendingNames(value: unknown, formDate: string) {
  const names: Record<string, string> = {};
  for (const match of text(value).matchAll(/([^,(]+)\(([^)]+)\)/g)) {
    const label = norm(match[1]);
    const slot = scrapSlots({ formDate }).find((candidate) => norm(candidate.label) === label);
    if (slot) names[slot.id] = match[2].trim();
  }
  return names;
}

export function readScrapSheet(formRows: SheetRow[], itemRows: SheetRow[], importedOn: string): SheetImport {
  const warnings: string[] = [];
  const items = new Map<string, ScrapItem[]>();
  for (const row of itemRows) {
    const number = text(pick(row, "Nº Scrap Form", "No Scrap Form", "Scrap Form")).toUpperCase();
    if (!number) continue;
    const list = items.get(number) || [];
    const cause = pick(row, "Causa");
    const code = causeCode(cause);
    if (text(cause) && !code) warnings.push(`${number}: causa "${text(cause)}" não reconhecida; o item ficou sem causa.`);
    list.push({
      date: sheetDate(pick(row, "Data do item")),
      material: text(pick(row, "P/N", "Material")),
      quantity: sheetNumber(pick(row, "Quantidade", "Qtd")),
      name: text(pick(row, "Descrição", "Descricao")),
      defect: text(pick(row, "Defeito")),
      cause: code,
      vin: text(pick(row, "VIN")),
      op: text(pick(row, "OP")).replace(/\s+/g, ""),
      unitPrice: sheetNumber(pick(row, "Valor unitário (R$)", "Valor unitario")),
      classification: text(pick(row, "Classe")).toUpperCase(),
    });
    items.set(number, list);
  }
  const forms: SheetForm[] = [];
  const seen = new Set<string>();
  for (const row of formRows) {
    const number = text(pick(row, "Nº Scrap Form", "No Scrap Form", "Scrap Form")).toUpperCase();
    if (!number) continue;
    if (!SHEET_NUMBER.test(number)) {
      warnings.push(`"${number}" não é um número de Scrap Form (SCRAP-aaaa-nnnn); ficou de fora.`);
      continue;
    }
    if (seen.has(number)) {
      warnings.push(`${number} aparece duas vezes na planilha; entrou só a primeira.`);
      continue;
    }
    seen.add(number);
    const list = items.get(number) || [];
    if (!list.length) {
      warnings.push(`${number} não tem itens na aba Itens; ficou de fora.`);
      continue;
    }
    const formDate = sheetDate(pick(row, "Data do formulário", "Data do formulario")) || list[0].date;
    const situation = text(pick(row, "Situação", "Situacao"));
    const prior = text(pick(row, "Observações", "Observacoes"));
    const signedOn = sheetDate(pick(row, "Assinado em"));
    const sentOn = sheetDate(pick(row, "Enviado em"));
    const origin = [
      `Recriado da planilha em ${importedOn}`,
      situation && `situação na planilha: ${situation}`,
      signedOn && `assinado em ${signedOn}`,
      sentOn && `enviado em ${sentOn}`,
    ].filter(Boolean).join("; ") + ".";
    forms.push({
      number,
      situation,
      data: {
        formDate,
        items: list,
        approvers: { ...defaultApprovers(null, scrapSlots({ formDate })), ...pendingNames(pick(row, "Assinaturas pendentes"), formDate) },
        costCenter: text(pick(row, "Centro de custo")),
        sapDocument: text(pick(row, "Documento SAP")),
        pr: text(pick(row, "PR")),
        prDate: sheetDate(pick(row, "Data PR")),
        po: text(pick(row, "PO")),
        notes: (prior ? `${prior}\n${origin}` : origin).slice(0, 500),
      },
    });
  }
  for (const number of items.keys()) if (!seen.has(number) && SHEET_NUMBER.test(number)) warnings.push(`${number} tem itens, mas não está na aba Formulários; ficou de fora.`);
  return { forms, warnings };
}
