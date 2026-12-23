// SCRAP das OPs: depósito 1500 da MB51 × SCRAP FORM × consumo acima da BOM (dados fictícios).
import test from "node:test";
import assert from "node:assert/strict";
import { joinExcelMB51 } from "../lib/excel-mb51.ts";
import { orderReport } from "../lib/report.ts";
import { scrapOrders } from "../lib/scrap-orders.ts";
import { graficoEmail } from "../lib/grafico-email.ts";
import { summarizeOpProgress } from "../lib/op-progress.ts";

const ops = ["19000009001", "19000009002", "19000009003", "19000009004"];
const part = (n: number) => `1000000${n}-00`;
const bom = [1, 2, 3, 4, 5, 6].map((n) => ({ id: String(n), material: part(n), description: `PECA ${n}`, unit: "PCS", classification: n === 2 ? "C" : "A", required: 4, s1500: n === 1 ? 2 : 0, consumption: {} }));
let item = 0;
const move = (op: string, n: number, quantity: number, depot = "7000", type = "261") => ({ Ordem: op, Material: part(n), "Texto breve material": `PECA ${n}`, Centro: "BR02", Depósito: depot, "Tipo de movimento": type, Quantidade: type === "261" ? -quantity : quantity, "UM básica": "PCS", "Doc.material": `49000000${String(++item).padStart(2, "0")}`, "Item doc.material": "1", "Data de lançamento": "2026-12-20" });
const form = (number: string, op: string, n: number, quantity: number, status = "signed") => ({ number, status, data: { items: [{ material: part(n), op, quantity, name: `PECA ${n}` }] } });
function run(movements: Record<string, unknown>[], forms: ReturnType<typeof form>[] | null) {
  const joined = joinExcelMB51(bom, ops, movements, true);
  const rows = ops.flatMap((op) => orderReport(joined.rows, op).map((row) => ({ ...row, op })));
  return { rows, scrap: scrapOrders({ ops: ops.slice(0, 3), rows, evidence: joined.mb51Evidence, forms }) };
}
const of = (scrap: ReturnType<typeof scrapOrders>, op: string, n: number) => scrap.items.find((entry) => entry.op === op && entry.material === part(n));

test("cruza a saída do 1500, o SCRAP FORM e o consumo acima da BOM por material e OP", () => {
  const { scrap } = run([
    move(ops[0], 1, 4), move(ops[0], 1, 1, "1500"), // 4 da BOM + 1 de SCRAP, com formulário
    move(ops[0], 2, 4), move(ops[0], 2, 1, "SCRAP PROCESS"), // classe C sai direto do 1500
    move(ops[0], 3, 3), move(ops[0], 3, 1, "1500"), // a BOM só fecha contando o SCRAP
    move(ops[1], 1, 5), // SCRAP lançado junto na OP, com formulário
    move(ops[1], 3, 6), // acima da BOM, sem nada que explique
    move(ops[1], 4, 1, "1500"), move(ops[1], 4, 1, "1500", "262"), // estornado: não sobrou SCRAP
    move(ops[2], 4, 4), move(ops[2], 4, 2, "1500"),
    move(ops[3], 1, 1, "1500"), // OP fora do e-mail
  ], [form("SCRAP-1", ops[0], 1, 1), form("SCRAP-2", ops[1], 1, 1), form("SCRAP-3", ops[2], 4, 1), form("SCRAP-4", ops[2], 5, 1, "signing"), form("SCRAP-5", ops[2], 6, 1, "draft"), form("SCRAP-6", ops[3], 6, 1)]);
  assert.deepEqual([of(scrap, ops[0], 1)!.state, of(scrap, ops[0], 1)!.posted, of(scrap, ops[0], 1)!.formQuantity, of(scrap, ops[0], 1)!.excess], ["matched", 1, 1, 1]);
  assert.equal(of(scrap, ops[0], 2)!.label, "Lançado no 1500", "classe C não precisa de SCRAP FORM");
  assert.deepEqual([of(scrap, ops[0], 3)!.state, of(scrap, ops[0], 3)!.closesWithScrap], ["no-form", true]);
  assert.equal(of(scrap, ops[1], 1)!.label, "Lançado junto na OP");
  assert.deepEqual([of(scrap, ops[1], 3)!.state, of(scrap, ops[1], 3)!.excess], ["excess", 2]);
  assert.equal(of(scrap, ops[1], 4), undefined);
  assert.equal(of(scrap, ops[2], 4)!.state, "different");
  assert.equal(of(scrap, ops[2], 5)!.label, "Sem saída do 1500");
  assert.equal(of(scrap, ops[2], 6), undefined, "rascunho não conta");
  assert.ok(scrap.items.every((entry) => entry.op !== ops[3]));
  assert.deepEqual([scrap.postings, scrap.postedOps, scrap.forms, scrap.stock1500], [4, 2, 4, 1]);
});

test("material que passa da BOM na maioria das OPs é diferença da BOM, não SCRAP", () => {
  const { scrap } = run(ops.slice(0, 3).map((op) => move(op, 5, 6)), []);
  assert.equal(scrap.items.length, 0);
  assert.deepEqual(scrap.systematic, [{ material: part(5), description: "PECA 5", ops: 3 }]);
});

test("e-mail do GRÁFICO: seção de SCRAP no HTML e no texto, sem somar o consumo de novo", () => {
  const { rows, scrap } = run([move(ops[0], 1, 4), move(ops[0], 1, 1, "1500")], [form("SCRAP-1", ops[0], 1, 1)]);
  const statuses = Object.fromEntries(ops.slice(0, 3).map((op) => [op, { status: "waiting" as const, updatedAt: "" }]));
  const input = { bom: { name: "BC12S01", revision: "1447" }, summary: summarizeOpProgress(rows, ops.slice(0, 3)), statuses, items: [], consumption: true, materials: false, charts: [], rows, now: new Date(2026, 11, 23, 8) };
  const mail = graficoEmail({ ...input, scrap, sources: [{ name: "SCRAP · depósito 1500", source: "MB51\n1 movimento em 1 OP", updatedAt: "2026-12-23T09:43:00Z" }] });
  assert.match(mail.html, /SCRAP das OPs[\s\S]*Hoje, 1 material desta BOM tem saldo no 1500/);
  assert.match(mail.html, /BOM 4<br>[\s\S]{0,80}consumo 5, 1 a mais/);
  assert.match(mail.html, /SCRAP-1[\s\S]*Conciliado/);
  assert.match(mail.text, /SCRAP das OPs[\s\S]*SCRAP FORM: 1 PCS, SCRAP-1/);
  assert.match(mail.html, /SCRAP nas OPs[\s\S]*1 caso · nenhum a conciliar/);
  assert.ok(!mail.html.includes("Leitura não informada"));
  const none = graficoEmail({ ...input, scrap: run([move(ops[0], 1, 4)], null).scrap });
  assert.match(none.html, /Nenhum SCRAP nestas OPs/);assert.ok(!/nenhum SCRAP FORM cita/.test(none.html), "formulários não lidos: não afirma");
  assert.ok(!graficoEmail(input).html.includes("SCRAP das OPs"));
});
