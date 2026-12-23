// Itens OK e em falta de cada OP: a conta do e-mail, da planilha e da assinatura do envio automático (dados fictícios).
import test from "node:test";
import assert from "node:assert/strict";
import * as xlsx from "xlsx";
import { joinExcelMB51 } from "../lib/excel-mb51.ts";
import { shortageReport } from "../lib/shortages.ts";
import { graficoModel, WANT_ALL } from "../lib/grafico-model.ts";
import { warehouseWorkbook } from "../lib/warehouse.ts";
import type { Dataset } from "../lib/materials.ts";

const ops = ["19000009001", "19000009002", "19000009003", "19000009004"];
const part = (n: number) => `1000000${n}-00`;
const base = [1, 2, 3, 4, 5, 6, 7].map((n) => ({ id: String(n), material: part(n), description: `PECA ${n}`, unit: "PCS", classification: n === 7 ? "A" : "C", required: 4, consumption: {} }));
let item = 0;
const move = (op: string, n: number, quantity: number) => ({ Ordem: op, Material: part(n), Centro: "BR02", Depósito: "7000", "Tipo de movimento": "261", Quantidade: -quantity, "UM básica": "PCS", "Doc.material": `49000000${String(++item).padStart(2, "0")}`, "Item doc.material": "1", "Data de lançamento": "2026-12-20" });
const all = (op: string) => [1, 2, 3, 4, 5, 6, 7].map((n) => move(op, n, 4));
const movements = [...all(ops[0]), move(ops[1], 1, 4), move(ops[1], 2, 1), ...all(ops[2]).slice(0, 6)];
const statuses = { [ops[0]]: { status: "complete" as const, updatedAt: "" }, [ops[1]]: { status: "waiting" as const, updatedAt: "" }, [ops[2]]: { status: "complete" as const, updatedAt: "" } };
function model(extra = movements, states: Parameters<typeof graficoModel>[0]["statuses"] = statuses) {
  const joined = joinExcelMB51(base, ops, extra, true);
  const data = { id: "consumo:x", name: "BC12S01", revision: "1447", source: "Teste", rows: joined.rows, ops, mb51Evidence: joined.mb51Evidence, mb51Mode: "movement-type", mb51OrderCoverage: joined.mb51OrderCoverage } as unknown as Dataset;
  const stock = (id: string) => ({ id, name: id, revision: "", source: "MB52", updatedAt: "2026-12-23T09:00:00Z", rows: base.map((row) => ({ material: row.material, unit: "PCS", quantity: id === "2000" ? 50 : 0, center: "BR02", depot: id })) }) as unknown as Dataset;
  const stocks = [stock("7000"), stock("2000"), null];
  const rows = shortageReport(data, stocks[0], null, stocks[1], null, true).allRows;
  return { data, rows, stocks, result: graficoModel({ data, rows, ops, stocks, statuses: states, checks: {}, ready: true, sourceReady: true, control: null, coois: null, forms: null }, WANT_ALL) };
}

test("cada OP traz todos os itens da BOM como OK ou em falta, e a concluída com item em aberto é divergência", () => {
  const { result } = model(), by = Object.fromEntries(result.situations.map((entry) => [entry.op, entry]));
  assert.deepEqual(Object.keys(by), ops.slice(0, 3), "só as OPs que a equipe marcou");
  assert.deepEqual([by[ops[0]].total, by[ops[0]].ok, by[ops[0]].missing.length, by[ops[0]].divergent], [7, 7, 0, false]);
  assert.deepEqual([by[ops[1]].ok, by[ops[1]].missing.length], [1, 6]);
  assert.deepEqual(by[ops[1]].missing.slice(0, 2).map((line) => [line.material, line.pending]), [[part(7), 4], [part(2), 3]], "classe A primeiro");
  assert.deepEqual([by[ops[2]].ok, by[ops[2]].missing.length, by[ops[2]].divergent], [6, 1, true]);
  for (const entry of result.situations) assert.equal(entry.ok + entry.missing.length + entry.review, entry.total);
});

test("e-mail: tabela por OP com o que falta e aviso da OP concluída em aberto", () => {
  const { html, text } = model().result.message([], { sender: "", link: "https://portal.test/", now: new Date(2026, 11, 23, 8) });
  assert.match(html, /Itens OK e em falta de cada OP[\s\S]*1 de 3 OPs estão completas/);
  assert.match(html, /1 OP concluída com item em aberto na MB51/);
  assert.match(html, /10000007-00 PECA 7: 4 PCS[\s\S]*e mais 1 na planilha/);
  assert.match(text, /OP 19000009003[\s\S]*Concluída, em aberto na MB51/);
});

test("planilha: resumo por OP e todos os itens × OPs, batendo com o e-mail", () => {
  const { data, rows, stocks, result } = model();
  const book = warehouseWorkbook(xlsx, { items: result.pending, statuses, report: result.report, bom: data, stocks: stocks as never, filter: "", classLabel: "", version: "t", situations: { rows, orders: result.situations } });
  assert.deepEqual(book.SheetNames, ["Total_por_Item", "Falta_por_OP", "Situacao_por_OP", "Itens_por_OP", "Criterios"]);
  const matrix = xlsx.utils.sheet_to_json<Record<string, unknown>>(book.Sheets.Itens_por_OP), summary = xlsx.utils.sheet_to_json<Record<string, unknown>>(book.Sheets.Situacao_por_OP);
  assert.equal(matrix.length, 7);
  assert.equal(matrix.find((row) => row.Material === part(2))![`OP ${ops[1]}`], "FALTA 3");
  for (const entry of result.situations) {
    assert.equal(matrix.filter((row) => row[`OP ${entry.op}`] === "OK").length, entry.ok);
    assert.equal(matrix.filter((row) => String(row[`OP ${entry.op}`]).startsWith("FALTA")).length, entry.missing.length);
    assert.equal(summary.find((row) => row.OP === entry.op)!.OK, entry.ok);
  }
});

test("assinatura do envio: muda com consumo ou status, e não com a hora da leitura", () => {
  const first = model().result.signature;
  assert.equal(model().result.signature, first);
  assert.notEqual(model([...movements, move(ops[1], 3, 4)]).result.signature, first);
  assert.notEqual(model(movements, { ...statuses, [ops[1]]: { status: "complete", updatedAt: "" } }).result.signature, first);
});
