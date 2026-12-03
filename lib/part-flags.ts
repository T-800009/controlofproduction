/**
 * Peças marcadas pelo ADM numa BOM (vale para todas as OPs dela):
 * - KIT: continua na conferência, mas não vira pedido ao 2000 nem entra na
 *   lista do Warehouse (o kit chega por outro fluxo);
 * - Removida: a peça não é usada; sai da conferência, do WAREHOUSE, dos
 *   gráficos e do e-mail. Fica na lista "Peças removidas" para restaurar.
 */
import { normalize, type Row } from "./materials.ts";

export type PartFlag = { material: string; kit: boolean; removed: boolean; updatedAt?: string };
export type PartFlags = Map<string, PartFlag>;
/** Mesmo critério do WAREHOUSE: "16125736-00" e "1612573600" são a mesma peça. */
export const partKey = (material: unknown) => normalize(String(material ?? "").trim().replace(/\.0+$/, ""));
export const flagsMap = (list: PartFlag[] = []): PartFlags => new Map(list.filter((flag) => flag.kit || flag.removed).map((flag) => [partKey(flag.material), flag]));

export type RemovedPart = { material: string; description: string; unit: string; rows: number };
type Report = { rows: Row[]; completed: Row[]; reviewRows: Row[]; allRows: Row[]; scrapRows?: Row[] };

/** Aplica KIT e Removida ao relatório da BOM × OP (sem alterar o original). */
export function applyPartFlags<T extends Report>(report: T, flags: PartFlags): T & { removedParts: RemovedPart[] } {
  if (!flags.size) return { ...report, removedParts: [] };
  const marked = new Map<Row, Row | null>();
  const decide = (row: Row): Row | null => {
    if (marked.has(row)) return marked.get(row)!;
    const flag = flags.get(partKey(row.material));
    let out: Row | null = row;
    if (flag?.removed) out = null;
    else if (flag?.kit) {
      // Pendente de KIT: a diferença SAP continua (conferência e percentual), só não pede material.
      out = row.completion === "pending" ? { ...row, kit: true, stockSituation: "kit", request: 0, transferable2000: 0, uncoveredBoth: 0 } : { ...row, kit: true };
    }
    marked.set(row, out);
    return out;
  };
  const keep = (rows: Row[] = []) => rows.map(decide).filter((row): row is Row => row !== null);
  const result = { ...report, rows: keep(report.rows), completed: keep(report.completed), reviewRows: keep(report.reviewRows), allRows: keep(report.allRows) };
  if (report.scrapRows) (result as Report).scrapRows = keep(report.scrapRows);
  // Lista para restaurar: todas as peças removidas desta BOM, com a descrição das linhas.
  const removedParts = [...flags.values()]
    .filter((flag) => flag.removed)
    .map((flag) => {
      const lines = report.allRows.filter((row) => partKey(row.material) === partKey(flag.material));
      return { material: flag.material, description: String(lines[0]?.description || ""), unit: String(lines[0]?.unit || ""), rows: lines.length };
    })
    .sort((a, b) => a.material.localeCompare(b.material));
  return { ...result, removedParts };
}
