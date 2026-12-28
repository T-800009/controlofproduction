// Relatório de Avarias (FO.QA.A.049) → itens da baixa em CC. PDFs do Excel com códigos fictícios.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { PDFDocument, StandardFonts } from "pdf-lib";
import { pageText } from "../lib/pdf-text.ts";
import { isDamageReport, readDamageReport } from "../lib/damage-report.ts";
import { ccTotals } from "../lib/cc-form.ts";

const pagesOf = async (bytes: Uint8Array) => {
  const doc = await PDFDocument.load(bytes, { updateMetadata: false });
  return Array.from({ length: doc.getPageCount() }, (_, index) => pageText(doc, index));
};
const fixture = (name: string) => pagesOf(new Uint8Array(readFileSync(new URL("./fixtures/" + name, import.meta.url))));
const EXPECTED = [
  ["99000001-00", -3, "Caixa de alumínio de teste para alojamento - C4"],
  ["99000002-00", -1, "Caixa de alumínio de teste para alojamento - A6"],
  ["99000003-00", -2, "Borracha"],
  ["99000004-00", -356, "Parafuso de fixação"],
  ["BR99000005", -4, "Adesivo de teste modelo X"],
];

test("rev.01 e rev.02: código, quantidade (não o nº do item) e observação de cada linha", async () => {
  for (const name of ["rev01", "rev02"]) {
    const pages = await fixture(`avarias/${name}.pdf`);
    assert.equal(isDamageReport(pages), true, name);
    const report = readDamageReport(pages, { wh: "1600", costCenter: "BR000999", costCenterDescription: "Teste" });
    assert.deepEqual(report.items.slice(0, 5).map((item) => [item.material, item.quantity, item.description]), EXPECTED, name);
    assert.equal(report.items.length, 6, `${name}: legenda de foto depois da tabela não é item`);
    // Descrição quebrada em várias linhas volta inteira (até o limite do campo).
    assert.equal(report.items[5].quantity, -12);
    assert.match(report.items[5].description, /^Descrição comprida de teste que não cabe em uma linha só da coluna de observação e por isso/);
    assert.ok(report.items.every((item) => item.unitCost === null && item.wh === "1600" && item.costCenter === "BR000999"), "Custo e depósito não vêm do relatório");
    assert.deepEqual(report.notes, []);
  }
});
test("Remarks só com o que o relatório diz", async () => {
  const first = readDamageReport(await fixture("avarias/rev01.pdf"));
  assert.equal(first.number, "");
  assert.equal(first.mainReason, "Damaged materials listed in the Quality damage report, identified and segregated, awaiting disposal.");
  assert.equal(first.action, "Write off the damaged quantities through cost center BR000411 - Operational - Chassis.");
  const second = readDamageReport(await fixture("avarias/rev02.pdf"));
  assert.equal(second.number, "RA-0099-2026");
  assert.equal(second.mainReason, "Damaged materials listed in the Quality damage report RA-0099-2026, identified and segregated.");
});

test("rev.01 com valores: custo do relatório em duas casas e linha de total fora da lista", async () => {
  const report = readDamageReport(await fixture("avarias/rev01-valores.pdf"));
  assert.equal(report.number, "99/2026");
  assert.deepEqual(report.items.map((item) => [item.material, item.quantity, item.description]), [
    ["99000001-00", -3, "Caixa de alumínio de teste para alojamento - C4"],
    ["99000002-00", -1, "Caixa de alumínio de teste para alojamento - A6"],
    ["99000004-00", -356, "Parafuso de fixação"],
    ["99000003-00", -5, "Etiqueta"],
    ["BR99000005", -3, "Adesivo de teste modelo X"],
  ]);
  assert.deepEqual(report.items.slice(1).map((item) => item.unitCost), [2100.6, 0.2, null, null], 'Custo com duas casas; "---" é sem valor');
  assert.equal(report.items[0].unitCost, 1234.49);
  assert.equal(report.fileCost, -5874.89, "Total do relatório, centavo a centavo");
  assert.equal(ccTotals({ items: report.items }).cost, -5875.27, "Quantidade × custo de duas casas");
  assert.deepEqual(report.notes, []);
});

async function drawn(cells: [string, number, number][]) {
  const doc = await PDFDocument.create();
  const page = doc.addPage([600, 400]), font = await doc.embedFont(StandardFonts.Helvetica);
  for (const [text, x, y] of cells) page.drawText(text, { x, y, size: 9, font });
  return pagesOf(await doc.save({ useObjectStreams: false }));
}
const HEADER: [string, number, number][] = [["Rastreabilidade", 250, 330], ["Código", 60, 300], ["Item", 160, 300], ["Quantidade", 200, 300], ["Observação", 400, 300]];
test("quantidade ilegível é avisada, nunca trocada pelo número do item", async () => {
  const report = readDamageReport(await drawn([...HEADER, ["99000001-00", 50, 280], ["1", 167, 280], ["dois", 215, 280], ["Peça A", 410, 280], ["99000002-00", 50, 265], ["2", 167, 265], ["7", 222, 265], ["Peça B", 410, 265]]));
  assert.deepEqual(report.items.map((item) => item.quantity), [null, -7]);
  assert.deepEqual(report.notes, ["Item 1 (99000001-00): não li a quantidade."]);
});
test("total que não bate com quantidade × unitário: usa o unitário e avisa", async () => {
  const report = readDamageReport(await drawn([...HEADER, ["Valor unit. (R$)", 480, 300], ["Valor total (R$)", 540, 300], ["99000001-00", 50, 280], ["1", 167, 280], ["2", 222, 280], ["Peça A", 410, 280], ["10,00", 500, 280], ["200,00", 560, 280]]));
  assert.deepEqual([report.items[0].unitCost, report.items[0].description], [10, "Peça A"]);
  assert.match(report.notes[0], /não bate com quantidade × valor unitário; usei o unitário/);
});
test("PDF escaneado, tabela vazia e outro formulário: erro claro", async () => {
  const blank = await PDFDocument.create();
  blank.addPage([300, 300]);
  const empty = await pagesOf(await blank.save());
  assert.equal(isDamageReport(empty), false);
  assert.throws(() => readDamageReport(empty), /só imagem \(escaneado\)/);
  assert.throws(() => readDamageReport([]), /só imagem/);
  const none = await drawn(HEADER);
  assert.throws(() => readDamageReport(none), /está vazia/);
  const other = await fixture("legado/legado-cc-assinado.pdf");
  assert.equal(isDamageReport(other), false, "FO.FI.C.007 assinado continua entrando por Adicionar PDFs");
  assert.throws(() => readDamageReport(other), /Não achei a tabela de Rastreabilidade/);
});
test("formulários antigos nunca são confundidos com o Relatório de Avarias", async () => {
  for (const name of ["legado-scrap", "legado-scrap-completo", "legado-scrap-assinado", "legado-scrap-regravado"]) assert.equal(isDamageReport(await fixture(`legado/${name}.pdf`)), false, name);
});
