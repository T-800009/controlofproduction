import {
  PDFArray,
  PDFDict,
  PDFDocument,
  PDFHexString,
  PDFName,
  PDFNumber,
  PDFRawStream,
  PDFRef,
  PDFString,
  StandardFonts,
  degrees,
  concatTransformationMatrix,
  drawObject,
  decodePDFRawStream,
  drawText,
  popGraphicsState,
  pushGraphicsState,
  rgb,
  type PDFFont,
  type PDFPage,
} from "pdf-lib";
import { checkCmsSignature, sha256Hex } from "./pdf-signature.ts";
import { bytesToBase64 } from "./base64.ts";
import { SCRAP_FORM_LOGO_JPEG } from "./scrap-logo.ts";
import { pdfInfoRef, preparePdfForSigning } from "./pdf-incremental.ts";
import { pageText } from "./pdf-text.ts";
import { CC_SINGLE_PAGE_ROWS, CC_TITLE, MAX_CC_ITEMS, ccItemTotal, ccLayout, ccTotals, periodLabel, type CcFormData } from "./cc-form.ts";
import {
  CAUSES,
  CC_SLOTS,
  ccSlots,
  type DocKind,
  MAX_ITEMS,
  MAX_PDF_BYTES,
  SLOTS,
  accepted,
  assignScrapQuality,
  pcpRequired,
  scrapSlots,
  sanitizeFormData,
  isSlotId,
  brDate,
  formTotal,
  itemTotal,
  requiredSlots,
  slotFromFieldName,
  slotById,
  type ScrapFormData,
  type ScrapSignature,
  type SlotId,
} from "./scrap-form.ts";

/**
 * PDF do Scrap Form: uma página Carta paisagem, no layout do formulário da
 * equipe. Os quadros ficam livres para assinatura manual com certificado no
 * Adobe. Campos automáticos só são usados ao conferir formatos antigos.
 */

export const PAGE = { width: 792, height: 612, margin: 36 };
const CONTENT_WIDTH = PAGE.width - PAGE.margin * 2;
/** Quadros de aprovação: coluna de rótulos + uma coluna para cada responsável. */
export const APPROVAL = { label: 70, slot: (CONTENT_WIDTH - 70) / SLOTS.length };
/** Marca gravada no PDF para reconhecer o formulário ao receber de volta. */
export const FORM_KEY = "WBYDScrapForm";
const BOXES_KEY = "WBYDSignatureBoxes";
const APPROVAL_LAYOUT_KEY = "WBYDApprovalLayout";
// Identificador preservado para reconhecer os PDFs já emitidos com cinco quadros.
const APPROVAL_LAYOUT_VERSION = "PCP-before-finance-2026-10";
/** Dados do formulário (JSON em base64) para o PDF voltar ao portal exatamente como foi emitido. */
export const DATA_KEY = "WBYDData";

type Column = { key: string; label: string[]; width: number; align: "left" | "center" | "right" };
const COLUMNS: Column[] = [
  { key: "date", label: ["DATE"], width: 50, align: "center" },
  { key: "material", label: ["P/N SAP"], width: 62, align: "center" },
  { key: "quantity", label: ["QTD"], width: 28, align: "center" },
  { key: "name", label: ["Name"], width: 130, align: "left" },
  { key: "defect", label: ["DESCRIPTION OF THE DEFECT"], width: 170, align: "left" },
  { key: "vin", label: ["N° VIN"], width: 38, align: "center" },
  { key: "op", label: ["Production", "Order"], width: 62, align: "center" },
  { key: "cause", label: ["CAUSE"], width: 36, align: "center" },
  { key: "unitPrice", label: ["UNIT PRICE"], width: 58, align: "right" },
  { key: "total", label: ["TOTAL", "VALUE"], width: 58, align: "right" },
  { key: "classification", label: ["CLASS"], width: 28, align: "center" },
];

const BLACK = rgb(0, 0, 0);
const GRAY = rgb(0.84, 0.84, 0.84);
const LIGHT = rgb(0.95, 0.95, 0.95);
const MUTED = rgb(0.38, 0.38, 0.38);
const RED = rgb(0.78, 0.07, 0.11);

const money = (value: number | null) =>
  value === null ? "" : value.toLocaleString("pt-BR", { style: "currency", currency: "BRL" }).replace(/ /g, " ");
const quantity = (value: number | null) => (value === null ? "" : value.toLocaleString("pt-BR", { maximumFractionDigits: 3 }));

/** Fontes padrão do PDF só têm o alfabeto latino (WinAnsi): troca o resto. */
function cleaner(font: PDFFont) {
  const supported = new Set(font.getCharacterSet());
  return (value: string) =>
    String(value ?? "")
      .normalize("NFC")
      .replace(/[‘’‛]/g, "'")
      .replace(/[“”]/g, '"')
      .replace(/[–—−]/g, "-")
      .replace(/…/g, "...")
      .replace(/[   ]/g, " ")
      .replace(/\s+/g, " ")
      .trim()
      .split("")
      .map((char) => (supported.has(char.codePointAt(0)!) ? char : "?"))
      .join("");
}

type Fonts = { regular: PDFFont; bold: PDFFont; clean: (value: string) => string };
type TextOptions = { size?: number; min?: number; bold?: boolean; align?: "left" | "center" | "right"; lines?: number; color?: ReturnType<typeof rgb> };

function wrap(font: PDFFont, text: string, size: number, width: number) {
  const words = text.split(" ");
  const lines: string[] = [];
  let line = "";
  for (const word of words) {
    const next = line ? line + " " + word : word;
    if (font.widthOfTextAtSize(next, size) <= width || !line) line = next;
    else {
      lines.push(line);
      line = word;
    }
  }
  if (line) lines.push(line);
  return lines;
}
function truncate(font: PDFFont, text: string, size: number, width: number) {
  if (font.widthOfTextAtSize(text, size) <= width) return text;
  let out = text;
  while (out.length > 1 && font.widthOfTextAtSize(out + "...", size) > width) out = out.slice(0, -1);
  return out.trimEnd() + "...";
}

/** Escreve dentro da célula: reduz a fonte e quebra linha até caber. */
function cell(page: PDFPage, fonts: Fonts, raw: string, x: number, y: number, width: number, height: number, options: TextOptions = {}) {
  const font = options.bold ? fonts.bold : fonts.regular;
  const text = fonts.clean(raw);
  if (!text) return;
  const pad = 2.5;
  const inner = width - pad * 2;
  const base = options.size ?? 7;
  const min = options.min ?? 4.6;
  const maxLines = options.lines ?? 2;
  let size = base;
  let lines = [text];
  let fitted = false;
  // 1º uma linha só, reduzindo um pouco; 2º quebra em até `maxLines` linhas.
  for (size = base; size >= Math.max(min, base - 1.2) - 0.001; size -= 0.2)
    if (font.widthOfTextAtSize(text, size) <= inner) {
      fitted = true;
      break;
    }
  if (!fitted && maxLines > 1)
    for (size = base; size >= min - 0.001; size -= 0.2) {
      const wrapped = wrap(font, text, size, inner);
      if (wrapped.length <= maxLines && wrapped.every((line) => font.widthOfTextAtSize(line, size) <= inner) && wrapped.length * size * 1.12 <= height - 1) {
        lines = wrapped;
        fitted = true;
        break;
      }
    }
  if (!fitted && maxLines === 1)
    for (size = base; size >= min - 0.001; size -= 0.2)
      if (font.widthOfTextAtSize(text, size) <= inner) {
        fitted = true;
        break;
      }
  if (!fitted) {
    size = min;
    const wrapped = maxLines > 1 ? wrap(font, text, size, inner) : [text];
    lines = wrapped.slice(0, maxLines);
    const rest = wrapped.slice(maxLines - 1).join(" ");
    lines[lines.length - 1] = truncate(font, wrapped.length > maxLines ? rest : lines[lines.length - 1], size, inner);
  }
  const leading = size * 1.12;
  const block = lines.length * leading;
  let baseline = y + height / 2 + block / 2 - size * 0.86;
  for (const line of lines) {
    const lineWidth = font.widthOfTextAtSize(line, size);
    const left = options.align === "center" ? x + (width - lineWidth) / 2 : options.align === "right" ? x + width - pad - lineWidth : x + pad;
    page.drawText(line, { x: left, y: baseline, size, font, color: options.color ?? BLACK });
    baseline -= leading;
  }
}
function box(page: PDFPage, x: number, y: number, width: number, height: number, fill?: ReturnType<typeof rgb>) {
  page.drawRectangle({ x, y, width, height, borderColor: BLACK, borderWidth: 0.6, ...(fill ? { color: fill } : {}) });
}

export type ScrapPdfInput = { number: string; data: ScrapFormData; generatedAt?: Date; signatureFields?: boolean };

function base64Bytes(value: string) {
  const binary = atob(value);
  return Uint8Array.from(binary, (char) => char.charCodeAt(0));
}

export async function buildScrapPdf({ number, data: draft, generatedAt = new Date(), signatureFields = false }: ScrapPdfInput): Promise<Uint8Array> {
  const data = assignScrapQuality(draft, number);
  if (data.items.length > MAX_ITEMS) throw Error(`Use no máximo ${MAX_ITEMS} itens por formulário.`);
  const doc = await PDFDocument.create();
  const page = doc.addPage([PAGE.width, PAGE.height]);
  const regular = await doc.embedFont(StandardFonts.Helvetica);
  const bold = await doc.embedFont(StandardFonts.HelveticaBold);
  const fonts: Fonts = { regular, bold, clean: cleaner(regular) };
  const left = PAGE.margin;
  const top = PAGE.height - PAGE.margin;

  // Cabeçalho: logotipo, título e número do formulário.
  const logo = await doc.embedJpg(base64Bytes(SCRAP_FORM_LOGO_JPEG));
  page.drawImage(logo, { x: left, y: top - 30, width: 55, height: 30 });
  const title = "Scrap Form";
  page.drawText(title, { x: PAGE.width / 2 - bold.widthOfTextAtSize(title, 18) / 2, y: top - 22, size: 18, font: bold });
  const subtitle = "Formulário de SCRAP A-B";
  page.drawText(subtitle, { x: PAGE.width / 2 - regular.widthOfTextAtSize(subtitle, 7.5) / 2, y: top - 33, size: 7.5, font: regular, color: MUTED });
  const numberText = fonts.clean(`Nº ${number}`);
  page.drawText(numberText, { x: left + CONTENT_WIDTH - bold.widthOfTextAtSize(numberText, 10), y: top - 12, size: 10, font: bold, color: RED });
  const dateText = fonts.clean(`DATE ${brDate(data.formDate)}`);
  page.drawText(dateText, { x: left + CONTENT_WIDTH - regular.widthOfTextAtSize(dateText, 8), y: top - 24, size: 8, font: regular });

  // Tabela de itens.
  const headerHeight = 24;
  const rows = Math.max(12, data.items.length);
  // Espaço até o rodapé descontando total, legenda e aprovação: linhas entre 15 e 20 pt.
  const available = top - 42 - headerHeight - (PAGE.margin + 15 + 16 + 28 + 22 + 113);
  const rowHeight = Math.max(15, Math.min(20, Math.floor(available / rows)));
  const textSize = rowHeight >= 18 ? 7.3 : 6.6;
  let y = top - 42 - headerHeight;
  let x = left;
  for (const column of COLUMNS) {
    box(page, x, y, column.width, headerHeight, GRAY);
    cell(page, fonts, column.label.join(" "), x, y, column.width, headerHeight, { bold: true, align: "center", size: 7, min: 5.5 });
    x += column.width;
  }
  for (let index = 0; index < rows; index++) {
    y -= rowHeight;
    const item = data.items[index];
    const values: Record<string, string> = item
      ? {
          date: brDate(item.date),
          material: item.material,
          quantity: quantity(item.quantity),
          name: item.name,
          defect: item.defect,
          vin: item.vin,
          op: item.op,
          cause: item.cause,
          unitPrice: money(item.unitPrice),
          total: money(itemTotal(item)),
          classification: item.classification,
        }
      : {};
    x = left;
    for (const column of COLUMNS) {
      box(page, x, y, column.width, rowHeight);
      if (item)
        cell(page, fonts, values[column.key] || "", x, y, column.width, rowHeight, {
          align: column.align,
          size: column.key === "cause" || column.key === "classification" ? 7.8 : textSize,
          bold: column.key === "cause" || column.key === "classification",
          lines: column.key === "name" || column.key === "defect" ? 2 : 1,
        });
      x += column.width;
    }
  }
  // Total do formulário, embaixo de UNIT PRICE / TOTAL VALUE.
  y -= rowHeight;
  const priceX = left + COLUMNS.slice(0, 8).reduce((sum, column) => sum + column.width, 0);
  box(page, priceX, y, COLUMNS[8].width, rowHeight, LIGHT);
  cell(page, fonts, "TOTAL", priceX, y, COLUMNS[8].width, rowHeight, { bold: true, align: "right", size: 7 });
  box(page, priceX + COLUMNS[8].width, y, COLUMNS[9].width, rowHeight, LIGHT);
  cell(page, fonts, money(formTotal(data)), priceX + COLUMNS[8].width, y, COLUMNS[9].width, rowHeight, { bold: true, align: "right", size: 7, min: 5 });
  const itemCount = `${data.items.length} item(s)`;
  page.drawText(itemCount, { x: left, y: y + 4.5, size: 6.5, font: regular, color: MUTED });

  // Legenda das causas.
  y -= 16;
  const captionTitle = "CAPTION";
  page.drawText(captionTitle, { x: PAGE.width / 2 - bold.widthOfTextAtSize(captionTitle, 9) / 2, y, size: 9, font: bold });
  y -= 6 + 22;
  const captionWidth = CONTENT_WIDTH / CAUSES.length;
  CAUSES.forEach((cause, index) => {
    box(page, left + index * captionWidth, y, captionWidth, 22);
    cell(page, fonts, `( ${cause.code} ) ${cause.en}`, left + index * captionWidth, y, captionWidth, 22, { align: "center", size: 6.8, lines: 2 });
  });

  // Aprovação: quadros identificados, com campos digitais só no formato legado.
  y -= 16;
  const approvalTitle = "APPROVAL";
  page.drawText(approvalTitle, { x: PAGE.width / 2 - bold.widthOfTextAtSize(approvalTitle, 9) / 2, y, size: 9, font: bold });
  const required = new Set(requiredSlots(data).map((slot) => slot.id));
  const approvalSlots = scrapSlots(data);
  const approval = { ...APPROVAL, slot: (CONTENT_WIDTH - APPROVAL.label) / approvalSlots.length };
  const rowsSpec = [
    { label: "Responsible", height: 15 },
    { label: "Name", height: 15 },
    { label: "DATE:", height: 15 },
    { label: "Signature", height: 46 },
  ];
  y -= 6;
  const boxes: string[] = [];
  for (const row of rowsSpec) {
    y -= row.height;
    box(page, left, y, approval.label, row.height, GRAY);
    cell(page, fonts, row.label, left, y, approval.label, row.height, { bold: true, align: "center", size: 7 });
    approvalSlots.forEach((slot, index) => {
      const slotX = left + approval.label + index * approval.slot;
      const active = required.has(slot.id);
      box(page, slotX, y, approval.slot, row.height, active ? undefined : LIGHT);
      if (row.label === "Responsible") cell(page, fonts, `${slot.order} . ${slot.role}`, slotX, y, approval.slot, row.height, { align: "center", size: 7 });
      if (row.label === "Name") cell(page, fonts, active ? data.approvers[slot.id] || slot.defaultName : "N/A (Class C)", slotX, y, approval.slot, row.height, { align: "center", size: 7.2, color: active ? BLACK : MUTED });
      if (row.label === "Signature") {
        if (!active) {
          cell(page, fonts, "Não se aplica: todos os itens são classe C", slotX, y, approval.slot, row.height, { align: "center", size: 6.5, color: MUTED });
          return;
        }
        boxes.push(signatureField(doc, page, slot, data.approvers[slot.id] || slot.defaultName, [slotX + 2, y + 2, slotX + approval.slot - 2, y + row.height - 2], regular, signatureFields));
      }
    });
  }

  // A cópia para assinatura é recriada no Worker. O rodapé deve ser igual no navegador e no servidor.
  const stamp = generatedAt.toLocaleString("pt-BR", { timeZone: "America/Sao_Paulo", day: "2-digit", month: "2-digit", year: "numeric", hour: "2-digit", minute: "2-digit" });
  const footer = fonts.clean(
    `${number} · gerado no Controle de Produção WBYD em ${stamp} · ${signatureFields ? "cada responsável assina com o ID digital clicando no campo do seu quadro" : "Adobe: Usar um certificado > Assinar digitalmente; selecione seu quadro"}`,
  );
  page.drawText(footer, { x: left, y: PAGE.margin - 14, size: 6.2, font: regular, color: MUTED });
  page.drawText("Página 1/1", { x: left + CONTENT_WIDTH - regular.widthOfTextAtSize("Página 1/1", 6.2), y: PAGE.margin - 14, size: 6.2, font: regular, color: MUTED });

  return finish(doc, { title: `Scrap Form ${number}`, subject: "Formulário de SCRAP A-B", keyword: "Scrap Form", number, generatedAt, boxes, kind: "scrap", data });
}

/** Campo de assinatura digital vazio, com o nome do quadro. Devolve o quadro para o Info do PDF. */
function signatureField(doc: PDFDocument, page: PDFPage, slot: { id: SlotId; field: string; order: string; role: string }, name: string, rect: number[], font: PDFFont, interactive = true) {
  const position = `${slot.id}:${rect.map((value) => value.toFixed(1)).join(",")}`;
  // A posição continua disponível para reconhecer a assinatura criada no Adobe,
  // sem criar AcroForm, Widget, /V ou ações automáticas no PDF novo.
  if (!interactive) return position;
  const width = rect[2] - rect[0], height = rect[3] - rect[1];
  // Aparência própria: o leitor não precisa reconstruir o campo ao abrir/salvar.
  // /V fica ausente até a assinatura real; nunca criamos uma assinatura vazia.
  const hint = "Assinar digitalmente";
  const appearance = doc.context.register(doc.context.formXObject(drawText(font.encodeText(hint), {
    font: "SigHint", size: 7, color: MUTED, rotate: degrees(0), xSkew: degrees(0), ySkew: degrees(0),
    x: Math.max(2, (width - font.widthOfTextAtSize(hint, 7)) / 2), y: Math.max(2, (height - 7) / 2),
  }), { BBox: [0, 0, width, height], Resources: { Font: { SigHint: font.ref } } }));
  const widget = doc.context.obj({
    Type: "Annot",
    Subtype: "Widget",
    FT: "Sig",
    T: PDFString.of(slot.field),
    TU: PDFHexString.fromText(`${slot.order} ${slot.role}: ${name}`),
    Rect: rect,
    F: 4,
    Ff: 0,
    AP: { N: appearance },
    P: page.ref,
  });
  const ref = doc.context.register(widget);
  page.node.addAnnot(ref);
  const acro = doc.getForm().acroForm;
  acro.addField(ref);
  // SignaturesExist + AppendOnly: assinaturas sucessivas devem ser incrementais.
  acro.dict.set(PDFName.of("SigFlags"), PDFNumber.of(3));
  return position;
}
function finish(doc: PDFDocument, meta: { title: string; subject: string; keyword: string; number: string; generatedAt: Date; boxes: string[]; kind: DocKind; data: unknown }) {
  doc.setTitle(meta.title);
  doc.setSubject(meta.subject);
  doc.setAuthor("Controle de Produção WBYD");
  doc.setCreator("Controle de Produção WBYD");
  doc.setProducer("Controle de Produção WBYD");
  doc.setKeywords([meta.keyword, meta.number]);
  doc.setCreationDate(meta.generatedAt);
  doc.setModificationDate(meta.generatedAt);
  const info = doc.context.lookup(doc.context.trailerInfo.Info, PDFDict);
  info.set(PDFName.of(FORM_KEY), PDFString.of(meta.number));
  if (meta.kind === "scrap" && pcpRequired(meta.data as ScrapFormData)) info.set(PDFName.of(APPROVAL_LAYOUT_KEY), PDFString.of(APPROVAL_LAYOUT_VERSION));
  // Quadros de assinatura ("@n" = página n+1): um campo desenhado à parte só vale se estiver dentro de um deles.
  info.set(PDFName.of(BOXES_KEY), PDFString.of(meta.boxes.join(";")));
  info.set(PDFName.of(DATA_KEY), PDFString.of(bytesToBase64(new TextEncoder().encode(JSON.stringify({ v: 1, kind: meta.kind, number: meta.number, data: meta.data })))));
  return doc.save({ useObjectStreams: false, updateFieldAppearances: false });
}

/* ------------------------------------------------------------------------ */
/* FO.FI.C.007 — Inventory Adjustment (baixa em centro de custo)             */
/* ------------------------------------------------------------------------ */

/** A3 paisagem: a planilha original é larga (11 colunas + quadro de aprovação). */
export const CC_PAGE = { width: 1191, height: 842, margin: 24 };
const CC_COLUMNS: Column[] = [
  { key: "item", label: ["ITEM"], width: 40, align: "center" },
  { key: "company", label: ["COMPANY"], width: 62, align: "center" },
  { key: "plant", label: ["PLANT"], width: 52, align: "center" },
  { key: "wh", label: ["WH"], width: 46, align: "center" },
  { key: "material", label: ["MATERIAL CODE"], width: 92, align: "center" },
  { key: "description", label: ["DESCRIPTION OF MATERIAL"], width: 300, align: "left" },
  { key: "quantity", label: ["QTY"], width: 70, align: "center" },
  { key: "unitCost", label: ["UNIT COST"], width: 95, align: "right" },
  { key: "total", label: ["TOTAL COST"], width: 105, align: "right" },
  { key: "costCenter", label: ["COST CENTER"], width: 90, align: "center" },
  { key: "costCenterDescription", label: ["COST CENTER DESCRIPTION"], width: 191, align: "center" },
];
const REMARK_COLUMNS = [
  { key: "mainReason", label: "INFORM THE MAIN REASON:", width: 230 },
  { key: "reason", label: "REASON:", width: 130 },
  { key: "action", label: "ACTION", width: 232 },
] as const;
const APPROVAL_COLUMNS = [
  { key: "responsible", label: "RESPONSIBLE", width: 120 },
  { key: "name", label: "NAME", width: 150 },
  { key: "signature", label: "SIGNATURE", width: 171 },
  { key: "date", label: "DATE", width: 110 },
] as const;

/** Custo unitário com até 4 casas (média do SAP); o total da linha é o valor exato. */
const unitMoney = (value: number | null) =>
  value === null ? "" : value.toLocaleString("pt-BR", { style: "currency", currency: "BRL", minimumFractionDigits: 2, maximumFractionDigits: 4 }).replace(/\u00a0/g, " ");
export async function buildCcPdf({ number, data, generatedAt = new Date(), signatureFields = false }: { number: string; data: CcFormData; generatedAt?: Date; signatureFields?: boolean }): Promise<Uint8Array> {
  if (data.items.length > MAX_CC_ITEMS) throw Error(`Use no máximo ${MAX_CC_ITEMS} itens por formulário.`);
  const doc = await PDFDocument.create();
  const regular = await doc.embedFont(StandardFonts.Helvetica);
  const bold = await doc.embedFont(StandardFonts.HelveticaBold);
  const fonts: Fonts = { regular, bold, clean: cleaner(regular) };
  const logo = await doc.embedJpg(base64Bytes(SCRAP_FORM_LOGO_JPEG));
  const left = CC_PAGE.margin;
  const width = CC_PAGE.width - CC_PAGE.margin * 2;
  const count = data.items.length;
  const layout = ccLayout(count);
  const totals = ccTotals(data);
  const stamp = generatedAt.toLocaleString("pt-BR", { day: "2-digit", month: "2-digit", year: "numeric", hour: "2-digit", minute: "2-digit" });

  // Cabeçalho: logotipo | título | mês de referência (o número do formulário fica no rodapé e no Info do PDF).
  const headerHeight = 46,
    logoWidth = 110,
    periodWidth = 230,
    tableHeaderHeight = 28,
    totalHeight = 18,
    band = 24,
    subHeader = 26;
  const header = (page: PDFPage, subtitle = "") => {
    const y = CC_PAGE.height - CC_PAGE.margin - headerHeight;
    box(page, left, y, logoWidth, headerHeight);
    page.drawImage(logo, { x: left + (logoWidth - 62) / 2, y: y + (headerHeight - 34) / 2, width: 62, height: 34 });
    box(page, left + logoWidth, y, width - logoWidth - periodWidth, headerHeight);
    cell(page, fonts, CC_TITLE, left + logoWidth, y + (subtitle ? 8 : 0), width - logoWidth - periodWidth, headerHeight - (subtitle ? 8 : 0), { bold: true, align: "center", size: 15, min: 11, lines: 1 });
    if (subtitle) cell(page, fonts, subtitle, left + logoWidth, y + 2, width - logoWidth - periodWidth, 14, { align: "center", size: 8, color: MUTED, lines: 1 });
    box(page, left + width - periodWidth, y, periodWidth, headerHeight);
    cell(page, fonts, periodLabel(data.period), left + width - periodWidth, y, periodWidth, headerHeight, { bold: true, align: "center", size: 14, lines: 1 });
    return y;
  };
  const tableHeader = (page: PDFPage, y: number) => {
    let x = left;
    for (const column of CC_COLUMNS) {
      box(page, x, y, column.width, tableHeaderHeight, GRAY);
      cell(page, fonts, column.label.join(" "), x, y, column.width, tableHeaderHeight, { bold: true, align: "center", size: 7.5, min: 5.5 });
      x += column.width;
    }
  };
  const itemRow = (page: PDFPage, y: number, height: number, item: CcFormData["items"][number] | undefined, index: number) => {
    const values: Record<string, string> = item
      ? {
          item: String(index + 1),
          company: item.company,
          plant: item.plant,
          wh: item.wh,
          material: item.material,
          description: item.description,
          quantity: quantity(item.quantity),
          unitCost: unitMoney(item.unitCost),
          total: money(ccItemTotal(item)),
          costCenter: item.costCenter,
          costCenterDescription: item.costCenterDescription,
        }
      : {};
    let x = left;
    for (const column of CC_COLUMNS) {
      box(page, x, y, column.width, height);
      if (item) cell(page, fonts, values[column.key] || "", x, y, column.width, height, { align: column.align, size: 7.4, bold: column.key === "quantity", lines: column.key === "description" ? 2 : 1 });
      x += column.width;
    }
  };
  const totalRow = (page: PDFPage, y: number, label: string) => {
    const span = CC_COLUMNS.slice(0, 6).reduce((sum, column) => sum + column.width, 0);
    box(page, left, y, span, totalHeight);
    cell(page, fonts, label, left, y, span, totalHeight, { bold: true, align: "center", size: 8.5, lines: 1 });
    let x = left + span;
    CC_COLUMNS.slice(6).forEach((column) => {
      box(page, x, y, column.width, totalHeight);
      if (column.key === "quantity") cell(page, fonts, quantity(totals.quantity), x, y, column.width, totalHeight, { bold: true, align: "center", size: 8.5 });
      if (column.key === "total") cell(page, fonts, money(totals.cost), x, y, column.width, totalHeight, { bold: true, align: "right", size: 8.5 });
      x += column.width;
    });
  };
  const footer = (page: PDFPage, y: number, pageNumber: number, signing: boolean) => {
    const origin = data.scrapForms.length ? ` · origem: ${data.scrapForms.join(", ")}` : "";
    const note = signing ? (signatureFields ? " · cada responsável assina com o ID digital clicando no campo do seu quadro" : " · Adobe: Usar um certificado > Assinar digitalmente; selecione seu quadro") : "";
    page.drawText(fonts.clean(`${number} · gerado no Controle de Produção WBYD em ${stamp}${pageNumber === 1 ? origin : ""}${note}`.slice(0, 260)), { x: left, y, size: 6.5, font: regular, color: MUTED });
    const label = `Página ${pageNumber}/${layout.pages}`;
    page.drawText(label, { x: left + width - regular.widthOfTextAtSize(label, 6.5), y, size: 6.5, font: regular, color: MUTED });
  };
  // REMARKS (motivo) | APPROVAL (assinaturas obrigatórias), a partir de y (topo do quadro). Devolve o fim.
  const boxes: string[] = [];
  const approval = (page: PDFPage, pageIndex: number, top: number, approvalHeight: number) => {
    let y = top - band;
    const remarksWidth = REMARK_COLUMNS.reduce((sum, column) => sum + column.width, 0);
    box(page, left, y, remarksWidth, band, GRAY);
    cell(page, fonts, "REMARKS:", left, y, remarksWidth, band, { bold: true, size: 9, lines: 1 });
    box(page, left + remarksWidth, y, width - remarksWidth, band, GRAY);
    cell(page, fonts, "APPROVAL :", left + remarksWidth, y, 110, band, { bold: true, size: 9, lines: 1 });
    cell(page, fonts, "Obs: Mandatory signatures", left + remarksWidth + 110, y, 260, band, { bold: true, size: 9, lines: 1 });
    y -= subHeader;
    let x = left;
    for (const column of [...REMARK_COLUMNS, ...APPROVAL_COLUMNS]) {
      box(page, x, y, column.width, subHeader, GRAY);
      cell(page, fonts, column.label, x, y, column.width, subHeader, { bold: true, align: column.key === "action" || column.key === "responsible" ? "left" : "center", size: 7.5, lines: 1 });
      x += column.width;
    }
    const blockTop = y;
    const blockHeight = approvalHeight * 4;
    x = left;
    for (const column of REMARK_COLUMNS) {
      box(page, x, blockTop - blockHeight, column.width, blockHeight);
      cell(page, fonts, data[column.key], x, blockTop - blockHeight, column.width, blockHeight, { align: "center", size: 10, min: 6.5, lines: 18 });
      x += column.width;
    }
    ccSlots(data).forEach((slot, index) => {
      const rowY = blockTop - approvalHeight * (index + 1);
      let columnX = left + remarksWidth;
      for (const column of APPROVAL_COLUMNS) {
        box(page, columnX, rowY, column.width, approvalHeight);
        if (column.key === "responsible") cell(page, fonts, `${slot.order} . ${slot.role}`, columnX, rowY, column.width, approvalHeight, { size: 8, lines: 2 });
        if (column.key === "name") cell(page, fonts, data.approvers[slot.id], columnX, rowY, column.width, approvalHeight, { align: "center", size: 8.5, lines: 2 });
        if (column.key === "signature") {
          const field = signatureField(doc, page, slot, data.approvers[slot.id], [columnX + 2, rowY + 2, columnX + column.width - 2, rowY + approvalHeight - 2], regular, signatureFields);
          boxes.push(pageIndex ? `${field}@${pageIndex}` : field);
        }
        if (column.key === "date") cell(page, fonts, "_____/_____/__________", columnX, rowY, column.width, approvalHeight, { align: "center", size: 8, color: MUTED, lines: 1 });
        columnX += column.width;
      }
    });
    return blockTop - blockHeight;
  };
  const approvalSpace = band + subHeader;

  if (count <= CC_SINGLE_PAGE_ROWS) {
    // Página única: tabela com pelo menos 10 linhas e o quadro de aprovação logo abaixo.
    const page = doc.addPage([CC_PAGE.width, CC_PAGE.height]);
    let y = header(page) - 8;
    const rows = Math.max(10, count);
    const fixed = headerHeight + 8 + tableHeaderHeight + totalHeight + 10 + approvalSpace + 16;
    const space = CC_PAGE.height - CC_PAGE.margin * 2 - fixed;
    const rowHeight = Math.max(15, Math.min(22, Math.floor((space - 4 * 60) / rows)));
    const approvalHeight = Math.max(60, Math.min(92, Math.floor((space - rowHeight * rows) / 4)));
    y -= tableHeaderHeight;
    tableHeader(page, y);
    for (let index = 0; index < rows; index++) {
      y -= rowHeight;
      itemRow(page, y, rowHeight, data.items[index], index);
    }
    y -= totalHeight;
    totalRow(page, y, "TOTAL");
    footer(page, approval(page, 0, y - 10, approvalHeight) - 12, 1, true);
  } else {
    // Várias páginas: 40 itens por página; TOTAL e assinaturas depois do último item.
    const rowHeight = 16;
    let start = 0;
    layout.chunks.forEach((size, index) => {
      const page = doc.addPage([CC_PAGE.width, CC_PAGE.height]);
      const last = index === layout.chunks.length - 1;
      const range = `itens ${start + 1} a ${start + size} de ${count}`;
      const subtitle = layout.pages === 1 ? "" : index === 0 ? range.replace(/^i/, "I") : `Continuação · ${range}`;
      let y = header(page, subtitle) - 8 - tableHeaderHeight;
      tableHeader(page, y);
      for (let row = 0; row < size; row++) {
        y -= rowHeight;
        itemRow(page, y, rowHeight, data.items[start + row], start + row);
      }
      start += size;
      const signing = layout.approvalPage === index;
      if (last) {
        y -= totalHeight;
        totalRow(page, y, `TOTAL (${count} itens)`);
      } else {
        const next = `Continua na página ${index + 2}`;
        page.drawText(next, { x: left + width - regular.widthOfTextAtSize(next, 8), y: y - 12, size: 8, font: regular, color: MUTED });
      }
      if (signing) {
        const room = y - 10 - approvalSpace - (CC_PAGE.margin + 4);
        approval(page, index, y - 10, Math.max(60, Math.min(80, Math.floor(room / 4))));
      }
      footer(page, CC_PAGE.margin - 8, index + 1, signing);
    });
    if (layout.approvalPage === layout.chunks.length) {
      // Último bloco cheio: as assinaturas ganham uma página só delas.
      const page = doc.addPage([CC_PAGE.width, CC_PAGE.height]);
      const top = header(page, `Aprovação · ${count} itens nas páginas anteriores · total ${money(totals.cost)}`) - 8;
      approval(page, layout.approvalPage, top, 80);
      footer(page, CC_PAGE.margin - 8, layout.pages, true);
    }
  }
  return finish(doc, { title: `${CC_TITLE} ${number}`, subject: "Baixa / ajuste de estoque em centro de custo", keyword: "FO.FI.C.007", number, generatedAt, boxes, kind: "cc", data });
}

/* ------------------------------------------------------------------------ */
/* Leitura do PDF devolvido com assinaturas                                  */
/* ------------------------------------------------------------------------ */

export type SignatureField = { name: string; slot: SlotId | null; signed: boolean };
export type ScrapPdfReading = {
  formNumber: string | null;
  pages: number;
  size: number;
  sha256: string;
  fields: SignatureField[];
  signatures: ScrapSignature[];
};

const decode = (value: unknown) =>
  value instanceof PDFString || value instanceof PDFHexString ? value.decodeText().replace(/\u0000/g, "").trim() : "";
const bytesOf = (value: unknown) => (value instanceof PDFHexString || value instanceof PDFString ? value.asBytes() : null);

/** D:20260506150804-03'00' → ISO */
export function pdfDate(raw: string): string | null {
  const match = raw.match(/^D?:?(\d{4})(\d{2})?(\d{2})?(\d{2})?(\d{2})?(\d{2})?([Zz+-])?(\d{2})?'?(\d{2})?/);
  if (!match) return null;
  const [, year, month = "01", day = "01", hour = "00", minute = "00", second = "00", sign, offsetHour = "00", offsetMinute = "00"] = match;
  let time = Date.UTC(Number(year), Number(month) - 1, Number(day), Number(hour), Number(minute), Number(second));
  if (sign === "+" || sign === "-") time -= (sign === "+" ? 1 : -1) * (Number(offsetHour) * 60 + Number(offsetMinute)) * 60_000;
  return Number.isNaN(time) ? null : new Date(time).toISOString();
}

/** page: índice da página do quadro (0 quando o Info não diz — PDFs antigos têm tudo na página 1). */
type Box = { slot: SlotId; x1: number; y1: number; x2: number; y2: number; page: number };
function parseBoxes(raw: string): Box[] {
  return raw
    .split(";")
    .map((part) => {
      const [slot, rest = ""] = part.split(":");
      const [numbers, pageText] = rest.split("@");
      const [x1, y1, x2, y2] = numbers.split(",").map(Number);
      const page = pageText === undefined ? 0 : Number(pageText);
      return isSlotId(slot) && [x1, y1, x2, y2].every(Number.isFinite) && Number.isInteger(page) && page >= 0 ? { slot, x1, y1, x2, y2, page } : null;
    })
    .filter((box): box is Box => !!box);
}
/** Campo criado à parte no Adobe ("Signature2"): vale o quadro onde ele foi desenhado (na página do quadro). */
export function slotFromPosition(center: { x: number; y: number; page: number }, boxes: Box[]): SlotId | null {
  return boxes.find((box) => center.page === box.page && center.x >= box.x1 && center.x <= box.x2 && center.y >= box.y1 && center.y <= box.y2)?.slot || null;
}

// Layout legado: mantém as quatro posições antigas. PCP é reconhecido pelo
// campo nomeado/quadros gravados, nunca deslocando assinaturas históricas.
const SCRAP_ORDER: SlotId[] = ["production", "quality", "logistics", "finance"];
const CC_ORDER: SlotId[] = ["requester", "manager", "scm", "finance"];
type Placed = { slot: SlotId | null; center: { x: number; y: number; page: number } | null };
type PageBox = { x: number; y: number; width: number; height: number };

/** Lê as bordas da tabela do Excel para reconhecer um quadro mesmo com colunas vazias. */
function legacyScrapBoxes(doc: PDFDocument, page: number): Box[] {
  const { runs, rules = [], height } = pageText(doc, page, true);
  const labels = runs.filter((run) => !run.rotated);
  const titles = ["production supervisor", "responsible for quality", "logistics supervisor", "finance department"];
  const headings = titles.map((title) => labels.filter((run) => run.text.toLowerCase().includes(title)));
  const signatureRows = labels.filter((run) => /^signature$/i.test(run.text));
  for (const label of signatureRows) {
    const first = headings[0].find((run) => run.x > label.x && run.y > label.y && run.y - label.y < height * 0.15);
    if (!first) continue;
    const row = headings.map((runs) => runs.find((run) => run.x > label.x && Math.abs(run.y - first.y) <= Math.max(2, first.size / 2)));
    if (row.some((run, i) => !run || (i > 0 && run.x <= row[i - 1]!.x))) continue;
    const labelX = label.x + label.width / 2;
    const side = rules.filter((rule) => rule.x2 - rule.x1 <= 0.8 && rule.y1 < label.y && rule.y2 > label.y + label.size / 2)
      .map((rule) => (rule.x1 + rule.x2) / 2).sort((a, b) => a - b);
    const columns = [labelX, ...row.map((run) => run!.x + run!.width / 2)].map((x) => ({
      left: side.filter((at) => at < x).at(-1), right: side.find((at) => at > x),
    }));
    if (columns.some(({ left, right }, index) => left === undefined || right === undefined || (index > 0 && Math.abs(left - columns[index - 1].right!) > 0.8))) continue;
    const horizontal = rules.filter((rule) => rule.y2 - rule.y1 <= 0.8 && rule.x1 < labelX && rule.x2 > labelX)
      .map((rule) => (rule.y1 + rule.y2) / 2).sort((a, b) => a - b);
    const y1 = horizontal.filter((y) => y < label.y).at(-1), y2 = horizontal.find((y) => y > label.y);
    if (y1 === undefined || y2 === undefined || y2 - y1 < label.size || y2 >= first.y) continue;
    return columns.slice(1).map(({ left, right }, i) => ({ slot: SCRAP_ORDER[i], x1: left!, x2: right!, y1, y2, page }));
  }
  return [];
}
/**
 * Formulário antigo (feito no Excel, sem os quadros gravados pelo portal): os
 * campos criados no Adobe ("Signature2"…) valem pela ordem na linha de
 * assinaturas — Scrap Form da esquerda para a direita (Produção, Qualidade,
 * Logística, Financeiro), FO.FI.C.007 de cima para baixo (Solicitante, Gestor,
 * Warehouse, Financeiro). Campo com nome do portal (Assinatura_…) fica no próprio
 * quadro e serve de referência; campo fora da página ou fora da linha não vale.
 */
export function legacySlots(placed: Placed[], box: PageBox, kind?: DocKind, page = 0): (SlotId | null)[] {
  const inPage = (entry: Placed) =>
    !!entry.center && entry.center.page === page && entry.center.x >= box.x && entry.center.x <= box.x + box.width && entry.center.y >= box.y && entry.center.y <= box.y + box.height;
  const visible = placed.filter(inPage);
  let resolved = kind;
  if (!resolved) {
    if (placed.some((entry) => entry.slot && CC_ORDER.includes(entry.slot) && entry.slot !== "finance")) resolved = "cc";
    else if (visible.length >= 2) {
      const xs = visible.map((entry) => entry.center!.x),
        ys = visible.map((entry) => entry.center!.y);
      resolved = Math.max(...ys) - Math.min(...ys) > Math.max(...xs) - Math.min(...xs) ? "cc" : "scrap";
    } else resolved = "scrap";
  }
  const order = resolved === "cc" ? CC_ORDER : SCRAP_ORDER;
  const along = (entry: Placed) => (resolved === "cc" ? -entry.center!.y : entry.center!.x);
  const across = (entry: Placed) => (resolved === "cc" ? entry.center!.x : entry.center!.y);
  const tolerance = (resolved === "cc" ? box.width : box.height) * 0.1;
  const middle = visible.map(across).sort((a, b) => a - b)[Math.floor(visible.length / 2)] ?? 0;
  const inRow = (entry: Placed) => inPage(entry) && Math.abs(across(entry) - middle) <= tolerance;
  const result = placed.map((entry) => entry.slot);
  const taken = new Set(placed.map((entry) => entry.slot).filter((slot): slot is SlotId => !!slot && order.includes(slot)));
  let pointer = 0;
  const sequence = placed.map((entry, index) => ({ entry, index })).filter(({ entry }) => inRow(entry) && (!entry.slot || order.includes(entry.slot)));
  sequence.sort((a, b) => along(a.entry) - along(b.entry));
  for (const { entry, index } of sequence) {
    if (entry.slot) {
      pointer = Math.max(pointer, order.indexOf(entry.slot) + 1);
      continue;
    }
    let next = pointer;
    while (next < order.length && taken.has(order[next])) next++;
    if (next >= order.length) continue;
    result[index] = order[next];
    taken.add(order[next]);
    pointer = next + 1;
  }
  return result;
}

type FieldEntry = { name: string; dict: PDFDict; widgets: PDFDict[] };
function collectFields(doc: PDFDocument): FieldEntry[] {
  const acro = doc.catalog.lookup(PDFName.of("AcroForm"));
  if (!(acro instanceof PDFDict)) return [];
  const fields = acro.lookup(PDFName.of("Fields"));
  if (!(fields instanceof PDFArray)) return [];
  const out: FieldEntry[] = [];
  const seen = new Set<PDFDict>();
  const visit = (node: unknown, prefix: string, inheritedType: string) => {
    const dict = node instanceof PDFRef ? doc.context.lookup(node) : node;
    if (!(dict instanceof PDFDict) || seen.has(dict) || seen.size > 500) return;
    seen.add(dict);
    const partial = decode(dict.lookup(PDFName.of("T")));
    const name = partial ? (prefix ? `${prefix}.${partial}` : partial) : prefix;
    const typeValue = dict.lookup(PDFName.of("FT"));
    const type = typeValue instanceof PDFName ? typeValue.asString() : inheritedType;
    const kids = dict.lookup(PDFName.of("Kids"));
    const kidDicts = kids instanceof PDFArray ? kids.asArray().map((kid) => (kid instanceof PDFRef ? doc.context.lookup(kid) : kid)).filter((kid): kid is PDFDict => kid instanceof PDFDict) : [];
    const childFields = kidDicts.filter((kid) => kid.has(PDFName.of("T")));
    if (childFields.length) {
      for (const kid of childFields) visit(kid, name, type);
      return;
    }
    if (type === "/Sig") out.push({ name, dict, widgets: dict.has(PDFName.of("Rect")) ? [dict] : kidDicts });
  };
  for (const field of fields.asArray()) visit(field, "", "");
  return out;
}

function widgetCenter(doc: PDFDocument, widgets: PDFDict[]) {
  const widget = widgets[0];
  const rect = widget?.lookup(PDFName.of("Rect"));
  if (!(rect instanceof PDFArray) || rect.size() < 4) return null;
  const [x1, y1, x2, y2] = rect.asArray().map((value) => (value instanceof PDFNumber ? value.asNumber() : NaN));
  const pages = doc.getPages();
  const pageRef = widget.get(PDFName.of("P"));
  let page = pages.findIndex((candidate) => candidate.ref === pageRef);
  if (page < 0) page = pages.findIndex((candidate) => candidate.node.Annots()?.asArray().some((ref) => doc.context.lookup(ref) === widget));
  return [x1, y1, x2, y2].every(Number.isFinite) ? { x: (x1 + x2) / 2, y: (y1 + y2) / 2, bottom: Math.min(y1, y2), top: Math.max(y1, y2), page } : null;
}

export type PdfSigningInspection = {
  pages: number;
  fields: { name: string; slot: SlotId | null; page: number | null; signed: boolean; available: boolean }[];
  blocked: string[];
  warnings: string[];
};

/** Diagnóstico somente de leitura. Não regrava PDFs nem remove restrições. */
export async function inspectPdfSigning(bytes: Uint8Array): Promise<PdfSigningInspection> {
  if (bytes.length > 30_000_000) throw Error("O PDF passa de 30 MB.");
  const doc = await PDFDocument.load(bytes, { ignoreEncryption: true, updateMetadata: false });
  const result: PdfSigningInspection = { pages: doc.getPageCount(), fields: [], blocked: [], warnings: [] };
  if (doc.isEncrypted) {
    result.blocked.push("O PDF tem proteção por senha. Confira as permissões com o responsável pelo documento no Adobe.");
    return result;
  }
  const entries = collectFields(doc);
  const number = (dict: PDFDict, key: string) => {
    const value = dict.lookup(PDFName.of(key));
    return value instanceof PDFNumber ? value.asNumber() : 0;
  };
  const inheritedFlags = (dict: PDFDict): number => {
    const seen = new Set<PDFDict>();
    for (let node: unknown = dict; node instanceof PDFDict && !seen.has(node); node = node.lookup(PDFName.of("Parent"))) {
      seen.add(node);
      if (node.has(PDFName.of("Ff"))) return number(node, "Ff");
    }
    return 0;
  };
  const transforms = (signature: unknown) => {
    const references = signature instanceof PDFDict ? signature.lookup(PDFName.of("Reference")) : null;
    return references instanceof PDFArray ? references.asArray().map((ref) => doc.context.lookup(ref)).filter((ref): ref is PDFDict => ref instanceof PDFDict) : [];
  };
  const perms = doc.catalog.lookup(PDFName.of("Perms"));
  const certification = perms instanceof PDFDict ? perms.lookup(PDFName.of("DocMDP")) : null;
  if (transforms(certification).some((ref) => {
    const params = ref.lookup(PDFName.of("TransformParams"));
    return ref.lookup(PDFName.of("TransformMethod")) === PDFName.of("DocMDP") && params instanceof PDFDict && number(params, "P") === 1;
  })) result.blocked.push("O documento foi certificado sem permitir novas assinaturas. Solicite ao responsável uma versão que permita as aprovações restantes.");
  const locks = entries.flatMap((entry) => transforms(entry.dict.lookup(PDFName.of("V"))).filter((ref) => ref.lookup(PDFName.of("TransformMethod")) === PDFName.of("FieldMDP")).map((ref) => ref.lookup(PDFName.of("TransformParams")))).filter((params): params is PDFDict => params instanceof PDFDict);
  const locked = (name: string) => locks.some((params) => {
    const action = params.lookup(PDFName.of("Action"));
    const fields = params.lookup(PDFName.of("Fields"));
    const matches = fields instanceof PDFArray && fields.asArray().some((field) => {
      const target = decode(doc.context.lookup(field));
      return target && (name === target || name.startsWith(target + "."));
    });
    return action === PDFName.of("All") || (action === PDFName.of("Include") && matches) || (action === PDFName.of("Exclude") && !matches);
  });
  for (const entry of entries) {
    const signed = entry.dict.lookup(PDFName.of("V")) instanceof PDFDict;
    const center = widgetCenter(doc, entry.widgets);
    const page = center && center.page >= 0 ? doc.getPage(center.page).getMediaBox() : null;
    const visible = !!center && !!page && center.x >= page.x && center.x <= page.x + page.width && center.y >= page.y && center.y <= page.y + page.height && entry.widgets.some((widget) => !(number(widget, "F") & (1 | 2 | 32)));
    const readOnly = !!(inheritedFlags(entry.dict) & 1) || locked(entry.name);
    result.fields.push({ name: entry.name, slot: slotFromFieldName(entry.name), page: center && center.page >= 0 ? center.page + 1 : null, signed, available: !signed && visible && !readOnly && !result.blocked.length });
    if (!signed && readOnly) result.warnings.push(`O campo ${entry.name} está bloqueado para preenchimento. Confira a restrição com o responsável pelo documento.`);
    if (!signed && !visible) result.warnings.push(`O campo ${entry.name} não tem uma área visível na página. Confira o quadro no Adobe.`);
  }
  if (!entries.length) {
    result.warnings.push("Não há campo digital vazio disponível. Se ainda falta uma aprovação, confira o PDF no Adobe em Usar um certificado > Assinar digitalmente e selecione o quadro correto, se as permissões do documento permitirem.");
  }
  return result;
}

function concat(parts: Uint8Array[]) {
  const out = new Uint8Array(parts.reduce((sum, part) => sum + part.length, 0));
  let offset = 0;
  for (const part of parts) {
    out.set(part, offset);
    offset += part.length;
  }
  return out;
}
const HEX = /^[0-9a-fA-F]*$/;
/** O intervalo fora do ByteRange tem de ser exatamente o /Contents desta assinatura. */
function gapMatches(bytes: Uint8Array, b: number, c: number, contents: Uint8Array) {
  if (bytes[b] !== 0x3c || bytes[c - 1] !== 0x3e) return false;
  let hex = "";
  for (let i = b + 1; i < c - 1; i++) {
    const char = bytes[i];
    if (char === 0x20 || char === 0x0a || char === 0x0d || char === 0x09) continue;
    hex += String.fromCharCode(char);
  }
  if (!HEX.test(hex)) return false;
  if (hex.length % 2) hex += "0";
  if (hex.length / 2 !== contents.length) return false;
  for (let i = 0; i < contents.length; i++) if (parseInt(hex.slice(i * 2, i * 2 + 2), 16) !== contents[i]) return false;
  return true;
}

/** Abre o documento para que somente PDFs legíveis sejam guardados para conferência. */
export async function openScrapPdf(bytes: Uint8Array, maxBytes = MAX_PDF_BYTES): Promise<PDFDocument> {
  if (bytes.length > 30_000_000) throw Error("O PDF passa de 30 MB.");
  if (bytes.length > maxBytes) throw Error("O PDF passa de 1,5 MB, o limite do portal.");
  const head = new TextDecoder("latin1").decode(bytes.subarray(0, 1024));
  if (!head.includes("%PDF-")) throw Error("Este arquivo não é um PDF.");
  try {
    const doc = await PDFDocument.load(bytes, { ignoreEncryption: true, updateMetadata: false, throwOnInvalidObject: false });
    if (!doc.catalog || !doc.getPageCount()) throw Error("sem páginas");
    return doc;
  } catch {
    throw Error("Não consegui abrir este PDF. Salve-o de novo no Adobe e tente outra vez.");
  }
}

/**
 * maxBytes: limite para guardar no portal; a conferência local ("Conferir um PDF") aceita arquivos maiores.
 * legacy: PDF antigo, sem os quadros do portal — os campos valem pela posição na linha de assinaturas (legacySlots).
 */
export async function readScrapPdf(bytes: Uint8Array, { maxBytes = MAX_PDF_BYTES, legacy = false, kind }: { maxBytes?: number; legacy?: boolean; kind?: DocKind } = {}): Promise<ScrapPdfReading> {
  const doc = await openScrapPdf(bytes, maxBytes);
  const info = doc.context.lookup(pdfInfoRef(bytes, doc));
  const formNumber = info instanceof PDFDict ? decode(info.lookup(PDFName.of(FORM_KEY))) || null : null;
  const boxes = info instanceof PDFDict && formNumber ? parseBoxes(decode(info.lookup(PDFName.of(BOXES_KEY)))) : [];
  let end = bytes.length;
  while (end > 0 && [0x0a, 0x0d, 0x20, 0x00, 0x09].includes(bytes[end - 1])) end--;
  const fields: SignatureField[] = [];
  const signatures: ScrapSignature[] = [];
  const seenRanges = new Map<string, string>();
  const entries = collectFields(doc).map((entry) => {
    const center = widgetCenter(doc, entry.widgets);
    return { entry, center, slot: slotFromFieldName(entry.name) || (center ? slotFromPosition(center, boxes) : null) };
  });
  if (legacy && !boxes.length && entries.some((entry) => !entry.slot)) {
    // Página dos campos sem nome do portal (a das assinaturas; no FO.FI.C.007 longo, a última).
    const count = new Map<number, number>();
    for (const entry of entries) if (!entry.slot && entry.center) count.set(entry.center.page, (count.get(entry.center.page) || 0) + 1);
    const fieldsPage = Math.min(Math.max([...count.entries()].sort((a, b) => b[1] - a[1] || b[0] - a[0])[0]?.[0] ?? 0, 0), doc.getPageCount() - 1);
    const oldBoxes = kind === "cc" ? [] : legacyScrapBoxes(doc, fieldsPage);
    if (oldBoxes.length) {
      for (const entry of entries) {
        if (entry.slot || !entry.center) continue;
        const { x, bottom, top, page } = entry.center;
        // Alguns quadros desenhados no Adobe passam da borda superior da célula.
        const box = oldBoxes.find(({ x1, x2, y1, y2, page: at }) => at === page && x > x1 && x < x2 &&
          top > bottom && Math.min(top, y2) - Math.max(bottom, y1) >= Math.min(top - bottom, y2 - y1) / 2);
        entry.slot = box?.slot ?? null;
      }
    } else {
      legacySlots(entries, doc.getPage(fieldsPage).getMediaBox(), kind, fieldsPage).forEach((slot, index) => (entries[index].slot = slot));
    }
  }
  for (const { entry, slot } of entries) {
    const value = entry.dict.lookup(PDFName.of("V"));
    if (!(value instanceof PDFDict)) {
      fields.push({ name: entry.name, slot, signed: false });
      continue;
    }
    fields.push({ name: entry.name, slot, signed: true });
    const range = value.lookup(PDFName.of("ByteRange"));
    const numbers = range instanceof PDFArray ? range.asArray().map((item) => (item instanceof PDFNumber ? item.asNumber() : NaN)) : [];
    const contents = bytesOf(value.lookup(PDFName.of("Contents")));
    const nameInAdobe = decode(value.lookup(PDFName.of("Name")));
    const signedAtRaw = decode(value.lookup(PDFName.of("M")));
    const subFilter = value.lookup(PDFName.of("SubFilter"));
    const base: ScrapSignature = { field: entry.name, slot, signer: nameInAdobe, signedAt: signedAtRaw ? pdfDate(signedAtRaw) : null, check: "unchecked", coversWholeFile: false, detail: "" };
    const [a, b, c, d] = numbers;
    const validRange =
      numbers.length === 4 &&
      numbers.every((number) => Number.isInteger(number) && number >= 0) &&
      a === 0 &&
      b < c &&
      c + d <= bytes.length &&
      !!contents &&
      gapMatches(bytes, b, c, contents);
    if (!validRange || !contents) {
      // Quem assinou continua no certificado, mesmo sem dar para conferir o conteúdo.
      let who = { signer: nameInAdobe, signedAt: base.signedAt };
      if (contents)
        try {
          const parsed = await checkCmsSignature(contents, new Uint8Array(0));
          who = { signer: parsed.signer || nameInAdobe, signedAt: base.signedAt || parsed.signingTime };
        } catch {
          // Assinatura ilegível: fica o nome informado no Adobe.
        }
      signatures.push({ ...base, ...who, check: "invalid", detail: "O arquivo foi regravado depois desta assinatura (por exemplo, salvo em outro programa). A validade criptográfica antiga não confere; consulte a aprovação registrada na importação do formulário." });
      continue;
    }
    // A mesma assinatura apontada por dois campos não vale duas vezes.
    const rangeKey = numbers.join(",");
    if (seenRanges.has(rangeKey)) {
      signatures.push({ ...base, coversWholeFile: c + d >= end, check: "invalid", detail: `É a mesma assinatura do campo ${seenRanges.get(rangeKey)}, reaproveitada neste quadro.` });
      continue;
    }
    seenRanges.set(rangeKey, entry.name);
    if (subFilter instanceof PDFName && subFilter.asString() === "/adbe.pkcs7.sha1") {
      signatures.push({ ...base, coversWholeFile: c + d >= end, detail: "Assinatura no formato antigo (adbe.pkcs7.sha1): confira no Adobe." });
      continue;
    }
    const signedData = concat([bytes.subarray(a, a + b), bytes.subarray(c, c + d)]);
    const result = await checkCmsSignature(contents, signedData);
    const signer = result.signer || nameInAdobe;
    const differentName = result.signer && nameInAdobe && nameInAdobe.trim().toLowerCase() !== result.signer.trim().toLowerCase();
    signatures.push({
      ...base,
      signer,
      signedAt: base.signedAt || result.signingTime,
      check: result.check,
      coversWholeFile: c + d >= end,
      detail: result.detail + (differentName ? ` Nome informado no Adobe: "${nameInAdobe}".` : ""),
      issuer: result.issuer,
      selfSigned: result.selfSigned,
      ...(result.certificate ? { certificate: result.certificate } : {}),
    });
  }
  signatures.sort((x, y) => String(x.signedAt || "").localeCompare(String(y.signedAt || "")));
  return { formNumber, pages: doc.getPageCount(), size: bytes.length, sha256: await sha256Hex(bytes), fields, signatures };
}

/**
 * Mantém somente a evidência histórica que já foi aceita na importação.
 * A devolução precisa conter TODOS os bytes anteriores como prefixo e conservar
 * o valor e a aparência do campo antigo. Assinaturas novas continuam exigindo
 * verificação criptográfica e confirmação do ID digital no servidor.
 */
export async function preserveImportedPdfSignatures(original: Uint8Array, returned: Uint8Array, signatures: ScrapSignature[], previous: ScrapSignature[]): Promise<ScrapSignature[]> {
  const candidates = signatures.filter((signature) => signature.check !== "valid" && previous.some((old) => old.check === "imported" && !old.pending && old.field === signature.field && old.signer === signature.signer && old.signedAt === signature.signedAt && old.slot === signature.slot));
  if (!candidates.length || returned.length <= original.length || original.some((byte, index) => returned[index] !== byte)) return signatures;
  const [before, after] = await Promise.all([PDFDocument.load(original, { updateMetadata: false }), PDFDocument.load(returned, { updateMetadata: false })]);
  const oldFields = collectFields(before), newFields = collectFields(after);
  const proof = (doc: PDFDocument, entry: FieldEntry) => {
    const value = fingerprint(doc, entry.dict.lookup(PDFName.of("V")), new Set(), 0, new Set());
    const widgets = entry.widgets.map((widget) => [
      fingerprint(doc, widget.lookup(PDFName.of("Rect")), new Set(), 0, new Set()),
      fingerprint(doc, widget.lookup(PDFName.of("AP")), new Set(), 0, new Set()),
      widgetCenter(doc, [widget])?.page ?? -1,
    ]);
    return JSON.stringify({ value, widgets });
  };
  const unchanged = new Set(candidates.filter((signature) => {
    const old = oldFields.filter((entry) => entry.name === signature.field), next = newFields.filter((entry) => entry.name === signature.field);
    return old.length === 1 && next.length === 1 && proof(before, old[0]) === proof(after, next[0]);
  }).map((signature) => signature.field));
  return signatures.map((signature) => {
    if (!unchanged.has(signature.field)) return signature;
    const old = previous.find((entry) => entry.field === signature.field)!;
    return { ...old, ...signature, issuer: signature.issuer ?? old.issuer, certificate: signature.certificate ?? old.certificate, selfSigned: signature.selfSigned ?? old.selfSigned, check: "imported", detail: "Assinatura da importação preservada no arquivo original. A validade criptográfica antiga não foi alterada." };
  });
}

const CONTINUATION = PDFName.of("WBYDSigningContinuation");
const APPROVAL_REVISION = PDFName.of("WBYDApprovalRevision");
type SigningContext = { number: string; kind: DocKind; pcpName?: string; data?: ScrapFormData | CcFormData; final?: boolean };
const sameBytes = (a: Uint8Array, b: Uint8Array) => a.length === b.length && a.every((byte, index) => byte === b[index]);
const sameHistoricalSignature = (a: ScrapSignature, b: ScrapSignature) => a.field === b.field && a.slot === b.slot && a.signer === b.signer && a.signedAt === b.signedAt;

async function signingData(source: Uint8Array, context: SigningContext): Promise<ScrapFormData | null> {
  if (context.kind !== "scrap") return null;
  if (context.data) return sanitizeFormData(context.data);
  const { readLegacyPdf } = await import("./legacy-import.ts");
  const parsed = await readLegacyPdf(source, "", "scrap");
  return parsed.kind === "scrap" ? sanitizeFormData(parsed.data) : null;
}
const historicalApprovals = (previous: ScrapSignature[]) => previous.filter((signature) => signature.check === "valid" || signature.check === "imported").map((signature): ScrapSignature => ({ ...signature, check: "imported", coversWholeFile: false, detail: "Aprovação anterior preservada. A assinatura pertence ao PDF original, intacto nos anexos e no histórico do portal." }));

/** Acrescenta o quadro de PCP no próprio formulário e guarda o original como anexo. */
async function buildScrapApprovalRevision(source: Uint8Array, previous: ScrapSignature[], context: SigningContext): Promise<Uint8Array> {
  const data = await signingData(source, context);
  if (!data || !pcpRequired(data)) throw Error("O quadro de PCP se aplica a Scrap Forms de 01/10/2026 em diante.");
  const original = await PDFDocument.load(source, { updateMetadata: false });
  if (original.isEncrypted) throw Error("O PDF está protegido. O original foi preservado.");
  const inspection = await inspectPdfSigning(source);
  if (inspection.blocked.length) throw Error(inspection.blocked.join(" "));
  const perms = original.catalog.lookup(PDFName.of("Perms"));
  const locked = perms instanceof PDFDict && perms.has(PDFName.of("DocMDP")) || collectFields(original).some((entry) => {
    const signature = entry.dict.lookup(PDFName.of("V"));
    const refs = signature instanceof PDFDict ? signature.lookup(PDFName.of("Reference")) : null;
    return refs instanceof PDFArray && refs.asArray().some((ref) => {
      const rule = original.context.lookup(ref);
      return rule instanceof PDFDict && ["DocMDP", "FieldMDP"].some((name) => rule.lookup(PDFName.of("TransformMethod")) === PDFName.of(name));
    });
  });
  if (locked || inspection.fields.some((field) => !field.signed && !field.available)) throw Error("O PDF tem certificação ou trava de campos. O original foi preservado; solicite uma versão que permita atualizar a aprovação.");
  let generatedAt: Date;
  try { generatedAt = original.getCreationDate() || new Date(data.formDate + "T12:00:00Z"); }
  catch { generatedAt = new Date(data.formDate + "T12:00:00Z"); }
  const bytes = await buildScrapPdf({ number: context.number, data, generatedAt, signatureFields: true });
  const doc = await PDFDocument.load(bytes, { updateMetadata: false });
  const regular = await doc.embedFont(StandardFonts.Helvetica), bold = await doc.embedFont(StandardFonts.HelveticaBold);
  const fonts = { regular, bold, clean: cleaner(regular) };
  for (const signature of historicalApprovals(previous)) {
    const entry = collectFields(doc).find((field) => slotFromFieldName(field.name) === signature.slot);
    if (!entry) continue;
    const center = widgetCenter(doc, entry.widgets), rect = entry.widgets[0].lookup(PDFName.of("Rect"));
    if (!center || center.page < 0 || !(rect instanceof PDFArray)) throw Error("Não foi possível preservar o quadro de aprovação anterior.");
    const [x1, y1, x2, y2] = (rect.asArray() as PDFNumber[]).map((value) => value.asNumber());
    doc.getForm().removeField(doc.getForm().getField(entry.name));
    cell(doc.getPage(center.page), fonts, `${signature.pending ? "ID digital a confirmar" : "Aprovação anterior"} · ${signature.signer}${signature.signedAt ? " · " + brDate(signature.signedAt.slice(0, 10)) : ""} · Original no histórico`, x1, y1, x2 - x1, y2 - y1, { size: 6.5, min: 5.2, lines: 4, align: "center", color: MUTED });
  }
  const hash = await sha256Hex(source);
  const evidence = doc.context.register(doc.context.flateStream(source, { Type: "EmbeddedFile", Subtype: "application/pdf", Params: { Size: source.length } }));
  const file = doc.context.register(doc.context.obj({ Type: "Filespec", F: PDFString.of(`${context.number}-original.pdf`), UF: PDFHexString.fromText(`${context.number}-original.pdf`), Desc: PDFHexString.fromText("PDF original intacto, com as aprovações anteriores"), EF: { F: evidence }, AFRelationship: "Source" }));
  doc.catalog.set(PDFName.of("Names"), doc.context.obj({ EmbeddedFiles: { Names: [PDFString.of(`${context.number}-original.pdf`), file] } }));
  doc.catalog.set(PDFName.of("AF"), doc.context.obj([file]));
  doc.catalog.set(APPROVAL_REVISION, doc.context.obj({ Version: 1, SourceSHA256: PDFString.of(hash), Source: file }));
  const output = new Uint8Array(await doc.save({ useObjectStreams: false, updateFieldAppearances: false }));
  if (output.length > MAX_PDF_BYTES) throw Error("O formulário atualizado passa do limite de 1,5 MB. O original foi preservado.");
  return output;
}

export async function isSigningContinuation(bytes: Uint8Array): Promise<boolean> {
  const doc = await PDFDocument.load(bytes, { updateMetadata: false });
  return doc.catalog.has(CONTINUATION) || doc.catalog.has(APPROVAL_REVISION);
}

/**
 * PDFs legados já regravados podem ter /ByteRange apontando para fora do arquivo.
 * Acrescentar outro índice não torna esses objetos assináveis no Acrobat.
 * Nesses casos, cria uma cópia identificada de continuidade: páginas e aparências
 * anteriores, apenas os campos pendentes interativos e o ORIGINAL INTACTO anexo.
 * As aprovações antigas continuam históricas; nunca são declaradas válidas.
 */
export async function prepareScrapPdfForSigning(source: Uint8Array, previous: ScrapSignature[], context: SigningContext): Promise<{ bytes: Uint8Array; repaired: boolean; continuation: boolean }> {
  const reading = await readScrapPdf(source, { legacy: true, kind: context.kind, maxBytes: 30_000_000 });
  const data = await signingData(source, context);
  if (data && pcpRequired(data)) {
    const doc = await PDFDocument.load(source, { updateMetadata: false });
    const info = doc.context.lookup(pdfInfoRef(source, doc));
    const current = info instanceof PDFDict && decode(info.lookup(PDFName.of(APPROVAL_LAYOUT_KEY))) === APPROVAL_LAYOUT_VERSION;
    if (!current || reading.signatures.some((signature) => signature.check === "invalid")) return { bytes: await buildScrapApprovalRevision(source, previous, { ...context, data }), repaired: true, continuation: false };
    return { ...await preparePdfForSigning(source), continuation: false };
  }
  if (reading.signatures.some((signature) => signature.check === "invalid") && previous.some((signature) => signature.check === "imported")) {
    return { bytes: await buildSigningContinuation(source, previous, context), repaired: true, continuation: true };
  }
  const prepared = await preparePdfForSigning(source);
  return { ...prepared, continuation: false };
}

/** Compara objetos sem resolver referências; strings com escapes equivalentes
 * têm o mesmo valor. Nenhum stream de conteúdo é normalizado ou ignorado. */
function revisionObject(value: unknown, depth = 0): unknown {
  if (depth > 40) throw Error("Estrutura de revisão muito profunda.");
  if (value instanceof PDFRef) return ["ref", value.objectNumber, value.generationNumber];
  if (value instanceof PDFString || value instanceof PDFHexString) return ["string", Array.from(value.asBytes(), (byte) => byte.toString(16).padStart(2, "0")).join("")];
  if (value instanceof PDFArray) return ["array", value.asArray().map((part) => revisionObject(part, depth + 1))];
  if (value instanceof PDFRawStream) return ["stream", revisionObject(value.dict, depth + 1), Array.from(value.getContents(), (byte) => byte.toString(16).padStart(2, "0")).join("")];
  if (value instanceof PDFDict) return ["dict", value.entries().sort(([a], [b]) => a.asString().localeCompare(b.asString())).map(([key, part]) => [key.asString(), revisionObject(part, depth + 1)])];
  return ["value", String(value)];
}

/**
 * Recupera a revisão assinada quando a única mudança posterior foi acrescentar
 * campos automáticos vazios. Exige assinaturas íntegras e igualdade de TODOS os
 * objetos anteriores depois de retirar esses campos em memória. Nunca regrava
 * os bytes assinados, descarta uma assinatura nova ou desfaz outras alterações.
 */
export async function restoreLastSignedPreparation(source: Uint8Array, kind?: DocKind): Promise<{ bytes: Uint8Array; repaired: boolean }> {
  const unchanged = { bytes: source, repaired: false };
  const reading = await readScrapPdf(source, { legacy: true, kind, maxBytes: 30_000_000 });
  if (!reading.signatures.length || reading.signatures.some((entry) => entry.check !== "valid")) return unchanged;
  const current = await PDFDocument.load(source, { updateMetadata: false });
  if (current.isEncrypted) return unchanged;
  const entries = collectFields(current);
  const perms = current.catalog.lookup(PDFName.of("Perms"));
  if (perms instanceof PDFDict && perms.has(PDFName.of("DocMDP"))) return unchanged;
  let end = 0;
  for (const entry of entries) {
    if (entry.dict.has(PDFName.of("Lock"))) return unchanged;
    const signature = entry.dict.lookup(PDFName.of("V"));
    if (!(signature instanceof PDFDict)) continue;
    const rules = signature.lookup(PDFName.of("Reference"));
    if (rules instanceof PDFArray && rules.asArray().some((ref) => {
      const rule = current.context.lookup(ref);
      return rule instanceof PDFDict && ["DocMDP", "FieldMDP"].some((name) => rule.lookup(PDFName.of("TransformMethod")) === PDFName.of(name));
    })) return unchanged;
    const range = signature.lookup(PDFName.of("ByteRange"));
    if (!(range instanceof PDFArray) || range.size() !== 4) return unchanged;
    const values = range.asArray().map((value) => value instanceof PDFNumber ? value.asNumber() : NaN);
    if (values.some((value) => !Number.isSafeInteger(value) || value < 0)) return unchanged;
    end = Math.max(end, values[2] + values[3]);
  }
  if (!end || end >= source.length || /\/ByteRange\b/.test(new TextDecoder("latin1").decode(source.subarray(end)))) return unchanged;
  const candidate = source.slice(0, end);
  if (!/startxref\s+\d+\s+%%EOF\s*$/.test(new TextDecoder("latin1").decode(candidate.subarray(Math.max(0, end - 1024))))) return unchanged;
  let prior: PDFDocument;
  try { prior = await PDFDocument.load(candidate, { updateMetadata: false }); }
  catch { return unchanged; }
  if (prior.isEncrypted || prior.getPageCount() !== current.getPageCount()) return unchanged;
  if (String(prior.context.trailerInfo.Root) !== String(current.context.trailerInfo.Root) || String(pdfInfoRef(candidate, prior)) !== String(pdfInfoRef(source, current))) return unchanged;
  const refs = new Map(current.context.enumerateIndirectObjects().map(([ref, value]) => [value, ref]));
  const added = entries.filter((entry) => {
    const ref = refs.get(entry.dict);
    return ref && !prior.context.lookup(ref) && !entry.dict.has(PDFName.of("V")) && slotFromFieldName(entry.name);
  });
  const blankAppearance = (widget: PDFDict) => {
    if (["A", "AA", "Lock"].some((key) => widget.has(PDFName.of(key)))) return false;
    const ap = widget.lookup(PDFName.of("AP"));
    if (!ap) return true;
    if (!(ap instanceof PDFDict) || ap.keys().some((key) => key !== PDFName.of("N"))) return false;
    const normal = ap instanceof PDFDict ? ap.lookup(PDFName.of("N")) : null;
    if (!(normal instanceof PDFRawStream) || normal.getContents().length > 64) return false;
    try {
      const content = decodePDFRawStream(normal).decode();
      if (content.length > 1024) return false;
      let depth = 0;
      for (const token of new TextDecoder("latin1").decode(content).trim().split(/\s+/).filter(Boolean)) {
        if (token === "q") depth++;
        else if (token === "Q" && depth) depth--;
        else return false;
      }
      return depth === 0;
    } catch { return false; }
  };
  if (!added.length || added.some((entry) => {
    const flags = entry.dict.lookup(PDFName.of("Ff"));
    return entry.dict.has(PDFName.of("Parent")) || flags instanceof PDFNumber && !!(flags.asNumber() & 1) || !entry.widgets.length || !entry.widgets.every(blankAppearance);
  })) return unchanged;
  const acro = current.catalog.lookup(PDFName.of("AcroForm"));
  const fields = acro instanceof PDFDict ? acro.lookup(PDFName.of("Fields")) : null;
  if (!(fields instanceof PDFArray)) return unchanged;
  // Formatos hierárquicos são mantidos para conferência; este reparo só remove
  // os campos terminais adicionados diretamente pela preparação antiga.
  if (added.some((entry) => fields.indexOf(refs.get(entry.dict)!) === undefined)) return unchanged;
  for (const entry of added) {
    fields.remove(fields.indexOf(refs.get(entry.dict)!)!);
    for (const page of current.getPages()) {
      const annots = page.node.Annots();
      if (annots) for (let index = annots.size() - 1; index >= 0; index--) {
        if (entry.widgets.includes(current.context.lookup(annots.get(index)) as PDFDict)) annots.remove(index);
      }
    }
  }
  try {
    for (const [ref, value] of prior.context.enumerateIndirectObjects()) {
      if (JSON.stringify(revisionObject(value)) !== JSON.stringify(revisionObject(current.context.lookup(ref)))) return unchanged;
    }
  } catch { return unchanged; }
  let before: ScrapPdfReading;
  try { before = await readScrapPdf(candidate, { legacy: true, kind, maxBytes: 30_000_000 }); }
  catch { return unchanged; }
  if (before.signatures.length !== reading.signatures.length || before.signatures.some((signature) => signature.check !== "valid" || !reading.signatures.some((next) => sameHistoricalSignature(signature, next) && signature.certificate === next.certificate))) return unchanged;
  return { bytes: candidate, repaired: true };
}

/**
 * Download usado pelo portal: assinatura manual no Adobe. PDFs com assinaturas
 * ativas nunca são regravados. A correção incremental do índice mantém os bytes
 * assinados; cópias de continuidade guardam o original e ficam sem campos vazios.
 */
export async function prepareManualSigningPdf(source: Uint8Array, previous: ScrapSignature[], context: SigningContext): Promise<{ bytes: Uint8Array; repaired: boolean; continuation: boolean }> {
  // Arquivo concluído: somente o reparo incremental conhecido do índice.
  // Nunca reconstrói o formulário nem remove assinaturas de um PDF final.
  if (context.final) return { ...await preparePdfForSigning(source), continuation: false };
  const restored = await restoreLastSignedPreparation(source, context.kind);
  const prepared = await prepareScrapPdfForSigning(restored.bytes, previous, context);
  prepared.repaired ||= restored.repaired;
  const doc = await PDFDocument.load(prepared.bytes, { updateMetadata: false });
  const entries = collectFields(doc);
  // Regravar um PDF assinado quebraria o ByteRange. As assinaturas reais e os
  // campos que já vieram do Adobe continuam exatamente no documento recebido.
  if (!entries.length || entries.some((entry) => entry.dict.has(PDFName.of("V")))) return prepared;
  const inspection = await inspectPdfSigning(prepared.bytes);
  if (doc.isEncrypted || inspection.blocked.length || inspection.fields.some((field) => !field.available)) return prepared;
  const form = doc.getForm();
  for (const entry of entries) {
    // Remove a anotação e a entrada canônica; não deixa Widgets órfãos.
    const annotations = doc.getPages().map((page) => ({ page, refs: (page.node.Annots()?.asArray() || []).filter((ref) => entry.widgets.includes(doc.context.lookup(ref) as PDFDict)) }));
    const field = form.getField(entry.name);
    // PDFForm.removeField normaliza /Contents da página. Aqui removemos só a
    // entrada canônica e os Widgets, preservando os streams da página intactos.
    form.acroForm.removeField(field.acroField);
    for (const { page, refs } of annotations) {
      const annots = page.node.Annots();
      if (annots) for (let index = annots.size() - 1; index >= 0; index--) {
        if (refs.includes(annots.get(index))) annots.remove(index);
      }
      for (const ref of refs) if (ref instanceof PDFRef) doc.context.delete(ref);
    }
    doc.context.delete(field.ref);
  }
  if (!form.getFields().length) doc.catalog.delete(PDFName.of("AcroForm"));
  const bytes = new Uint8Array(await doc.save({ useObjectStreams: false, updateFieldAppearances: false }));
  if (bytes.length > MAX_PDF_BYTES) throw Error("A cópia para assinatura manual passa do limite de 1,5 MB. O original foi preservado.");
  return { ...prepared, bytes, repaired: true };
}

async function buildSigningContinuation(source: Uint8Array, previous: ScrapSignature[], context: SigningContext): Promise<Uint8Array> {
  const reading = await readScrapPdf(source, { legacy: true, kind: context.kind, maxBytes: 30_000_000 });
  const history = reading.signatures.map((signature) => previous.find((old) => old.check === "imported" && !old.pending && sameHistoricalSignature(old, signature)));
  if (!history.length || history.some((signature) => !signature) || previous.some((old) => !history.some((signature) => signature && sameHistoricalSignature(old, signature)))) throw Error("O histórico deste PDF precisa corresponder às aprovações importadas. O original foi preservado.");
  const inspection = await inspectPdfSigning(source);
  if (inspection.blocked.length) throw Error(inspection.blocked.join(" "));
  const original = await PDFDocument.load(source, { updateMetadata: false });
  if (original.isEncrypted) throw Error("O PDF está protegido. O original foi preservado.");
  const entries = collectFields(original);
  if (original.getForm().getFields().length !== entries.length) throw Error("Este PDF contém outros campos de formulário. O original foi preservado.");
  const pending: { name: string; slot: SlotId; page: number; rect: number[] }[] = [];
  for (const [index, entry] of entries.entries()) {
    const field = reading.fields.find((field) => field.name === entry.name);
    if (!field || entry.widgets.length !== 1) throw Error("O campo de assinatura deste PDF é ambíguo. O original foi preservado.");
    const widget = entry.widgets[0], center = widgetCenter(original, [widget]);
    const box = widget.lookup(PDFName.of("Rect"));
    const rect = box instanceof PDFArray ? box.asArray().map((value) => value instanceof PDFNumber ? value.asNumber() : NaN) : [];
    if (!center || center.page < 0 || rect.length !== 4 || !rect.every(Number.isFinite) || rect[2] <= rect[0] || rect[3] <= rect[1]) throw Error("O quadro de assinatura está incompleto. O original foi preservado.");
    const page = original.getPage(center.page);
    if (!field.signed) {
      // Um campo vazio pode ter sido substituído por uma assinatura desenhada
      // à parte no mesmo quadro. A aprovação já recebida continua concluída.
      if (!field.slot || !previous.some((signature) => signature.slot === field.slot && accepted(signature))) {
        if (!field.slot || !inspection.fields.find((candidate) => candidate.name === field.name)?.available) throw Error("O quadro pendente não está disponível. O original foi preservado.");
        pending.push({ name: field.name, slot: field.slot, page: center.page, rect });
      }
    } else {
      // Pinta a aparência já existente na mesma posição, sem reconstruir nomes,
      // datas ou assinatura. Não usa PDFForm.flatten (pode deixar widgets órfãos).
      const ap = widget.lookup(PDFName.of("AP"));
      const appearanceRef = ap instanceof PDFDict ? ap.get(PDFName.of("N")) : undefined;
      const appearance = appearanceRef instanceof PDFRef ? original.context.lookup(appearanceRef) : undefined;
      if (!(appearance instanceof PDFRawStream) || !(appearanceRef instanceof PDFRef)) throw Error("Uma aprovação antiga não tem aparência preservável. O original foi preservado.");
      const bounds = appearance.dict.lookup(PDFName.of("BBox"));
      const matrix = appearance.dict.lookup(PDFName.of("Matrix"));
      const bbox = bounds instanceof PDFArray ? bounds.asArray().map((value) => value instanceof PDFNumber ? value.asNumber() : NaN) : [];
      const transform = matrix instanceof PDFArray ? matrix.asArray().map((value) => value instanceof PDFNumber ? value.asNumber() : NaN) : [1, 0, 0, 1, 0, 0];
      if (bbox.length !== 4 || transform.length !== 6 || ![...bbox, ...transform].every(Number.isFinite)) throw Error("A aparência de uma aprovação está incompleta. O original foi preservado.");
      const [a, b, c, d, e, f] = transform;
      const corners = [[bbox[0], bbox[1]], [bbox[0], bbox[3]], [bbox[2], bbox[1]], [bbox[2], bbox[3]]].map(([x, y]) => [a * x + c * y + e, b * x + d * y + f]);
      const x1 = Math.min(...corners.map(([x]) => x)), x2 = Math.max(...corners.map(([x]) => x));
      const y1 = Math.min(...corners.map(([, y]) => y)), y2 = Math.max(...corners.map(([, y]) => y));
      if (x2 <= x1 || y2 <= y1) throw Error("A aparência de uma aprovação não tem tamanho válido. O original foi preservado.");
      const sx = (rect[2] - rect[0]) / (x2 - x1), sy = (rect[3] - rect[1]) / (y2 - y1);
      const key = PDFName.of(`WBYDHistoricalApproval${index}`);
      if (page.node.normalizedEntries().XObject.has(key)) throw Error("O PDF contém um recurso de continuidade duplicado.");
      page.node.setXObject(key, appearanceRef);
      page.pushOperators(pushGraphicsState(), concatTransformationMatrix(sx, 0, 0, sy, rect[0] - sx * x1, rect[1] - sy * y1), drawObject(key), popGraphicsState());
    }
    const annots = page.node.Annots();
    if (annots) for (let i = annots.size() - 1; i >= 0; i--) if (original.context.lookup(annots.get(i)) === widget) annots.remove(i);
  }
  if (!pending.length) throw Error("Este PDF não tem aprovação pendente para continuar.");
  original.catalog.delete(PDFName.of("AcroForm"));
  const doc = await PDFDocument.create({ updateMetadata: false });
  for (const page of await doc.copyPages(original, original.getPageIndices())) doc.addPage(page);
  const regular = await doc.embedFont(StandardFonts.Helvetica), bold = await doc.embedFont(StandardFonts.HelveticaBold);
  const clean = cleaner(regular);
  for (const field of pending) signatureField(doc, doc.getPage(field.page), { ...slotById(field.slot), field: field.name }, "aprovação pendente", field.rect, regular);
  const hash = await sha256Hex(source);
  // Cria o Info se o documento vazio foi aberto com updateMetadata:false.
  doc.setTitle(`${context.number} - continuidade de assinatura`);
  doc.setProducer("Controle de Produção WBYD");
  const outputInfo = doc.context.lookup(doc.context.trailerInfo.Info) as PDFDict;
  outputInfo.set(PDFName.of(FORM_KEY), PDFString.of(context.number));
  // O Adobe dá nomes genéricos aos campos desenhados manualmente. As posições
  // identificam o responsável certo mesmo quando só resta uma aprovação.
  outputInfo.set(PDFName.of(BOXES_KEY), PDFString.of(pending.map((field) => `${field.slot}:${field.rect.map((value) => value.toFixed(1)).join(",")}@${field.page}`).join(";")));
  const evidence = doc.context.register(doc.context.flateStream(source, { Type: "EmbeddedFile", Subtype: "application/pdf", Params: { Size: source.length } }));
  const file = doc.context.register(doc.context.obj({ Type: "Filespec", F: PDFString.of(`${context.number}-original.pdf`), UF: PDFHexString.fromText(`${context.number}-original.pdf`), Desc: PDFHexString.fromText("PDF original intacto, com as assinaturas recebidas na importação"), EF: { F: evidence }, AFRelationship: "Source" }));
  doc.catalog.set(PDFName.of("Names"), doc.context.obj({ EmbeddedFiles: { Names: [PDFString.of(`${context.number}-original.pdf`), file] } }));
  doc.catalog.set(PDFName.of("AF"), doc.context.obj([file]));
  doc.catalog.set(CONTINUATION, doc.context.obj({ Version: 1, SourceSHA256: PDFString.of(hash), Source: file }));
  const page = doc.addPage([612, 792]);
  page.drawRectangle({ x: 36, y: 705, width: 540, height: 51, color: rgb(0.08, 0.14, 0.22) });
  page.drawText("Continuidade de assinatura", { x: 50, y: 731, font: bold, size: 18, color: rgb(1, 1, 1) });
  page.drawText(clean(context.number), { x: 50, y: 714, font: regular, size: 10, color: rgb(0.85, 0.9, 0.95) });
  let y = 676;
  const paragraph = (text: string, size = 10) => {
    for (const line of wrap(regular, clean(text), size, 540)) { page.drawText(line, { x: 36, y, font: regular, size, color: BLACK }); y -= size + 5; }
    y -= 10;
  };
  paragraph(`Esta cópia mantém as ${reading.pages} páginas do formulário e a aparência das aprovações recebidas. Somente os quadros pendentes continuam disponíveis para assinar.`);
  paragraph("O PDF original está intacto nos anexos deste documento e no histórico do portal. As aprovações abaixo continuam como registros da importação. As assinaturas antigas não são apresentadas como novas assinaturas digitais válidas nesta cópia.");
  page.drawText("Aprovações anteriores preservadas", { x: 36, y, font: bold, size: 12 }); y -= 25;
  for (const signature of history as ScrapSignature[]) {
    const label = signature.slot ? slotById(signature.slot).label : signature.field;
    paragraph(`${label}: ${signature.signer}${signature.signedAt ? ` - ${new Date(signature.signedAt).toLocaleString("pt-BR", { timeZone: "America/Sao_Paulo" })}` : ""}`, 10);
  }
  y -= 10;
  paragraph("Identificação do original (SHA-256)", 10);
  paragraph(hash.slice(0, 32) + " " + hash.slice(32), 9);
  paragraph("A assinatura pendente deve ser feita no quadro do responsável, nas páginas do formulário. Ela será conferida com o certificado digital de quem assinar e cobrirá também o original anexado.");
  page.drawText("Controle de Produção WBYD - original preservado no histórico e nos anexos", { x: 36, y: 36, font: regular, size: 8, color: MUTED });
  const bytes = new Uint8Array(await doc.save({ useObjectStreams: false, updateFieldAppearances: false }));
  if (bytes.length > MAX_PDF_BYTES) throw Error("A cópia de continuidade passa do limite de 1,5 MB. O original foi preservado.");
  return bytes;
}

/** Só lê o original anexado pela preparação; não confia em nomes ou hashes enviados pelo cliente. */
function continuationSource(doc: PDFDocument, expected?: Uint8Array, markerKey = CONTINUATION): { bytes: Uint8Array; hash: string } | null {
  const marker = doc.catalog.lookup(markerKey);
  if (!marker) return null;
  if (!(marker instanceof PDFDict) || marker.lookup(PDFName.of("Version"))?.toString() !== "1") throw Error("A cópia de continuidade não é reconhecida.");
  const fileRef = marker.get(PDFName.of("Source")), file = marker.lookup(PDFName.of("Source"));
  const names = doc.catalog.lookup(PDFName.of("Names"));
  const embedded = names instanceof PDFDict ? names.lookup(PDFName.of("EmbeddedFiles")) : null;
  const list = embedded instanceof PDFDict ? embedded.lookup(PDFName.of("Names")) : null;
  const associated = doc.catalog.lookup(PDFName.of("AF"));
  if (!(fileRef instanceof PDFRef) || !(file instanceof PDFDict) || !(list instanceof PDFArray) || list.size() !== 2 || list.get(1) !== fileRef || !(associated instanceof PDFArray) || associated.size() !== 1 || associated.get(0) !== fileRef || doc.catalog.has(PDFName.of("OpenAction")) || doc.catalog.has(PDFName.of("AA"))) throw Error("O anexo original da cópia de continuidade foi alterado.");
  const ef = file.lookup(PDFName.of("EF")), stream = ef instanceof PDFDict ? ef.lookup(PDFName.of("F")) : null;
  if (!(stream instanceof PDFRawStream)) throw Error("O PDF original está ausente dos anexos.");
  const params = stream.dict.lookup(PDFName.of("Params")), size = params instanceof PDFDict ? params.lookup(PDFName.of("Size")) : null;
  if (!(size instanceof PDFNumber) || size.asNumber() < 1 || size.asNumber() > MAX_PDF_BYTES) throw Error("O tamanho do original anexado é inválido.");
  // A devolução deve manter o anexo emitido. Compara o stream comprimido com o
  // original confiável, sem descomprimir um anexo controlado pelo remetente.
  if (expected && (stream.dict.lookup(PDFName.of("Filter")) !== PDFName.of("FlateDecode") || stream.dict.has(PDFName.of("DecodeParms")) || !sameBytes(stream.getContents(), doc.context.flateStream(expected).getContents()))) throw Error("O original anexado não corresponde ao PDF guardado neste formulário.");
  const bytes = expected || decodePDFRawStream(stream).decode();
  if (bytes.length !== size.asNumber()) throw Error("O original anexado está incompleto.");
  return { bytes, hash: decode(marker.lookup(PDFName.of("SourceSHA256"))) };
}

/** Mesmas verificações no navegador e no servidor, sempre usando o PDF guardado no portal. */
export async function reviewScrapPdfReturn(original: Uint8Array, returned: Uint8Array, reading: ScrapPdfReading, previous: ScrapSignature[], context: SigningContext): Promise<{ comparison: ContentComparison; signatures: ScrapSignature[]; continuation: boolean }> {
  const received = await PDFDocument.load(returned, { updateMetadata: false });
  if (received.catalog.has(APPROVAL_REVISION)) {
    const data = await signingData(original, context);
    if (!data || !pcpRequired(data)) throw Error("Baixe o PDF atual para assinar com os quadros de aprovação do formulário.");
    const before = await PDFDocument.load(original, { updateMetadata: false });
    const priorEvidence = continuationSource(before, undefined, APPROVAL_REVISION);
    const source = priorEvidence?.bytes || original;
    const evidence = continuationSource(received, source, APPROVAL_REVISION)!;
    if (evidence.hash !== await sha256Hex(source)) throw Error("O original anexado não corresponde ao PDF guardado neste formulário.");
    if (priorEvidence && (returned.length <= original.length || !sameBytes(original, returned.subarray(0, original.length)))) throw Error("A devolução precisa preservar a versão atual do formulário.");
    const expected = priorEvidence ? original : await buildScrapApprovalRevision(original, previous, { ...context, data });
    const comparison = await compareWithGenerated(expected, returned);
    if (!comparison.sameContent || comparison.extraAnnotations.length) throw Error("Os itens, valores ou quadros do formulário foram alterados. Baixe o PDF atual para assinar.");
    const history = priorEvidence ? previous.filter((signature) => signature.check === "imported") : historicalApprovals(previous);
    if (reading.signatures.some((signature) => history.some((old) => signature.field === old.field || signature.slot && signature.slot === old.slot))) throw Error("A devolução alterou uma aprovação anterior do formulário.");
    if (!reading.signatures.some((signature) => signature.check === "valid" && signature.coversWholeFile && !previous.some((old) => sameHistoricalSignature(old, signature)))) throw Error("O formulário ainda não tem uma nova assinatura digital válida.");
    return { comparison, continuation: true, signatures: [...history, ...reading.signatures] };
  }
  if (!received.catalog.has(CONTINUATION)) {
    let comparison = await compareWithGenerated(original, returned);
    return { comparison, signatures: await preserveImportedPdfSignatures(original, returned, reading.signatures, previous), continuation: false };
  }
  const before = await PDFDocument.load(original, { updateMetadata: false });
  const priorEvidence = continuationSource(before);
  const source = priorEvidence?.bytes || original;
  const evidence = continuationSource(received, source)!;
  if (!sameBytes(source, evidence.bytes) || evidence.hash !== await sha256Hex(source)) throw Error("O original anexado não corresponde ao PDF guardado neste formulário.");
  if (priorEvidence && (returned.length <= original.length || !sameBytes(original, returned.subarray(0, original.length)))) throw Error("A devolução precisa preservar a versão de continuidade já recebida.");
  const expected = priorEvidence ? original : await buildSigningContinuation(original, previous, context);
  const comparison = await compareWithGenerated(expected, returned);
  if (!comparison.sameContent || comparison.extraAnnotations.length) throw Error("O conteúdo da cópia de continuidade foi alterado. Baixe a versão atual para assinar.");
  const history = previous.filter((signature) => signature.check === "imported" && !signature.pending);
  if (!history.length || reading.signatures.some((signature) => history.some((old) => signature.field === old.field || signature.slot === old.slot))) throw Error("A cópia de continuidade não corresponde aos quadros pendentes do formulário.");
  if (!reading.signatures.some((signature) => signature.check === "valid" && signature.coversWholeFile && !previous.some((old) => sameHistoricalSignature(old, signature)))) throw Error("A cópia ainda não tem uma nova assinatura digital válida cobrindo o formulário e o original anexado.");
  return { comparison, continuation: true, signatures: [...history.map((signature): ScrapSignature => ({ ...signature, coversWholeFile: false, detail: "Aprovação anterior mantida como histórico de importação. O PDF original está intacto nos anexos desta cópia e no histórico do portal." })), ...reading.signatures] };
}

/* ------------------------------------------------------------------------ */
/* O PDF devolvido mostra o mesmo formulário que o portal emitiu?            */
/* ------------------------------------------------------------------------ */

/** Representação estável de um objeto do PDF (referências resolvidas, streams decodificados). */
function fingerprint(doc: PDFDocument, value: unknown, seen: Set<unknown>, depth: number, skip: Set<string>): string {
  if (depth > 40) return "…";
  const resolved = value instanceof PDFRef ? doc.context.lookup(value) : value;
  if (resolved === undefined || resolved === null) return "null";
  if (resolved instanceof PDFName) return resolved.asString();
  if (resolved instanceof PDFNumber) return String(resolved.asNumber());
  if (resolved instanceof PDFString || resolved instanceof PDFHexString) return "(" + Array.from(resolved.asBytes(), (byte) => byte.toString(16).padStart(2, "0")).join("") + ")";
  if (resolved instanceof PDFArray) return "[" + resolved.asArray().map((item) => fingerprint(doc, item, seen, depth + 1, skip)).join(" ") + "]";
  if (resolved instanceof PDFRawStream) {
    if (seen.has(resolved)) return "<loop>";
    seen.add(resolved);
    let data: Uint8Array;
    try {
      data = decodePDFRawStream(resolved).decode();
    } catch {
      data = resolved.getContents();
    }
    const dict = fingerprint(doc, resolved.dict, seen, depth + 1, new Set([...skip, "/Length", "/Filter", "/DecodeParms"]));
    let hash = 2166136261;
    for (const byte of data) hash = Math.imul(hash ^ byte, 16777619) >>> 0;
    return `stream${dict}#${data.length}:${hash.toString(16)}`;
  }
  if (resolved instanceof PDFDict) {
    if (seen.has(resolved)) return "<loop>";
    seen.add(resolved);
    const entries = resolved
      .entries()
      .filter(([key]) => !skip.has(key.asString()))
      .sort(([x], [y]) => x.asString().localeCompare(y.asString()))
      .map(([key, item]) => key.asString() + " " + fingerprint(doc, item, seen, depth + 1, new Set()));
    return "<<" + entries.join(" ") + ">>";
  }
  return String(resolved);
}
/**
 * O pdf-lib gera nomes aleatórios de recursos em cópias de continuidade.
 * O Adobe conserva esses nomes quando assina; regenerar a cópia muda
 * identificadores, mas não fontes, imagens, itens nem valores.
 * Normalize SOMENTE nomes de recursos em operadores PDF, nunca strings.
 */
function normalizeResourceTokens(source: string, resources: Map<string, string>): string {
  const tokens: string[] = [];
  let index = 0;
  const delimiter = (ch: string) => /\s|[()[\]{}<>/%]/.test(ch);
  const readNameOrWord = (start: number) => {
    let end = start + 1;
    while (end < source.length && !delimiter(source[end])) end++;
    return end;
  };
  while (index < source.length) {
    const ch = source[index];
    if (/\s/.test(ch)) { index++; continue; }
    if (ch === "%") {
      while (index < source.length && source[index] !== "\r" && source[index] !== "\n") index++;
      continue;
    }
    if (ch === "(") {
      const start = index++;
      let depth = 1, escaped = false;
      while (index < source.length && depth > 0) {
        const current = source[index++];
        if (escaped) escaped = false;
        else if (current === "\\") escaped = true;
        else if (current === "(") depth++;
        else if (current === ")") depth--;
      }
      if (depth) throw Error("String PDF incompleta.");
      tokens.push(source.slice(start, index));
      continue;
    }
    if (ch === "<") {
      if (source[index + 1] === "<") { tokens.push("<<"); index += 2; continue; }
      const start = index++;
      while (index < source.length && source[index] !== ">") index++;
      if (index >= source.length) throw Error("String hexadecimal PDF incompleta.");
      tokens.push(source.slice(start, ++index));
      continue;
    }
    if (ch === ">" && source[index + 1] === ">") { tokens.push(">>"); index += 2; continue; }
    if (ch === "/") {
      const end = readNameOrWord(index);
      const name = source.slice(index, end);
      tokens.push(resources.get(name) || name);
      index = end; continue;
    }
    if ("[]{}>".includes(ch)) { tokens.push(ch); index++; continue; }
    const end = readNameOrWord(index);
    // The scanner needs to consume at least one character even for new delimiters.
    if (end === index + 1 && delimiter(ch)) { tokens.push(ch); index++; continue; }
    tokens.push(source.slice(index, end));
    index = end;
  }
  // Inline image raw data must never be normalized as PDF instructions.
  if (tokens.includes("BI")) return source;
  return tokens.join(" ");
}
/** Recursos por hash SHA-256 e conteúdos decodificados; metadados ignorados. */
async function pageFingerprint(doc: PDFDocument): Promise<string> {
  const values = await Promise.all(doc.getPages().map(async (page) => {
    const node = page.node;
    const names = new Map<string, string>();
    const resources = node.Resources();
    if (resources instanceof PDFDict) {
      for (const type of ["Font", "XObject", "ExtGState", "ColorSpace", "Pattern", "Shading", "Properties"]) {
        const group = resources.lookup(PDFName.of(type));
        if (!(group instanceof PDFDict)) continue;
        for (const [name, target] of group.entries()) {
          const stable = fingerprint(doc, target, new Set(), 0, new Set());
          names.set(name.asString(), "/" + type + "_" + await sha256Hex(new TextEncoder().encode(stable)));
        }
      }
    }
    const raw = node.get(PDFName.of("Contents"));
    const parts = raw instanceof PDFArray ? raw.asArray() : raw ? [raw] : [];
    const content = parts.map((part) => {
      const stream = part instanceof PDFRef ? doc.context.lookup(part) : part;
      if (!(stream instanceof PDFRawStream)) throw Error("Fluxo de página PDF não reconhecido.");
      return new TextDecoder("latin1").decode(decodePDFRawStream(stream).decode());
    }).join("");
    const prop = (name: string) => fingerprint(doc, node.get(PDFName.of(name)), new Set(), 0, new Set());
    return JSON.stringify({
      mediaBox: page.getMediaBox(), cropBox: page.getCropBox(), rotation: page.getRotation().angle,
      content: await sha256Hex(new TextEncoder().encode(normalizeResourceTokens(content, names))),
      group: prop("Group"), userUnit: prop("UserUnit"), bleedBox: prop("BleedBox"),
      trimBox: prop("TrimBox"), artBox: prop("ArtBox"), actions: prop("AA"),
    });
  }));
  return values.join("\n");
}
const SIGNATURE_WIDGET = (doc: PDFDocument, annot: PDFDict) => {
  if (annot.lookup(PDFName.of("Subtype")) !== PDFName.of("Widget")) return false;
  let node: PDFDict | undefined = annot;
  for (let i = 0; node && i < 10; i++) {
    if (node.lookup(PDFName.of("FT")) === PDFName.of("Sig")) return true;
    const parent: unknown = node.lookup(PDFName.of("Parent"));
    node = parent instanceof PDFDict ? parent : undefined;
  }
  return false;
};
/** originalNumber: número gravado no PDF guardado no portal. Num formulário importado ele é o do PDF de origem
 * (ex.: CC-2026-0003 importado como CC-2026-0013), e é esse número que volta impresso no PDF assinado. */
export type ContentComparison = { sameContent: boolean; pages: number; originalPages: number; extraAnnotations: string[]; notes: string[]; originalNumber: string | null };
/**
 * Compara a página do PDF emitido pelo portal com a do PDF devolvido: texto,
 * tabela, imagens e fontes (não os bytes do arquivo, então vale mesmo se o
 * Adobe regravar). Em cima da página só podem existir campos de assinatura.
 */
export async function compareWithGenerated(generated: Uint8Array, signed: Uint8Array): Promise<ContentComparison> {
  const options = { ignoreEncryption: true, updateMetadata: false, throwOnInvalidObject: false } as const;
  const [original, received] = await Promise.all([PDFDocument.load(generated, options), PDFDocument.load(signed, options)]);
  const pages = received.getPageCount();
  const sameContent = pages === original.getPageCount() && (await pageFingerprint(original)) === (await pageFingerprint(received));
  const extraAnnotations: string[] = [];
  const notes: string[] = [];
  received.getPages().forEach((page, index) => {
    for (const ref of page.node.Annots()?.asArray() || []) {
      const annot = received.context.lookup(ref);
      if (!(annot instanceof PDFDict) || SIGNATURE_WIDGET(received, annot)) continue;
      const subtype = annot.lookup(PDFName.of("Subtype"));
      const name = subtype instanceof PDFName ? subtype.asString().slice(1) : "desconhecida";
      if (name === "Popup" || name === "Text") notes.push(`Comentário do Adobe na página ${index + 1} (${name}).`);
      else extraAnnotations.push(`${name} na página ${index + 1}`);
    }
  });
  const info = original.context.lookup(pdfInfoRef(generated, original));
  const originalNumber = info instanceof PDFDict ? decode(info.lookup(PDFName.of(FORM_KEY))) || null : null;
  return { sameContent, pages, originalPages: original.getPageCount(), extraAnnotations, notes, originalNumber };
}


