import test from "node:test";
import assert from "node:assert/strict";
import { PDFArray, PDFDocument, PDFRawStream, decodePDFRawStream } from "pdf-lib";
import { buildChassisLabels, chassisLabelsPdf, chassisPartsFromCoois, labelIdentity, resolveChassisLabelPart, templateLabelSetting, validLabelVin } from "../lib/chassis-labels.ts";
import { cooisHeaders } from "../lib/coois.ts";
import type { VinRow } from "../lib/bom-vin.ts";

const row = (vin = "99L4T84T9V9001010", op: string | null = "19000090001"): VinRow => ({ position: 1, op, state: "line", chassis: { seq: 1, vin, model: "BC22S02", lot: "DWB1268", line: "1", entry: "2026-10-01", exit: "" } });
const setting = { partNumber: "19006834-00", model: "BC22S02", lot: "1268", updatedAt: "" };

test("P.N. segue a OP exata na COOIS, sem usar a primeira peça da BOM", () => {
  const found = chassisPartsFromCoois([
    { Ordem: "00019000090001", Material: "1900683400", Componente: "11111111-00" },
    { Ordem: "19000090002", Material: "19000002-00" },
    { Ordem: "19000090003", Material: "19000003-00" },
    { Ordem: "19000090004", Componente: "19000004-00" },
  ], ["19000090001", "19000090002", "19000090004"]);
  assert.deepEqual(found, { "19000090001": "19006834-00", "19000090002": "19000002-00" });
});
test("P.N. da ordem tem prioridade sobre Material; conflitos não escolhem um dos códigos", () => {
  assert.deepEqual(chassisPartsFromCoois([
    { Ordem: "19000090001", Material: "11111111-00", "Material da ordem": "19000001-00" },
    { Ordem: "19000090002", Material: "19000002-00" },
    { Ordem: "19000090002", Material: "19000003-00" },
    { Ordem: "19000090002", Material: "19000002-00" },
  ], ["19000090001", "19000090002"]), { "19000090001": "19000001-00", "19000090002": null });
  const headers = cooisHeaders(["Ordem", "Quantidade da ordem", "Qtd.fornecida", "Quantidade boa confirmada", "Material", "Material da ordem"]);
  assert.ok(headers.some((h) => h.name === "Material da ordem"));
  assert.ok(!headers.some((h) => h.name === "Material"));
});
test("referência do PowerPoint vale exclusivamente para BC22S02 / 1268", () => {
  assert.equal(templateLabelSetting({ name: "BC22S02", revision: "BOM 1268" })?.partNumber, setting.partNumber);
  for (const bom of [{ name: "BC22S02", revision: "1363" }, { name: "BC12", revision: "1268" }, { name: "BC22X", revision: "1268" }]) assert.equal(templateLabelSetting(bom), null);
  assert.deepEqual(labelIdentity({ name: "BOM BC12S02", revision: "1447" }), { model: "BC12S02", lot: "1447" });
});
test("VIN inválido, ausente ou repetido bloqueia geração; chassi sem OP conserva VIN e lote", () => {
  assert.equal(validLabelVin("99L4T84T9V9001010"), true);
  assert.equal(validLabelVin("99L4T84T9V900101Q"), false);
  assert.throws(() => buildChassisLabels([row("VIN-CURTO")], setting), /VIN inválido/);
  assert.throws(() => buildChassisLabels([row(), row()], setting), /repetido/);
  assert.throws(() => buildChassisLabels([{ ...row(), op: null, review: "vin-conflict" }], setting), /vínculo/);
  assert.throws(() => buildChassisLabels([row()], { ...setting, partNumber: "" }), /part number/);
  assert.equal(buildChassisLabels([row(undefined, null)], setting)[0].op, "");
  assert.equal(buildChassisLabels([{ ...row(), orderModel: "BC22S02" }], { ...setting, model: "BC22LE" })[0].model, "BC22S02");
});
test("edição do P.N. prevalece sobre COOIS e cadastro apenas no VIN editado", () => {
  const first = row(), second = row("99L4T84T9V9001011", "19000090002");
  const parts = { "19000090001": "19000001-00", "19000090002": "19000002-00" };
  const options = { parts, overrides: { "99L4T84T9V9001010": "19009999-00" }, fallback: setting };
  assert.deepEqual(resolveChassisLabelPart(first, options), { partNumber: "19009999-00", source: "manual", conflict: false });
  assert.equal(resolveChassisLabelPart(second, options).partNumber, "19000002-00");
  assert.equal(resolveChassisLabelPart(first, { ...options, overrides: {} }).partNumber, "19000001-00");
  assert.equal(resolveChassisLabelPart(first, { ...options, overrides: { "99L4T84T9V9001010": "" } }).partNumber, "", "apagar não restaura o automático silenciosamente");
  assert.equal(resolveChassisLabelPart(first, { ...options, parts: { "19000090001": null } }).partNumber, "19009999-00", "correção explícita resolve a divergência para impressão");
});
test("PDF grava o P.N. corrigido, em vez do código anterior da COOIS", async () => {
  const chosen = row();
  const resolved = resolveChassisLabelPart(chosen, { parts: { "19000090001": "19000001-00" }, overrides: { "99L4T84T9V9001010": "19009999-00" } });
  const labels = buildChassisLabels([chosen], { ...setting, partNumber: resolved.partNumber });
  const pdf = await PDFDocument.load(await chassisLabelsPdf(labels));
  const contents = pdf.getPage(0).node.Contents();
  assert.ok(contents instanceof PDFArray);
  let streamText = "";
  for (let i = 0; i < contents.size(); i++) {
    const stream = contents.lookup(i);
    assert.ok(stream instanceof PDFRawStream);
    streamText += Buffer.from(decodePDFRawStream(stream).decode()).toString("latin1");
  }
  assert.ok(streamText.includes(Buffer.from("19009999-00").toString("hex").toUpperCase()), "o valor corrigido está no conteúdo impresso");
  assert.ok(!streamText.includes(Buffer.from("19000001-00").toString("hex").toUpperCase()), "o código automático anterior não aparece no PDF");
});
test("PDF tem o papel escolhido, quantidade correta de cópias e margens internas", async () => {
  const labels = buildChassisLabels([row(), row("99L4T84T9V9001011", "19000090002")], setting);
  const one = await PDFDocument.load(await chassisLabelsPdf(labels));
  assert.equal(one.getPageCount(), 2);
  assert.ok(Math.abs(one.getPage(0).getWidth() - 297 * 72 / 25.4) < .01);
  assert.ok(Math.abs(one.getPage(0).getHeight() - 210 * 72 / 25.4) < .01);
  const two = await PDFDocument.load(await chassisLabelsPdf(labels, { format: "a4-two", copies: 3 }));
  assert.equal(two.getPageCount(), 3);
  assert.ok(two.getPage(0).getHeight() > two.getPage(0).getWidth());
  const thermal = await PDFDocument.load(await chassisLabelsPdf([labels[0]], { format: "label-150x100" }));
  assert.ok(Math.abs(thermal.getPage(0).getWidth() - 150 * 72 / 25.4) < .01);
  await assert.rejects(chassisLabelsPdf(labels, { copies: 0 }), /cópias/);
  await assert.rejects(chassisLabelsPdf([]), /Selecione/);
});
