import { test } from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { PDFDict, PDFDocument, PDFName, PDFNumber, PDFString } from "pdf-lib";
import { emptyForm, acceptOriginal } from "../lib/scrap-form.ts";
import { emptyCcForm, emptyCcItem } from "../lib/cc-form.ts";
import { buildScrapPdf, buildCcPdf, compareWithGenerated, inspectPdfSigning, prepareManualSigningPdf, readScrapPdf, reviewScrapPdfReturn } from "../lib/scrap-pdf.ts";
const { signPdf, signManualPdf } = createRequire(import.meta.url)("./helpers/synthetic-signed-pdf.cjs");

function data(date = "2026-10-22") {
  const form = emptyForm();
  form.formDate = date;
  form.items = [{ date, material: "TEST-001", quantity: 1, name: "Test material", defect: "Test defect", vin: "1001", op: "19000000001", cause: "F", unitPrice: 10, classification: "B" }];
  return form;
}
const context = (date?: string) => ({ number: "SCRAP-2026-TEST", kind: "scrap" as const, data: data(date) });

async function assertNoAutomaticFields(bytes: Uint8Array) {
  const doc = await PDFDocument.load(bytes, { updateMetadata: false, throwOnInvalidObject: true });
  assert.equal(doc.catalog.has(PDFName.of("AcroForm")), false);
  assert.equal(doc.catalog.has(PDFName.of("OpenAction")), false);
  assert.equal(doc.catalog.has(PDFName.of("AA")), false);
  for (const page of doc.getPages()) {
    for (const ref of page.node.Annots()?.asArray() || []) {
      const annot = doc.context.lookup(ref);
      assert.notEqual(annot instanceof PDFDict && annot.lookup(PDFName.of("Subtype")), PDFName.of("Widget"));
    }
  }
  assert.deepEqual((await readScrapPdf(bytes)).fields, []);
}


test("Assinatura manual: Scrap e CC novos não têm AcroForm, Widgets ou ações automáticas", async () => {
  const cc = emptyCcForm();
  cc.items = Array.from({ length: 41 }, () => ({ ...emptyCcItem(), material: "TEST-001", description: "Test material", quantity: -1, unitCost: 10 }));
  const documents = [await buildScrapPdf(context()), await buildCcPdf({ number: "CC-2026-TEST", data: cc })];
  for (const bytes of documents) {
    await assertNoAutomaticFields(bytes);
    const report = await inspectPdfSigning(bytes);
    assert.deepEqual(report.blocked, []);
    assert.equal(report.fields.length, 0);
  }
});

test("Assinatura manual: Adobe cria Signature1 e o portal reconhece o quadro de PCP e de CC", async () => {
  const scrap = await buildScrapPdf(context());
  const cc = emptyCcForm();
  cc.items = Array.from({ length: 41 }, () => ({ ...emptyCcItem(), material: "TEST-001", description: "Test material", quantity: -1, unitCost: 10 }));
  const sources = [scrap, await buildCcPdf({ number: "CC-2026-TEST", data: cc })];
  for (const [index, source] of sources.entries()) {
    const slot = index === 0 ? "pcp" : "finance";
    const signed = await signManualPdf(source, slot, "Manual Test Signer");
    const read = await readScrapPdf(signed, { legacy: true, kind: index === 0 ? "scrap" : "cc" });
    assert.equal(read.signatures.length, 1);
    assert.equal(read.signatures[0].slot, slot);
    assert.equal(read.signatures[0].check, "valid");
    assert.equal((await compareWithGenerated(source, signed)).sameContent, true);
  }
});

test("Assinatura manual: remove campos vazios de PDFs antigos sem mudar páginas, itens ou valores", async () => {
  const ctx = context();
  const original = await buildScrapPdf({ ...ctx, signatureFields: true });
  const output = await prepareManualSigningPdf(original, [], ctx);
  assert.equal(output.repaired, true);
  await assertNoAutomaticFields(output.bytes);
  assert.equal((await compareWithGenerated(original, output.bytes)).sameContent, true);
  const again = await prepareManualSigningPdf(output.bytes, [], ctx);
  assert.equal(again.bytes, output.bytes, "A segunda entrega não regrava o arquivo");
});

test("Assinatura manual: PDF já assinado preserva todos os bytes e a validade da assinatura", async () => {
  const ctx = context("2026-05-18");
  const source = await signPdf(await buildScrapPdf({ ...ctx, signatureFields: true }), "Assinatura_Producao", "Production Test");
  const reading = await readScrapPdf(source);
  const output = await prepareManualSigningPdf(source, reading.signatures, ctx);
  assert.equal(output.bytes, source);
  assert.deepEqual((await readScrapPdf(output.bytes)).signatures, reading.signatures);
  const final = await prepareManualSigningPdf(source, reading.signatures, { ...context(), final: true });
  assert.equal(final.bytes, source, "Um PDF final nunca é reconstruído para acrescentar quadros");
});

for (const date of ["2026-05-18", "2026-10-22"]) test(`Assinatura manual: legado de ${date} recebe cópia sem campos e mantém histórico após nova assinatura real`, async () => {
  const ctx = context(date);
  let source = await buildScrapPdf({ ...ctx, signatureFields: true });
  for (const field of ["Assinatura_Producao", "Assinatura_Qualidade"]) source = await signPdf(source, field, field);
  const old = await PDFDocument.load(source, { updateMetadata: false });
  source = new Uint8Array(await old.save({ useObjectStreams: false, updateFieldAppearances: false }));
  const previous = acceptOriginal((await readScrapPdf(source)).signatures);
  assert.ok(previous.every((entry) => entry.check === "imported"));
  const output = await prepareManualSigningPdf(source, previous, ctx);
  await assertNoAutomaticFields(output.bytes);
  await assert.rejects(reviewScrapPdfReturn(source, output.bytes, await readScrapPdf(output.bytes), previous, ctx), /nova assinatura digital válida/);
  const signed = await signManualPdf(output.bytes, "logistics", "Manual Test Signer");
  const checked = await reviewScrapPdfReturn(source, signed, await readScrapPdf(signed), previous, ctx);
  assert.equal(checked.comparison.sameContent, true);
  assert.deepEqual(checked.signatures.map((entry) => entry.check), ["imported", "imported", "valid"]);
  assert.equal(checked.signatures.at(-1)?.slot, "logistics");
  const altered = await PDFDocument.load(output.bytes, { updateMetadata: false });
  altered.getPage(0).drawText("Changed value", { x: 50, y: 300 });
  const bad = await signManualPdf(new Uint8Array(await altered.save({ useObjectStreams: false, updateFieldAppearances: false })), "logistics", "Manual Test Signer");
  await assert.rejects(reviewScrapPdfReturn(source, bad, await readScrapPdf(bad), previous, ctx), /alterado/);
});

test("Assinatura manual: reparo do índice de PDF final acrescenta bytes sem alterar a assinatura", async () => {
  const ctx = context("2026-05-18");
  const source = await signPdf(await buildScrapPdf({ ...ctx, signatureFields: true }), "Assinatura_Producao", "Production Test");
  const doc = await PDFDocument.load(source, { updateMetadata: false });
  const number = doc.context.largestObjectNumber + 1;
  const prev = [...Buffer.from(source).toString("latin1").matchAll(/startxref\s+(\d+)/g)].at(-1)![1];
  const header = `\n${number} 0 obj\n<< /Type /XRef /Size ${number + 1} /Root ${doc.context.trailerInfo.Root} /Prev ${prev} /W [1 4 2] /Index [0 1] /Length 7 >>\nstream\n`;
  const broken = new Uint8Array(Buffer.concat([Buffer.from(source), Buffer.from(header, "latin1"), Buffer.from([0, 0, 0, 0, 0, 255, 255]), Buffer.from(`\nendstream\nendobj\nstartxref\n${source.length + 1}\n%%EOF\n`, "latin1")]));
  const output = await prepareManualSigningPdf(broken, [], { ...ctx, final: true });
  assert.equal(output.repaired, true);
  assert.deepEqual(output.bytes.subarray(0, broken.length), broken);
  assert.equal((await readScrapPdf(output.bytes)).signatures[0].check, "valid");
});

test("Assinatura manual: CC legado com só Financeiro pendente reconhece Signature1 pela posição", async () => {
  const cc = emptyCcForm();
  cc.items = [{ ...emptyCcItem(), material: "TEST-001", description: "Test material", quantity: -1, unitCost: 10 }];
  const ctx = { number: "CC-2026-TEST", kind: "cc" as const, data: cc };
  let source = await buildCcPdf({ ...ctx, signatureFields: true });
  for (const field of ["Assinatura_Solicitante", "Assinatura_Gestor", "Assinatura_SCM"]) source = await signPdf(source, field, field);
  const old = await PDFDocument.load(source, { updateMetadata: false });
  source = new Uint8Array(await old.save({ useObjectStreams: false, updateFieldAppearances: false }));
  const previous = acceptOriginal((await readScrapPdf(source, { kind: "cc" })).signatures);
  const output = await prepareManualSigningPdf(source, previous, ctx);
  await assertNoAutomaticFields(output.bytes);
  const signed = await signManualPdf(output.bytes, "finance", "Manual Finance");
  const reading = await readScrapPdf(signed, { legacy: true, kind: "cc" });
  assert.equal(reading.signatures[0].slot, "finance");
  const checked = await reviewScrapPdfReturn(source, signed, reading, previous, ctx);
  assert.equal(checked.comparison.sameContent, true);
  assert.deepEqual(checked.signatures.map((entry) => entry.check), ["imported", "imported", "imported", "valid"]);
});

test("Assinatura manual: não remove campos protegidos nem ignora travas do documento", async () => {
  const ctx = context();
  const doc = await PDFDocument.load(await buildScrapPdf({ ...ctx, signatureFields: true }));
  doc.getForm().getField("Assinatura_Financeiro").acroField.dict.set(PDFName.of("Ff"), PDFNumber.of(1));
  const source = new Uint8Array(await doc.save({ useObjectStreams: false, updateFieldAppearances: false }));
  const output = await prepareManualSigningPdf(source, [], ctx);
  assert.equal(output.bytes, source);
  assert.match((await inspectPdfSigning(output.bytes)).warnings.join(" "), /bloqueado/);
});
