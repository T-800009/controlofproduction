import { normalize, pick, type Dataset, type Row } from "./materials.ts";
import { cooisAliases } from "./coois.ts";
import { chassisModelCode, type VinRow } from "./bom-vin.ts";
import { bomLotNumber } from "./chassis.ts";
import { CHASSIS_LABEL_LOGO } from "./chassis-label-logo.ts";
import {validBarcodeVin,vinBarcode,VIN_BARCODE_BOX} from './vin-barcode.ts';

export type ChassisLabel = { vin: string; partNumber: string; model: string; lot: string; op: string };
export type ChassisLabelSetting = { partNumber: string; model: string; lot: string; updatedAt: string };
export type LabelFormat = "a4-landscape" | "a4-two" | "label-150x100";
export const LABEL_FORMATS: { value: LabelFormat; label: string }[] = [
  { value: "a4-landscape", label: "A4 paisagem · 1 etiqueta por folha" },
  { value: "a4-two", label: "A4 retrato · 2 etiquetas por folha" },
  { value: "label-150x100", label: "Etiqueta 150 × 100 mm" },
];
export const validLabelVin = validBarcodeVin;
export const canLabelChassis = (row: VinRow) => !row.review && validLabelVin(row.chassis?.vin || "");
export const CHASSIS_LABEL_HEIGHT=505;
export const validChassisPartNumber = (value: string) => /^\d{8}-\d{2}$/.test(value);

export type ChassisPartSource = "manual" | "coois" | "bom" | "reference" | "missing";
/** A edição explícita do operador tem prioridade na impressão. Até um campo
 * apagado é preservado: não volta silenciosamente ao código automático. */
export function resolveChassisLabelPart(row: VinRow, { parts, overrides, fallback = null, reference = false }: { parts: Record<string, string | null>; overrides: Record<string, string>; fallback?: ChassisLabelSetting | null; reference?: boolean }): { partNumber: string; source: ChassisPartSource; conflict: boolean } {
  const vin = row.chassis?.vin || "";
  if (Object.hasOwn(overrides, vin)) return { partNumber: overrides[vin].trim(), source: "manual", conflict: false };
  if (row.op && Object.hasOwn(parts, row.op)) return { partNumber: parts[row.op] || "", source: parts[row.op] ? "coois" : "missing", conflict: parts[row.op] === null };
  return { partNumber: fallback?.partNumber || "", source: fallback ? reference ? "reference" : "bom" : "missing", conflict: false };
}

/** Somente Material do cabeçalho da COOIS, associado à OP exata. Nunca usa a
 * primeira peça da BOM. null significa códigos conflitantes para a mesma OP. */
export function chassisPartsFromCoois(rows: Row[], ops: string[]): Record<string, string | null> {
  const key = (value: unknown) => String(value ?? "").trim().replace(/\.0+$/, "").replace(/^0+(?=\d)/, "");
  const allowed = new Map(ops.map((op) => [key(op), op]));
  const result: Record<string, string | null> = {};
  for (const row of rows) {
    const op = allowed.get(key(pick(row, cooisAliases().op)));
    if (!op) continue;
    const column = cooisAliases().material.map((alias) => Object.keys(row).find((name) => normalize(name) === normalize(alias))).find((name) => name !== undefined);
    const raw = String(column === undefined ? "" : row[column] ?? "").trim();
    const pn = /^\d{10}$/.test(raw) ? raw.slice(0, 8) + "-" + raw.slice(8) : raw;
    if (!validChassisPartNumber(pn)) continue;
    result[op] = Object.hasOwn(result, op) && result[op] !== pn ? null : pn;
  }
  return result;
}

/** Modelos são identificadores completos, nunca inferidos de componentes da BOM. */
export function labelIdentity(bom: Pick<Dataset, "name" | "revision" | "model">) {
  const model = bom.model?.trim().toUpperCase() || chassisModelCode(`${bom.name} ${bom.revision}`);
  return { model, lot: String(bomLotNumber(bom) ?? "") };
}

/** Referência exclusiva do PowerPoint enviado por Wesley: BC22S02 / BOM 1268.
 * Outros projetos e o identificador BC22X exigem cadastro explícito do ADM. */
export function templateLabelSetting(bom: Pick<Dataset, "name" | "revision" | "model">): ChassisLabelSetting | null {
  const { model, lot } = labelIdentity(bom);
  return model === "BC22S02" && lot === "1268" ? { model, lot, partNumber: "19006834-00", updatedAt: "" } : null;
}

export function buildChassisLabels(rows: VinRow[], setting: Pick<ChassisLabelSetting, "model" | "lot" | "partNumber">): ChassisLabel[] {
  if (!validChassisPartNumber(setting.partNumber)) throw Error("Cadastre o part number do chassi no formato 19006834-00.");
  if (!setting.model.trim() || !setting.lot.trim()) throw Error("Confira o modelo e o lote da BOM antes de gerar as etiquetas.");
  const seen = new Set<string>();
  return rows.map((row) => {
    if (row.review) throw Error("Confira o vínculo do chassi antes de gerar a etiqueta.");
    const vin = row.chassis?.vin || "";
    if (!validLabelVin(vin)) throw Error(`VIN inválido${vin ? ": " + vin : " ou ausente"}. São necessários 17 caracteres.`);
    if (seen.has(vin)) throw Error(`O VIN ${vin} está repetido na seleção.`);
    seen.add(vin);
    return { vin, partNumber: setting.partNumber, model: row.orderModel || setting.model, lot: setting.lot, op: row.op || "" };
  });
}

/** PDF vetorial. O mesmo desenho é escalado proporcionalmente em cada papel. */
export async function chassisLabelsPdf(labels: ChassisLabel[], { format = "a4-landscape", copies = 1 }: { format?: LabelFormat; copies?: number } = {}) {
  if (!labels.length) throw Error("Selecione ao menos um VIN.");
  if (!Number.isInteger(copies) || copies < 1 || copies > 10) throw Error("Escolha de 1 a 10 cópias por VIN.");
  if (labels.length * copies > 1000) throw Error("Gere até 1.000 etiquetas por arquivo.");
  if (!LABEL_FORMATS.some((item) => item.value === format)) throw Error("Formato de impressão inválido.");
  for (const label of labels) {
    if (!validLabelVin(label.vin) || !validChassisPartNumber(label.partNumber) || !label.model || !label.lot) throw Error("Etiqueta com VIN, part number, modelo ou lote inválido.");
  }
  const { PDFDocument, StandardFonts, rgb } = await import("pdf-lib");
  const pdf = await PDFDocument.create();
  pdf.setTitle("Identificação de chassi");
  pdf.setAuthor("Controle de Produção");
  const bold = await pdf.embedFont(StandardFonts.HelveticaBold), regular = await pdf.embedFont(StandardFonts.Helvetica), mono = await pdf.embedFont(StandardFonts.CourierBold);
  const logo = await pdf.embedPng(CHASSIS_LABEL_LOGO);
  const mm = 72 / 25.4, black = rgb(17 / 255, 24 / 255, 39 / 255), gray = rgb(91 / 255, 100 / 255, 114 / 255);
  const red = rgb(230 / 255, 0, 18 / 255), rule = rgb(214 / 255, 220 / 255, 226 / 255), panel = rgb(242 / 255, 244 / 255, 246 / 255);
  const size = format === "a4-landscape" ? [297, 210] : format === "a4-two" ? [210, 297] : [150, 100];
  const perPage = format === "a4-two" ? 2 : 1, margin = format === "label-150x100" ? 4 : 10;
  const width = size[0] * mm, height = size[1] * mm;
  const slotHeight = (height - 2 * margin * mm) / perPage;
  const scale = Math.min((width - 2 * margin * mm) / 780, (slotHeight - (perPage === 2 ? 8 * mm : 0)) / CHASSIS_LABEL_HEIGHT);
  const expanded = labels.flatMap((label) => Array.from({ length: copies }, () => label));
  const barcodes=new Map([...new Set(labels.map(label=>label.vin))].map(vin=>[vin,vinBarcode(vin)]));
  const extra=CHASSIS_LABEL_HEIGHT-440;
  const clean = (value: string) => [...String(value).normalize("NFC")].map((c) => regular.getCharacterSet().includes(c.codePointAt(0)!) ? c : "?").join("");
  for (let start = 0; start < expanded.length; start += perPage) {
    const page = pdf.addPage([width, height]);
    for (let slot = 0; slot < perPage && expanded[start + slot]; slot++) {
      const label = expanded[start + slot], x = (width - 780 * scale) / 2, y = height - margin * mm - slot * slotHeight - (slotHeight + CHASSIS_LABEL_HEIGHT * scale) / 2;
      const text = (raw: string, px: number, py: number, fontSize: number, font = bold, maxWidth = 716, color = black) => {
        const value = clean(raw), fit = Math.min(fontSize, maxWidth / Math.max(font.widthOfTextAtSize(value, 1), 1));
        page.drawText(value, { x: x + px * scale, y: y + py * scale, size: fit * scale, font, color });
      };
      const line = (py: number) => page.drawLine({ start: { x: x + 32 * scale, y: y + py * scale }, end: { x: x + 748 * scale, y: y + py * scale }, thickness: .8 * scale, color: rule });
      page.drawRectangle({ x, y, width: 780 * scale, height: CHASSIS_LABEL_HEIGHT * scale, borderColor: rule, borderWidth: .9 * scale });
      page.drawRectangle({ x, y: y + (CHASSIS_LABEL_HEIGHT-6) * scale, width: 780 * scale, height: 6 * scale, color: red });
      page.drawImage(logo, { x: x + 32 * scale, y: y + (348.3+extra) * scale, width: 108 * scale, height: 60.7 * scale });
      text("IDENTIFICAÇÃO DE CHASSI", 166, 392+extra, 12, bold, 430, gray);
      text(label.model, 164, 351+extra, 34, bold, 440);
      page.drawRectangle({ x: x + 624 * scale, y: y + (365+extra) * scale, width: 124 * scale, height: 34 * scale, color: panel });
      const lot = `BOM ${label.lot}`;
      text(lot, 686 - bold.widthOfTextAtSize(clean(lot), 12) / 2, 376+extra, 12, bold, 112);
      line(323+extra);
      page.drawRectangle({ x: x + 32 * scale, y: y + 164 * scale, width: 716 * scale, height: (135+extra) * scale, color: panel });
      page.drawRectangle({ x: x + 32 * scale, y: y + 164 * scale, width: 4 * scale, height: (135+extra) * scale, color: red });
      text("VIN / NÚMERO DE SÉRIE", 54, 270+extra, 11, bold, 670, gray);
      text(label.vin, 51, 199+extra, 58, mono, 670);
      const barcode=barcodes.get(label.vin)!,box=VIN_BARCODE_BOX,module=box.width/barcode.modules;
      page.drawRectangle({x:x+box.x*scale,y:y+(CHASSIS_LABEL_HEIGHT-box.y-box.height)*scale,width:box.width*scale,height:box.height*scale,color:rgb(1,1,1)});
      for(const bar of barcode.bars)page.drawRectangle({x:x+(box.x+bar.x*module)*scale,y:y+(CHASSIS_LABEL_HEIGHT-box.y-box.height+box.paddingY)*scale,width:bar.width*module*scale,height:(box.height-box.paddingY*2)*scale,color:rgb(0,0,0)});
      text("PART NUMBER / P.N.", 33, 132, 11, bold, 450, gray);
      text(label.partNumber, 31, 85, 44, bold, label.op ? 465 : 716);
      if (label.op) {
        page.drawLine({ start: { x: x + 506 * scale, y: y + 80 * scale }, end: { x: x + 506 * scale, y: y + 143 * scale }, thickness: .8 * scale, color: rule });
        text("ORDEM DE PRODUÇÃO", 538, 132, 10, bold, 210, gray);
        text(label.op, 537, 90, 20, bold, 210);
      }
      line(55);
      text("CONTROLE DE PRODUÇÃO", 32, 25, 9, regular, 360, gray);
      text("BYD BRASIL", 748 - regular.widthOfTextAtSize("BYD BRASIL", 9), 25, 9, regular, 200, gray);
    }
  }
  return pdf.save();
}

