import { test } from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { readFileSync } from "node:fs";
import { PDFDict, PDFDocument, PDFName, PDFRawStream, decodePDFRawStream } from "pdf-lib";
import { SLOTS, acceptOriginal, emptyForm, sanitizeFormData, signatureProgress, slotFromFieldName, type ScrapSignature } from "../lib/scrap-form.ts";
import { buildScrapPdf, inspectPdfSigning, prepareScrapPdfForSigning, readScrapPdf, reviewScrapPdfReturn } from "../lib/scrap-pdf.ts";
const { signPdf } = createRequire(import.meta.url)("./helpers/synthetic-signed-pdf.cjs");
const fixture = (name: string) => new Uint8Array(readFileSync(new URL("./fixtures/scrap/" + name, import.meta.url)));
function data(formDate = "2026-10-23") {
  const value = emptyForm();
  value.formDate = formDate;
  value.items = [{ date: formDate, material: "TEST-001", quantity: 1, name: "Material de teste", defect: "Defeito de teste", cause: "F", vin: "1001", op: "19000000001", unitPrice: 10, classification: "B" }];
  return sanitizeFormData(value);
}
const context = (formDate?: string) => ({ number: "SCRAP-2026-0001", kind: "scrap" as const, data: data(formDate) });
const signatures = () => SLOTS.filter((slot) => slot.id !== "pcp").map((slot): ScrapSignature => ({ field: slot.field, slot: slot.id, signer: slot.defaultName, signedAt: null, check: "valid", coversWholeFile: false, detail: "" }));

test("PCP: Luis em quarto e Rosy por último desde 1º de outubro de 2026", () => {
  const form = data("2026-10-01"), four = signatures();
  const expected = [["production", "1ª"], ["quality", "2ª"], ["logistics", "3ª"], ["pcp", "4ª"], ["finance", "5ª"]];
  assert.equal(form.approvers.pcp, "Luis Gomes");
  assert.equal(slotFromFieldName("Assinatura_PCP"), "pcp");
  assert.deepEqual(signatureProgress(form, four).missing.map((entry) => entry.slot.id), ["pcp"]);
  form.items[0].classification = "C";
  assert.deepEqual(signatureProgress(form, four.filter((signature) => signature.slot !== "finance")).missing.map((entry) => entry.slot.id), ["pcp"]);
  for (const date of ["2026-10-01", "2026-10-31", "2026-11-01", "2027-01-01"]) {
    const saved = data(date);
    delete saved.approvers.pcp;
    const loaded = sanitizeFormData(saved);
    assert.equal(loaded.approvers.pcp, "Luis Gomes");
    const progress = signatureProgress(loaded, four);
    assert.deepEqual(progress.slots.map(({ slot }) => [slot.id, slot.order]), expected);
    assert.deepEqual(progress.missing.map(({ slot }) => slot.id), ["pcp"]);
  }
  for (const date of ["2025-10-01", "2026-09-30"]) {
    const previous = data(date);
    previous.approvers.pcp = "Luis Gomes";
    const loaded = sanitizeFormData(previous);
    assert.equal(loaded.approvers.pcp, undefined);
    const progress = signatureProgress(loaded, four);
    assert.deepEqual(progress.slots.map(({ slot }) => [slot.id, slot.order]), [["production", "1ª"], ["quality", "2ª"], ["logistics", "3ª"], ["finance", "4ª"]]);
    assert.equal(progress.complete, true);
  }
  const loose = { ...four[0], field: "Signature9", slot: null, signer: "Outro responsável" };
  assert.equal(signatureProgress(form, [...four, loose]).complete, false);
  assert.equal(signatureProgress(form, [...four, { ...loose, signer: "Luis Gomes" }]).complete, true);
  assert.deepEqual(signatureProgress(form, [], "cc").slots.map(({ slot }) => slot.id), ["requester", "manager", "scm", "finance"]);
});

test("PCP: PDFs desde outubro têm cinco campos na mesma página, PCP antes do Financeiro", async () => {
  for (const date of ["2026-10-01", "2026-11-09", "2027-01-03"]) {
    const form = context(date);
    const bytes = await buildScrapPdf({ ...form, signatureFields: true });
    const reading = await readScrapPdf(bytes);
    assert.equal(reading.pages, 1);
    assert.deepEqual(reading.fields.map((field) => field.slot), ["production", "quality", "logistics", "pcp", "finance"]);
    assert.ok((await inspectPdfSigning(bytes)).fields.every((field) => field.page === 1));
    const prepared = await prepareScrapPdfForSigning(bytes, [], form);
    assert.deepEqual(prepared.bytes, bytes);
  }
  const before = await readScrapPdf(await buildScrapPdf({ ...context("2026-09-30"), signatureFields: true }));
  assert.deepEqual(before.fields.map((field) => field.slot), ["production", "quality", "logistics", "finance"]);
});

test("PCP: PDF assinado antes de outubro preserva seus bytes e suas quatro aprovações", async () => {
  const form = context("2026-09-30");
  const source = fixture("assinado-completo.pdf"), previous = (await readScrapPdf(source)).signatures;
  const prepared = await prepareScrapPdfForSigning(source, previous, form);
  assert.deepEqual(prepared.bytes, source);
  assert.equal(signatureProgress(form.data, previous).complete, true);
});

test("PCP: scrap de outubro recebe o quadro integrado, com original e aprovações preservados", async () => {
  const form = context("2026-10-01");
  const source = fixture("assinado-completo.pdf"), previous = (await readScrapPdf(source)).signatures;
  const prepared = await prepareScrapPdfForSigning(source, previous, form);
  const reading = await readScrapPdf(prepared.bytes);
  assert.equal(reading.pages, 1, "Não cria página complementar de PCP");
  assert.deepEqual(reading.fields.map((field) => field.slot), ["pcp"]);
  assert.deepEqual(reading.signatures, [], "As aprovações anteriores não são apresentadas como assinaturas novas deste PDF");
  const doc = await PDFDocument.load(prepared.bytes, { updateMetadata: false });
  const marker = doc.catalog.lookup(PDFName.of("WBYDApprovalRevision"), PDFDict);
  const embedded = marker.lookup(PDFName.of("Source"), PDFDict).lookup(PDFName.of("EF"), PDFDict).lookup(PDFName.of("F"));
  assert.ok(embedded instanceof PDFRawStream);
  assert.deepEqual(decodePDFRawStream(embedded).decode(), source);
  const again = await prepareScrapPdfForSigning(prepared.bytes, previous, form);
  assert.deepEqual(again.bytes, prepared.bytes);
  const returned = await signPdf(prepared.bytes, "Assinatura_PCP", "Luis Gomes");
  const checked = await reviewScrapPdfReturn(source, returned, await readScrapPdf(returned), previous, form);
  assert.equal(checked.comparison.sameContent, true);
  assert.deepEqual(checked.signatures.map((signature) => signature.check), ["imported", "imported", "imported", "imported", "valid"]);
  assert.equal(signatureProgress(form.data, checked.signatures).complete, true);
  const changed = await PDFDocument.load(prepared.bytes, { updateMetadata: false });
  changed.getPage(0).drawText("ITEM ALTERADO", { x: 40, y: 400, size: 12 });
  const altered = await signPdf(new Uint8Array(await changed.save({ useObjectStreams: false, updateFieldAppearances: false })), "Assinatura_PCP", "Luis Gomes");
  await assert.rejects(reviewScrapPdfReturn(source, altered, await readScrapPdf(altered), previous, form), /alterad/);
});

test("PCP: importado regravado de outubro continua em uma página e não perde aprovações", async () => {
  const old = await PDFDocument.load(fixture("assinado-completo.pdf"), { updateMetadata: false });
  const source = new Uint8Array(await old.save({ useObjectStreams: false, updateFieldAppearances: false }));
  const previous = acceptOriginal((await readScrapPdf(source)).signatures);
  const prepared = await prepareScrapPdfForSigning(source, previous, context());
  assert.equal((await readScrapPdf(prepared.bytes)).pages, 1);
  const returned = await signPdf(prepared.bytes, "Assinatura_PCP", "Luis Gomes");
  const checked = await reviewScrapPdfReturn(source, returned, await readScrapPdf(returned), previous, context());
  assert.equal(checked.comparison.sameContent, true);
  assert.equal(signatureProgress(data(), checked.signatures).complete, true);
});

test("PCP: o PDF preparado em Brasília é aceito pelo servidor em UTC", async (t) => {
  const timeZone = process.env.TZ;
  t.after(() => {
    if (timeZone === undefined) delete process.env.TZ;
    else process.env.TZ = timeZone;
  });
  const form = context("2026-10-08");
  const source = await signPdf(fixture("gerado.pdf"), "Assinatura_Producao", "Produção Teste");
  const previous = (await readScrapPdf(source)).signatures;
  process.env.TZ = "America/Sao_Paulo";
  const prepared = await prepareScrapPdfForSigning(source, previous, form);
  const returned = await signPdf(prepared.bytes, "Assinatura_PCP", "Luis Gomes");

  process.env.TZ = "UTC";
  const checked = await reviewScrapPdfReturn(source, returned, await readScrapPdf(returned), previous, form);
  assert.equal(checked.comparison.sameContent, true);
  assert.deepEqual(checked.signatures.map(({ slot, check }) => [slot, check]), [["production", "imported"], ["pcp", "valid"]]);
});

test("PCP: certificação impede reemitir o quadro, preservando o original", async () => {
  const doc = await PDFDocument.load(fixture("gerado.pdf"), { updateMetadata: false });
  const cert = doc.context.register(doc.context.obj({ Type: "Sig", Reference: [{ TransformMethod: "DocMDP", TransformParams: { P: 2 } }] }));
  doc.catalog.set(PDFName.of("Perms"), doc.context.obj({ DocMDP: cert }));
  const source = new Uint8Array(await doc.save({ useObjectStreams: false, updateFieldAppearances: false }));
  const before = source.slice();
  await assert.rejects(prepareScrapPdfForSigning(source, [], context()), /certificação|trava/);
  assert.deepEqual(source, before);
});
