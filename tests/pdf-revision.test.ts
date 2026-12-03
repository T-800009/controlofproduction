import { test } from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { PDFDict, PDFDocument, PDFName, PDFNumber, PDFRef, PDFString, type PDFObject } from "pdf-lib";
import { emptyForm, acceptOriginal } from "../lib/scrap-form.ts";
import { buildScrapPdf, compareWithGenerated, prepareManualSigningPdf, readScrapPdf, restoreLastSignedPreparation, reviewScrapPdfReturn } from "../lib/scrap-pdf.ts";
const { signPdf } = createRequire(import.meta.url)("./helpers/synthetic-signed-pdf.cjs");

async function signedSource() {
  const data = emptyForm();
  data.formDate = "2026-06-08";
  data.items = [{ date: data.formDate, material: "TEST-001", quantity: 1, name: "Test material", defect: "Test defect", vin: "1001", op: "19000000001", cause: "C", unitPrice: 10, classification: "B" }];
  let bytes = await buildScrapPdf({ number: "SCRAP-TEST", data, signatureFields: true });
  bytes = await signPdf(bytes, "Assinatura_Producao", "Production Test");
  bytes = await signPdf(bytes, "Assinatura_Qualidade", "Quality Test");
  return { bytes, data };
}

/** Reproduz somente uma preparação posterior com campos vazios, sem certificado
 * real e sem dados de produção. A revisão assinada permanece byte por byte. */
async function appendPreparation(source: Uint8Array, change: "none" | "page" | "info" | "locked" | "readonly" | "visible" = "none", inheritedInfo = false) {
  const doc = await PDFDocument.load(source, { updateMetadata: false });
  const acroRef = doc.catalog.get(PDFName.of("AcroForm"));
  assert.ok(acroRef instanceof PDFRef);
  const acro = doc.catalog.lookup(PDFName.of("AcroForm"), PDFDict);
  const fields = doc.getForm().acroForm.Fields()!;
  const page = doc.getPage(0);
  const annots = page.node.Annots()!;
  const field = doc.context.obj({ Type: "Annot", Subtype: "Widget", FT: "Sig", T: PDFString.of("Assinatura_Logistica"), Rect: [350, 50, 450, 100], P: page.ref, F: 4, Ff: change === "readonly" ? 1 : 0 });
  const ref = doc.context.register(field);
  fields.push(ref); annots.push(ref);
  const updates: [PDFRef, PDFObject][] = [[acroRef, acro], [page.ref, page.node], [ref, field]];
  if (change === "visible") {
    const appearance = doc.context.flateStream(new TextEncoder().encode("0 0 100 50 re f"), { Type: "XObject", Subtype: "Form", BBox: [0, 0, 100, 50] });
    const appearanceRef = doc.context.register(appearance);
    field.set(PDFName.of("AP"), doc.context.obj({ N: appearanceRef }));
    updates.push([appearanceRef, appearance]);
  }
  const annotsRef = page.node.get(PDFName.of("Annots"));
  if (annotsRef instanceof PDFRef) updates.push([annotsRef, annots]);
  if (change === "page") page.node.set(PDFName.of("Rotate"), PDFNumber.of(90));
  if (change === "info") {
    const infoRef = doc.context.trailerInfo.Info;
    assert.ok(infoRef instanceof PDFRef);
    const info = doc.context.lookup(infoRef, PDFDict);
    info.set(PDFName.of("Title"), PDFString.of("Changed title"));
    updates.push([infoRef, info]);
  }
  if (change === "locked") {
    const rootRef = doc.context.trailerInfo.Root;
    assert.ok(rootRef instanceof PDFRef);
    doc.catalog.set(PDFName.of("Perms"), doc.context.obj({ DocMDP: ref }));
    updates.push([rootRef, doc.catalog]);
  }
  const previous = [...Buffer.from(source).toString("latin1").matchAll(/startxref\s+(\d+)\s+%%EOF/g)].at(-1)![1];
  const parts = [Buffer.from(source), Buffer.from("\n")];
  const locations: [PDFRef, number][] = [];
  let offset = source.length + 1;
  for (const [objectRef, value] of updates.sort(([a], [b]) => a.objectNumber - b.objectNumber)) {
    const header = Buffer.from(`${objectRef.objectNumber} ${objectRef.generationNumber} obj\n`);
    const body = new Uint8Array(value.sizeInBytes()); value.copyBytesInto(body, 0);
    const end = Buffer.from("\nendobj\n");
    locations.push([objectRef, offset]);parts.push(header, Buffer.from(body), end);offset += header.length + body.length + end.length;
  }
  const xref = offset;
  if (inheritedInfo) {
    // Preparações antigas omitiram /Info e a entrada do próprio stream.
    const number = doc.context.largestObjectNumber + 1;
    const entries = Buffer.alloc(locations.length * 7);
    locations.forEach(([objectRef, at], index) => {
      entries[index * 7] = 1;
      entries.writeUInt32BE(at, index * 7 + 1);
      entries.writeUInt16BE(objectRef.generationNumber, index * 7 + 5);
    });
    const stream = doc.context.flateStream(entries, {
      Type: "XRef", Size: number + 1, Root: doc.context.trailerInfo.Root!, Prev: Number(previous),
      W: [1, 4, 2], Index: locations.flatMap(([entry]) => [entry.objectNumber, 1]),
    });
    const body = new Uint8Array(stream.sizeInBytes());
    stream.copyBytesInto(body, 0);
    parts.push(Buffer.from(`${number} 0 obj\n`), Buffer.from(body), Buffer.from(`\nendobj\nstartxref\n${xref}\n%%EOF\n`));
    return new Uint8Array(Buffer.concat(parts));
  }
  const rows = locations.map(([objectRef, at]) => `${objectRef.objectNumber} 1\n${String(at).padStart(10, "0")} ${String(objectRef.generationNumber).padStart(5, "0")} n \n`).join("");
  const trailer = doc.context.obj({ Size: doc.context.largestObjectNumber + 1, Root: doc.context.trailerInfo.Root!, Info: doc.context.trailerInfo.Info!, Prev: Number(previous) });
  parts.push(Buffer.from(`xref\n${rows}trailer\n${trailer.toString()}\nstartxref\n${xref}\n%%EOF\n`));
  return new Uint8Array(Buffer.concat(parts));
}

test("Revisão assinada: desfaz somente campos automáticos posteriores, sem regravar assinaturas", async () => {
  const { bytes, data } = await signedSource();
  const prepared = await appendPreparation(bytes);
  const restored = await restoreLastSignedPreparation(prepared, "scrap");
  assert.equal(restored.repaired, true);
  assert.deepEqual(restored.bytes, bytes);
  const before = await readScrapPdf(bytes), after = await readScrapPdf(restored.bytes);
  assert.deepEqual(after.signatures, before.signatures);
  assert.ok(after.signatures.every((signature) => signature.check === "valid"));
  assert.equal((await compareWithGenerated(prepared, restored.bytes)).sameContent, true);
  const download = await prepareManualSigningPdf(prepared, before.signatures, { number: "SCRAP-TEST", kind: "scrap", data });
  assert.equal(download.repaired, true);assert.deepEqual(download.bytes, bytes);
  assert.equal((await restoreLastSignedPreparation(restored.bytes, "scrap")).repaired, false);
  const returned = await signPdf(restored.bytes, "Assinatura_Financeiro", "Finance Test");
  const checked = await reviewScrapPdfReturn(prepared, returned, await readScrapPdf(returned), acceptOriginal(before.signatures), { number: "SCRAP-TEST", kind: "scrap", data });
  assert.equal(checked.comparison.sameContent, true);
  assert.equal(checked.signatures.length, 3);
  assert.ok(checked.signatures.every((signature) => signature.check === "valid"));
});

test("Revisão assinada: um xref stream com Info herdado não impede recuperar os bytes assinados", async () => {
  const { bytes, data } = await signedSource();
  const broken = await appendPreparation(bytes, "none", true);
  const reading = await readScrapPdf(broken);
  assert.equal(reading.formNumber, "SCRAP-TEST");
  const download = await prepareManualSigningPdf(broken, reading.signatures, { kind: "scrap", number: "SCRAP-TEST", data });
  assert.equal(download.repaired, true);
  assert.deepEqual(download.bytes, bytes);
  const updated = await appendPreparation(bytes, "info", true);
  assert.equal((await restoreLastSignedPreparation(updated, "scrap")).bytes, updated, "Mesmo herdando a referência, uma mudança no objeto Info impede voltar a revisão");
});

test("Scrap do Excel: cada assinatura manual ocupa a coluna real, mesmo fora de ordem", async () => {
  const doc = await PDFDocument.create();
  const page = doc.addPage([595, 842]);
  const columns = [37, 69, 154, 248, 377, 537];
  for (const x of columns) page.drawLine({ start: { x, y: 623 }, end: { x, y: 643 } });
  for (const y of [623, 643]) page.drawLine({ start: { x: 37, y }, end: { x: 537, y } });
  page.drawText("Signature", { x: 44, y: 632, size: 5 });
  ["Production Supervisor", "Responsible for Quality", "Logistics Supervisor", "Finance Department"].forEach((label, index) =>
    page.drawText(label, { x: columns[index + 1] + 10, y: 672, size: 5 }));
  for (const [name, rect] of [
    ["Signature1", [380, 628, 410, 641]], // Junto à borda esquerda do Financeiro.
    ["Signature2", [253, 627, 370, 653]], // A assinatura cobre a célula e passa da borda superior.
    ["Signature3", [390, 648, 500, 660]], // Acima da linha de assinaturas.
  ] as const) {
    const field = doc.context.register(doc.context.obj({
      Type: "Annot", Subtype: "Widget", FT: "Sig", T: PDFString.of(name), Rect: [...rect], P: page.ref, F: 4,
    }));
    page.node.addAnnot(field);
    doc.getForm().acroForm.addField(field);
  }
  let bytes = new Uint8Array(await doc.save({ useObjectStreams: false, updateFieldAppearances: false }));
  bytes = await signPdf(bytes, "Signature1", "Finance Test");
  bytes = await signPdf(bytes, "Signature2", "Logistics Test");
  const reading = await readScrapPdf(bytes, { legacy: true, kind: "scrap" });
  assert.deepEqual(reading.fields.map((field) => field.slot), ["finance", "logistics", null]);
  assert.deepEqual(reading.signatures.map((signature) => [signature.slot, signature.check]), [["finance", "valid"], ["logistics", "valid"]]);
});

for (const change of ["page", "info", "locked", "readonly", "visible"] as const) test(`Revisão assinada: preserva o arquivo quando há outra alteração (${change})`, async () => {
  const { bytes } = await signedSource();
  const prepared = await appendPreparation(bytes, change);
  const output = await restoreLastSignedPreparation(prepared, "scrap");
  assert.equal(output.repaired, false);assert.equal(output.bytes, prepared);
});

test("Revisão assinada: nunca retira assinatura nova ou assinatura que falha na verificação", async () => {
  const { bytes } = await signedSource();
  const prepared = await appendPreparation(bytes);
  const signed = await signPdf(prepared, "Assinatura_Financeiro", "Finance Test");
  assert.equal((await readScrapPdf(signed)).signatures.length, 3);
  const output = await restoreLastSignedPreparation(signed, "scrap");
  assert.equal(output.repaired, false);assert.equal(output.bytes, signed);
  const corrupted = prepared.slice();corrupted[10] ^= 1;
  assert.equal((await restoreLastSignedPreparation(corrupted, "scrap")).repaired, false);
});
