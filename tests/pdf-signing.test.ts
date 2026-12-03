import { test } from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { readFileSync } from "node:fs";
import { PDFArray, PDFDict, PDFDocument, PDFName, PDFNumber, PDFRawStream } from "pdf-lib";
import { buildCcPdf, buildScrapPdf, compareWithGenerated, inspectPdfSigning, readScrapPdf } from "../lib/scrap-pdf.ts";
import { emptyForm, SLOTS } from "../lib/scrap-form.ts";
import { emptyCcForm, emptyCcItem } from "../lib/cc-form.ts";
const { signPdf, syntheticIdentity } = createRequire(import.meta.url)("./helpers/synthetic-signed-pdf.cjs");

function scrapData(classification = "B") {
  const data = emptyForm();
  // Estes cenários exercitam a regra de cinco quadros de outubro/2026.
  // A data atual de execução não deve trocar a regra para quatro quadros.
  data.formDate = "2026-10-22";
  data.items = [{ date: "2026-10-22", material: "TEST-001", quantity: 1, name: "Test material", defect: "Test defect", vin: "1001", op: "19000000001", cause: "F", unitPrice: 10, classification }];
  return data;
}

test("PDF para Adobe: Scrap e CC têm campos canônicos visíveis, sem assinatura fictícia, e aparência própria", async () => {
  const cc = emptyCcForm();
  cc.items = Array.from({ length: 41 }, () => ({ ...emptyCcItem(), material: "TEST-001", description: "Test material", quantity: -1, unitCost: 10 }));
  const documents = [await buildScrapPdf({ signatureFields: true, number: "SCRAP-2026-TEST", data: scrapData() }), await buildCcPdf({ signatureFields: true, number: "CC-2026-TEST", data: cc })];
  for (const [index, bytes] of documents.entries()) {
    const count = index === 0 ? 5 : 4;
    const doc = await PDFDocument.load(bytes, { updateMetadata: false });
    const acro = doc.getForm().acroForm;
    assert.equal((acro.dict.lookup(PDFName.of("SigFlags")) as PDFNumber).asNumber(), 3);
    assert.equal(acro.dict.has(PDFName.of("NeedAppearances")), false);
    const fields = doc.getForm().getFields();
    assert.equal(fields.length, count);
    for (const field of fields) {
      const dict = field.acroField.dict;
      assert.equal(dict.lookup(PDFName.of("FT")), PDFName.of("Sig"));
      assert.equal(dict.has(PDFName.of("V")), false);
      const ap = dict.lookup(PDFName.of("AP"), PDFDict).lookup(PDFName.of("N"));
      assert.ok(ap instanceof PDFRawStream);
      const box = ap.dict.lookup(PDFName.of("BBox"), PDFArray).asArray() as PDFNumber[];
      assert.ok(box[2].asNumber() > 0 && box[3].asNumber() > 0);
      assert.ok(ap.getContents().length > 0);
    }
    const before = Buffer.from(bytes);
    const report = await inspectPdfSigning(bytes);
    assert.equal(report.fields.filter((field) => field.available).length, count);
    assert.deepEqual(report.blocked, []);
    assert.deepEqual(report.warnings, []);
    assert.deepEqual(Buffer.from(bytes), before, "O diagnóstico preserva todos os bytes do arquivo");
    if (doc.getPageCount() > 1) assert.ok(report.fields.every((field) => field.page === doc.getPageCount()));
  }
  const classC = await inspectPdfSigning(await buildScrapPdf({ signatureFields: true, number: "SCRAP-C", data: scrapData("C") }));
  assert.deepEqual(classC.fields.map((field) => field.slot), ["production", "quality", "logistics", "pcp"]);
});

test("PDF para Adobe: cinco assinaturas incrementais preservam o conteúdo e a criptografia das anteriores", async () => {
  const original = await buildScrapPdf({ signatureFields: true, number: "SCRAP-2026-TEST", data: scrapData() });
  let signed = original;
  for (const [index, slot] of SLOTS.entries()) {
    const previous = signed;
    signed = await signPdf(signed, slot.field, "Test signer " + index, syntheticIdentity("Test signer " + index));
    assert.deepEqual(signed.subarray(0, previous.length), previous);
    const read = await readScrapPdf(signed);
    assert.equal(read.signatures.length, index + 1);
    assert.ok(read.signatures.every((signature) => signature.check === "valid"));
    assert.equal((await compareWithGenerated(original, signed)).sameContent, true);
    const report = await inspectPdfSigning(signed);
    assert.equal(report.fields.filter((field) => field.available).length, SLOTS.length - 1 - index);
    assert.deepEqual(report.blocked, []);
  }
});

test("Diagnóstico de assinatura respeita campos somente leitura e certificação que impede mudanças", async () => {
  const bytes = await buildScrapPdf({ signatureFields: true, number: "SCRAP-TEST", data: scrapData() });
  const doc = await PDFDocument.load(bytes);
  doc.getForm().getField("Assinatura_Financeiro").acroField.dict.set(PDFName.of("Ff"), PDFNumber.of(1));
  const readonly = await inspectPdfSigning(await doc.save({ updateFieldAppearances: false }));
  assert.equal(readonly.fields.find((field) => field.slot === "finance")?.available, false);
  assert.match(readonly.warnings.join(" "), /bloqueado/);
  const certification = doc.context.register(doc.context.obj({ Type: "Sig", Reference: [{ TransformMethod: "DocMDP", TransformParams: { P: 1 } }] }));
  doc.catalog.set(PDFName.of("Perms"), doc.context.obj({ DocMDP: certification }));
  const locked = await inspectPdfSigning(await doc.save({ updateFieldAppearances: false }));
  assert.equal(locked.fields.some((field) => field.available), false);
  assert.match(locked.blocked.join(" "), /sem permitir novas assinaturas/);
});

test("Diagnóstico de assinatura respeita trava de campos definida por uma assinatura", async () => {
  const doc = await PDFDocument.load(await buildScrapPdf({ signatureFields: true, number: "SCRAP-TEST", data: scrapData() }));
  const signature = doc.context.register(doc.context.obj({ Type: "Sig", Reference: [{ TransformMethod: "FieldMDP", TransformParams: { Action: "All" } }] }));
  doc.getForm().getField("Assinatura_Producao").acroField.dict.set(PDFName.of("V"), signature);
  const report = await inspectPdfSigning(await doc.save({ updateFieldAppearances: false }));
  assert.equal(report.fields.filter((field) => field.available).length, 0);
  assert.equal(report.warnings.filter((message) => /bloqueado/.test(message)).length, SLOTS.length - 1);
});

test("Diagnóstico de assinatura lê o PDF legado e mantém as assinaturas existentes intactas", async () => {
  const bytes = new Uint8Array(readFileSync(new URL("./fixtures/legado/legado-scrap-assinado.pdf", import.meta.url)));
  const before = Buffer.from(bytes);
  const report = await inspectPdfSigning(bytes);
  assert.ok(report.fields.some((field) => field.signed));
  assert.deepEqual(Buffer.from(bytes), before);
  const after = await readScrapPdf(bytes, { legacy: true, kind: "scrap" });
  assert.ok(after.signatures.every((signature) => signature.check === "valid"));
});
