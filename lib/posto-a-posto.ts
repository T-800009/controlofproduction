import { normalize, partNumber } from "./materials.ts";
import { bomLotNumber } from "./chassis.ts";

export type PostoRow = { material: string; posto: string; rack: string; location: string };
export type PostoLayout = { rows: PostoRow[]; fileName: string; sheet: string; importedAt: string };
export type PostoResponse = { layout: PostoLayout | null; name: string; revision: string; version: string; canImport: boolean };

export const POSTO_MAX_ROWS = 12_000;
export const POSTO_MAX_FILE = 8_000_000;
const MATERIAL = /^(?=[A-Z0-9._/-]*\d)[A-Z0-9][A-Z0-9._/-]{0,79}$/;
const POSTO = /^(?:P(?:OSTO)?\s*)?(\d{1,2}(?:[.,]\d{1,2})?[A-Z]?)$/i;
const UNCONFIRMED = /\b(?:validar|a confirmar|a definir|sem local|n[aã]o (?:confirmad[oa]|definid[oa])|pendente)\b/i;
const text = (value: unknown) => String(value ?? "").replace(/[\u0000-\u001f\u007f]+/g, " ").trim();
const postoCode = (value: unknown) => {
  const code = POSTO.exec(text(value))?.[1];
  return code ? "P" + code.toUpperCase().replace(".", ",") : "";
};
const address = (value: unknown) => {
  const entry = text(value);
  return entry.length <= 120 && !UNCONFIRMED.test(entry) && !/^(?:[-–—]+|n\/?a|tbd)$/i.test(entry) ? entry : "";
};
const keyOf = ({ material, posto, rack, location }: PostoRow) => JSON.stringify([material, posto, rack, location]);
export const comparePostos = (a: string, b: string) => a.localeCompare(b, "pt-BR", { numeric: true });

/** Arquivos com lote explícito pertencem apenas à revisão que ele identifica. */
export function checkPostoFileScope(fileName: string, project: { name: string; revision: string }) {
  const name = fileName.replace(/_/g, " ");
  const lots = [...name.matchAll(/\b(?:(?:DW[BG]|BOM)[\s.#-]*|BC\d{2}[A-Z0-9]*[\s.#-]+)(\d{3,6})(?![A-Z0-9])/gi)].map((match) => Number(match[1]));
  const lot = bomLotNumber(project);
  if (lot !== null && lots.some((value) => value !== lot)) throw Error(`O lote do arquivo difere da BOM ${lot}. Escolha a planilha desta revisão.`);
  const model = /\bBC\d{2}/i.exec(project.name)?.[0].toUpperCase();
  const models = [...name.toUpperCase().matchAll(/\b(BC\d{2})[A-Z0-9]*\b/g)].map((match) => match[1]);
  if (model && models.some((value) => value !== model)) throw Error(`O modelo do arquivo difere do projeto ${model}. Confira o Posto a Posto selecionado.`);
}

const HEADERS = {
  material: ["SAP", "Código SAP", "SAP No.", "Material", "Código de material", "Part Number", "PN"],
  posto: ["Posto", "Posto de montagem", "Estação", "Station", "Assembly Station"],
  rack: ["Rack", "Rack atual", "Rack confirmado", "Endereço do rack"],
  location: ["Localização posto a posto", "Localização", "Localização atual", "Locação", "Endereço"],
  origin: ["Origem do local", "Situação do local", "Validação da localização"],
  action: ["Ação", "Decisão", "Status"],
};

export function parsePostoSheet(matrix: unknown[][]) {
  for (let index = 0; index < Math.min(matrix.length, 25); index++) {
    const header = matrix[index].map(normalize);
    const column = (aliases: string[]) => aliases.map((alias) => header.indexOf(normalize(alias))).find((i) => i >= 0) ?? -1;
    const materialColumn = column(HEADERS.material), postoColumn = column(HEADERS.posto);
    if (materialColumn < 0 || postoColumn < 0) continue;
    const rackColumn = column(HEADERS.rack), locationColumn = column(HEADERS.location);
    const originColumn = column(HEADERS.origin), actionColumn = column(HEADERS.action);
    const rows = new Map<string, PostoRow>();
    let skipped = 0;
    for (const cells of matrix.slice(index + 1)) {
      if (!text(cells[materialColumn]) && !text(cells[postoColumn])) continue;
      const material = partNumber(cells[materialColumn]), posto = postoCode(cells[postoColumn]);
      const action = normalize(cells[actionColumn]);
      if (!MATERIAL.test(material) || !posto || /^(?:tirar|retirar|remover|foradoposto)$/.test(action)) {
        skipped++;
        continue;
      }
      const pendingAddress = UNCONFIRMED.test(text(cells[originColumn]));
      const row = { material, posto, rack: pendingAddress ? "" : address(cells[rackColumn]), location: pendingAddress ? "" : address(cells[locationColumn]) };
      rows.set(keyOf(row), row);
      if (rows.size > POSTO_MAX_ROWS) throw Error("A planilha tem postos demais. Separe o Posto a Posto por BOM.");
    }
    return { rows: [...rows.values()], skipped };
  }
  return null;
}

/** O servidor guarda só as atribuições usadas nos cartões de material. */
export function validatePostoRows(value: unknown): PostoRow[] {
  if (!Array.isArray(value) || !value.length || value.length > POSTO_MAX_ROWS) throw Error("Envie de 1 a 12.000 localizações por BOM.");
  const rows = new Map<string, PostoRow>();
  for (const entry of value) {
    const material = partNumber(entry?.material), posto = postoCode(entry?.posto);
    if (!entry || typeof entry.material !== "string" || !MATERIAL.test(material) || !posto ||
        typeof entry.rack !== "string" || address(entry.rack) !== entry.rack ||
        typeof entry.location !== "string" || address(entry.location) !== entry.location) {
      throw Error("Localização inválida. Confira material, posto, rack e endereço.");
    }
    const row = { material, posto, rack: entry.rack, location: entry.location };
    rows.set(keyOf(row), row);
  }
  return [...rows.values()];
}

export function postoByMaterial(rows: PostoRow[]) {
  const materials = new Map<string, PostoRow[]>();
  for (const row of rows) {
    const list = materials.get(row.material) ?? [];
    list.push(row);
    materials.set(row.material, list);
  }
  for (const list of materials.values()) list.sort((a, b) => comparePostos(a.posto, b.posto));
  return materials;
}

export function postoLocationLabel({ posto, rack, location }: PostoRow) {
  return [posto, rack && `Rack ${rack}`, location, !rack && !location && "Endereço a confirmar"].filter(Boolean).join(" · ");
}
