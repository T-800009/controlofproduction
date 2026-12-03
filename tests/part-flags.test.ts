// Peças KIT (não pedem ao 2000) e removidas (fora da BOM) na conferência BOM × OP.
import { test } from "node:test";
import assert from "node:assert/strict";
import { shortageReport, markOkRows } from "../lib/shortages.ts";
import { applyPartFlags, flagsMap, partKey } from "../lib/part-flags.ts";
import { summarizeOpProgress } from "../lib/op-progress.ts";
import { warehouseReport } from "../lib/warehouse.ts";

const row = (material: string, required: number, consumption: Record<string, number>) => ({ id: material, material, description: "Peça " + material, unit: "PCS", classification: "C", required, consumption });
const bom: any = { id: "consumo:teste", name: "Teste", revision: "BOM 1", source: "", ops: ["OP1", "OP2"], rows: [row("11111111-00", 2, { OP1: 0, OP2: 0 }), row("22222222-00", 4, { OP1: 4, OP2: 1 }), row("33333333-00", 1, { OP1: 0, OP2: 1 })] };
const stock = (qty: number, depot: string): any => ({ id: depot, rows: bom.rows.map((r: any) => ({ material: r.material, unit: "PCS", quantity: qty, center: "BR02", depot })) });

test("KIT continua na conferência, mas não pede ao 2000; removida sai de tudo e fica para restaurar", () => {
  const base = shortageReport(bom, stock(0, "7000"), null, stock(50, "2000"));
  assert.equal(base.rows.length, 4, "11111111 nas duas OPs, 22222222 na OP2, 33333333 na OP1");
  const flags = flagsMap([
    { material: "11111111-00", kit: true, removed: false },
    { material: "3333333300", kit: false, removed: true },
  ]);
  assert.equal(partKey("3333333300"), partKey("33333333-00"), "mesmo critério do WAREHOUSE");
  const report = applyPartFlags(base, flags);
  assert.deepEqual(report.rows.map((r) => [r.op, r.material, r.stockSituation, r.request, !!r.kit]), [
    ["OP1", "11111111-00", "kit", 0, true],
    ["OP2", "11111111-00", "kit", 0, true],
    ["OP2", "22222222-00", "transfer_2000", 3, false],
  ]);
  assert.equal(report.rows[0].pending, 2, "a diferença SAP do KIT continua na conferência");
  assert.ok(!report.allRows.some((r) => r.material === "33333333-00"), "removida sai de todas as listas");
  assert.ok(!report.completed.some((r) => r.material === "33333333-00"));
  assert.deepEqual(report.removedParts, [{ material: "3333333300", description: "Peça 33333333-00", unit: "PCS", rows: 2 }]);
  assert.equal(base.rows.length, 4, "o relatório original não muda");
  // WAREHOUSE: KIT e removida não viram pedido
  const warehouse = warehouseReport(report.allRows, {}, {});
  assert.deepEqual(warehouse.items.map((item) => item.material), ["22222222-00"]);
  assert.equal(warehouse.kitItems, 2);
  // Percentual: removida não conta; KIT continua pendente (só não pede material)
  const progress = summarizeOpProgress(report.allRows, ["OP1", "OP2"]);
  assert.deepEqual(progress.map((item) => [item.op, item.classes.C.total, item.classes.C.done]), [["OP1", 2, 1], ["OP2", 2, 0]]);
  // OK marcado tem prioridade no filtro (OK · não pede ao 2000)
  const ok = markOkRows(report, {}, { OP1: { status: "complete", updatedAt: "2026-10-13" } } as any);
  assert.equal(ok.rows[0].stockSituation, "ok_marked");
  assert.equal(ok.removedParts.length, 1, "a lista das removidas continua");
  assert.deepEqual(applyPartFlags(base, flagsMap([])).rows, base.rows, "sem marcações, nada muda");
});
