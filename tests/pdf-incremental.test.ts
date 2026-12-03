import { test } from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { PDFArray, PDFDict, PDFDocument, PDFName, PDFNumber, PDFObjectParser, PDFRawStream, PDFString, decodePDFRawStream } from "pdf-lib";
import { preparePdfForSigning } from "../lib/pdf-incremental.ts";
import { buildScrapPdf, compareWithGenerated, inspectPdfSigning, isSigningContinuation, prepareScrapPdfForSigning, preserveImportedPdfSignatures, readScrapPdf, reviewScrapPdfReturn } from "../lib/scrap-pdf.ts";
import { acceptOriginal, emptyForm } from "../lib/scrap-form.ts";
import { pdfRecoveryReason } from "../app/pdf-recovery-assistant.ts";
const { signPdf } = createRequire(import.meta.url)("./helpers/synthetic-signed-pdf.cjs");

async function generated() {
  const data = emptyForm();
  // O caminho de aprovação do PCP deve ser determinístico, inclusive meses depois.
  data.formDate = "2026-10-22";
  data.items = [{ date: "2026-10-22", material: "TEST-001", quantity: 1, name: "Test material", defect: "Test defect", vin: "1001", op: "19000000001", cause: "F", unitPrice: 10, classification: "B" }];
  return buildScrapPdf({ signatureFields: true, number: "SCRAP-TEST", data });
}
async function missingSelfEntry(source: Uint8Array) {
  const doc = await PDFDocument.load(source, { updateMetadata: false });
  const number = doc.context.largestObjectNumber + 1;
  const prev = [...Buffer.from(source).toString("latin1").matchAll(/startxref\s+(\d+)/g)].at(-1)![1];
  const dictionary = `<< /Type /XRef /Size ${number + 1} /Root ${doc.context.trailerInfo.Root} /Prev ${prev} /W [1 4 2] /Index [0 1] /Length 7 >>`;
  return new Uint8Array(Buffer.concat([Buffer.from(source), Buffer.from(`\n${number} 0 obj\n${dictionary}\nstream\n`, "latin1"), Buffer.from([0, 0, 0, 0, 0, 255, 255]), Buffer.from(`\nendstream\nendobj\nstartxref\n${source.length + 1}\n%%EOF\n`, "latin1")]));
}

test("PDF incremental: corrige a referência ausente preservando todos os bytes e as assinaturas", async () => {
  const signed = await signPdf(await generated(), "Assinatura_Producao", "Test Production");
  const broken = await missingSelfEntry(signed);
  const before = await readScrapPdf(broken);
  assert.equal(before.signatures[0].check, "valid");
  const repaired = await preparePdfForSigning(broken);
  assert.equal(repaired.repaired, true);
  assert.deepEqual(repaired.bytes.subarray(0, broken.length), broken);
  assert.deepEqual(await compareWithGenerated(broken, repaired.bytes), await compareWithGenerated(broken, broken));
  const after = await readScrapPdf(repaired.bytes);
  assert.deepEqual(after.signatures.map(({ coversWholeFile, ...signature }) => signature), before.signatures.map(({ coversWholeFile, ...signature }) => signature));
  const doc = await PDFDocument.load(repaired.bytes, { updateMetadata: false });
  const footer = /startxref\s+(\d+)\s+%%EOF\s*$/.exec(Buffer.from(repaired.bytes).toString("latin1"))!;
  const offset = Number(footer[1]);
  const newIndex = /^(\d+) 0 obj\s+/.exec(Buffer.from(repaired.bytes.subarray(offset, offset + 40)).toString("latin1"))!;
  const stream = PDFObjectParser.forBytes(repaired.bytes.subarray(offset + newIndex[0].length), doc.context).parseObject();
  assert.ok(stream instanceof PDFRawStream);
  assert.equal(stream.dict.lookup(PDFName.of("Prev"), PDFNumber).asNumber(), Number(/startxref\s+(\d+)\s+%%EOF\s*$/.exec(Buffer.from(signed).toString("latin1"))![1]));
  assert.deepEqual(stream.dict.lookup(PDFName.of("Index"), PDFArray).asArray().map(String), ["0", "1", newIndex[1], "1"]);
  const rows = Buffer.from(decodePDFRawStream(stream).decode());
  assert.deepEqual([...rows.subarray(0, 7)], [0, 0, 0, 0, 0, 255, 255]);
  assert.equal(rows[7], 1);
  assert.equal(rows.readUInt32BE(8), offset, "O índice novo contém sua própria entrada e aponta para a revisão assinada");
  const second = await preparePdfForSigning(repaired.bytes);
  assert.equal(second.repaired, false);
  assert.deepEqual(second.bytes, repaired.bytes);
  const final = await signPdf(repaired.bytes, "Assinatura_Financeiro", "Test Finance");
  assert.ok((await readScrapPdf(final)).signatures.every((signature) => signature.check === "valid"));
});

test("PDF incremental: arquivo sem o defeito não é regravado", async () => {
  const bytes = await generated();
  const output = await preparePdfForSigning(bytes);
  assert.equal(output.repaired, false);
  assert.equal(output.bytes, bytes);
  await assert.rejects(preparePdfForSigning(new TextEncoder().encode("invalid")), /índice final/);
});

test("Histórico importado: só preserva aprovações anteriores idênticas e exige assinatura nova válida", async () => {
  let source = await generated();
  for (const [field, signer] of [["Assinatura_Producao", "Test Production"], ["Assinatura_Qualidade", "Test Quality"], ["Assinatura_Logistica", "Test Logistics"]]) source = await signPdf(source, field, signer);
  // Simula um PDF legado que foi regravado antes de chegar ao portal.
  const rewritten = await PDFDocument.load(source, { updateMetadata: false });
  const imported = new Uint8Array(await rewritten.save({ useObjectStreams: false, updateFieldAppearances: false }));
  const originalRead = await readScrapPdf(imported);
  assert.ok(originalRead.signatures.every((signature) => signature.check === "invalid"));
  const accepted = acceptOriginal(originalRead.signatures);
  const returned = await signPdf(imported, "Assinatura_Financeiro", "Test Finance");
  const reading = await readScrapPdf(returned);
  const kept = await preserveImportedPdfSignatures(imported, returned, reading.signatures, accepted);
  assert.deepEqual(kept.map((signature) => signature.check), ["imported", "imported", "imported", "valid"]);
  assert.deepEqual(returned.subarray(0, imported.length), imported);
  assert.ok(kept.slice(0, 3).every((signature) => signature.detail.includes("validade criptográfica antiga não foi alterada")));
  // Alterar até um byte anterior impede reaproveitar a aprovação importada.
  const changed = returned.slice(); changed[10] ^= 1;
  const rejected = await preserveImportedPdfSignatures(imported, changed, reading.signatures, accepted);
  assert.ok(rejected.slice(0, 3).every((signature) => signature.check === "invalid"));
  const noHistory = await preserveImportedPdfSignatures(imported, returned, reading.signatures, []);
  assert.ok(noHistory.slice(0, 3).every((signature) => signature.check === "invalid"));
});

async function legacyForContinuation() {
  let source = await generated();
  for (const [field, signer] of [["Assinatura_Producao", "Test Production"], ["Assinatura_Qualidade", "Test Quality"], ["Assinatura_Logistica", "Test Logistics"]]) source = await signPdf(source, field, signer);
  const doc = await PDFDocument.load(source, { updateMetadata: false });
  source = new Uint8Array(await doc.save({ useObjectStreams: false, updateFieldAppearances: false }));
  return { source, previous: acceptOriginal((await readScrapPdf(source)).signatures), context: { number: "SCRAP-TEST", kind: "scrap" as const } };
}

test("Continuidade Adobe: original intacto anexado, só o quadro pendente interativo e histórico preservado no retorno", async () => {
  const { source, previous, context } = await legacyForContinuation();
  const prepared = await prepareScrapPdfForSigning(source, previous, context);
  assert.equal(prepared.continuation, false);
  assert.equal(await isSigningContinuation(prepared.bytes), true);
  const doc = await PDFDocument.load(prepared.bytes, { updateMetadata: false });
  const marker = doc.catalog.lookup(PDFName.of("WBYDApprovalRevision"), PDFDict);
  const file = marker.lookup(PDFName.of("Source"), PDFDict), ef = file.lookup(PDFName.of("EF"), PDFDict);
  const attached = ef.lookup(PDFName.of("F"));
  assert.ok(attached instanceof PDFRawStream);
  assert.deepEqual(decodePDFRawStream(attached).decode(), source, "Todos os bytes do original estão nos anexos");
  assert.equal(doc.getPageCount(), 1);
  assert.deepEqual(doc.getForm().getFields().map((field) => field.getName()), ["Assinatura_PCP", "Assinatura_Financeiro"]);
  assert.ok(doc.getForm().getFields().every((field) => !field.acroField.dict.has(PDFName.of("V"))), "Nenhum ByteRange antigo permanece ativo na cópia");
  assert.equal((await inspectPdfSigning(prepared.bytes)).fields.filter((field) => field.available).length, 2);
  const unsigned = await readScrapPdf(prepared.bytes);
  await assert.rejects(reviewScrapPdfReturn(source, prepared.bytes, unsigned, previous, context), /nova assinatura digital válida/);
  const signed = await signPdf(prepared.bytes, "Assinatura_Financeiro", "Test Finance");
  const checked = await reviewScrapPdfReturn(source, signed, await readScrapPdf(signed), previous, context);
  assert.equal(checked.comparison.sameContent, true);
  assert.deepEqual(checked.signatures.map((signature) => signature.check), ["imported", "imported", "imported", "valid"]);
  assert.ok(checked.signatures.slice(0, 3).every((signature, index) => signature.signer === previous[index].signer && signature.signedAt === previous[index].signedAt));
  assert.ok(checked.signatures[3].coversWholeFile);
  // Não vira um passe livre para documentos sem histórico aceito.
  await assert.rejects(reviewScrapPdfReturn(source, signed, await readScrapPdf(signed), [], context), /histórico|quadros|alterado/);
  const native = await generated();
  assert.equal((await prepareScrapPdfForSigning(native, [], context)).continuation, false);
});

test("Continuidade Adobe: rejeita conteúdo ou anexo alterados mesmo com assinatura nova criptograficamente válida", async () => {
  const { source, previous, context } = await legacyForContinuation();
  const prepared = await prepareScrapPdfForSigning(source, previous, context);
  for (const change of ["content", "attachment", "marker"]) {
    const doc = await PDFDocument.load(prepared.bytes, { updateMetadata: false });
    if (change === "content") doc.getPage(0).drawText("ALTERED ITEM", { x: 20, y: 300, size: 18 });
    else if (change === "attachment") {
      const marker = doc.catalog.lookup(PDFName.of("WBYDApprovalRevision"), PDFDict);
      const ef = marker.lookup(PDFName.of("Source"), PDFDict).lookup(PDFName.of("EF"), PDFDict);
      const changed = source.slice(); changed[10] ^= 1;
      ef.set(PDFName.of("F"), doc.context.register(doc.context.flateStream(changed, { Type: "EmbeddedFile", Params: { Size: changed.length } })));
    } else doc.catalog.lookup(PDFName.of("WBYDApprovalRevision"), PDFDict).set(PDFName.of("SourceSHA256"), PDFString.of("0".repeat(64)));
    const changed = new Uint8Array(await doc.save({ useObjectStreams: false, updateFieldAppearances: false }));
    const signed = await signPdf(changed, "Assinatura_Financeiro", "Test Finance");
    const reading = await readScrapPdf(signed);
    assert.equal(reading.signatures[0].check, "valid");
    await assert.rejects(reviewScrapPdfReturn(source, signed, reading, previous, context), /alterado|não corresponde/, change);
  }
});


test("Compatibilidade com Adobe: metadados da página não alteram o formulário assinado", async () => {
  const original = await generated();
  const edited = await PDFDocument.load(original, { updateMetadata: false });
  const page = edited.getPage(0);
  // O Adobe pode adicionar dados de revisão à página sem mudar os itens.
  page.node.set(PDFName.of("LastModified"), PDFString.of("D:20261103141900-03'00'"));
  page.node.set(PDFName.of("PieceInfo"), edited.context.obj({ Adobe: { LastModified: PDFString.of("D:20261103141900-03'00'") } }));
  const withMetadata = new Uint8Array(await edited.save({ useObjectStreams: false, updateFieldAppearances: false }));
  const signed = await signPdf(withMetadata, "Assinatura_Producao", "Test Production");
  assert.equal((await readScrapPdf(signed)).signatures[0].check, "valid");
  assert.equal((await compareWithGenerated(original, signed)).sameContent, true, "Metadados do Adobe não modificam itens/valores");

  const tampered = await PDFDocument.load(withMetadata, { updateMetadata: false });
  tampered.getPage(0).drawText("VALOR ALTERADO", { x: 30, y: 340, size: 12 });
  const changed = await signPdf(new Uint8Array(await tampered.save({ useObjectStreams: false, updateFieldAppearances: false })), "Assinatura_Producao", "Test Production");
  assert.equal((await readScrapPdf(changed)).signatures[0].check, "valid");
  assert.equal((await compareWithGenerated(original, changed)).sameContent, false, "Uma assinatura válida não autoriza mudar o conteúdo");
});

test("Continuidade de maio: metadados do Adobe são aceitos, mas a integridade do original continua obrigatória", async () => {
  const data = emptyForm();
  data.formDate = "2026-05-18";
  data.items = [{ date: "2026-05-18", material: "TEST-001", quantity: 1, name: "Test material", defect: "Test defect", vin: "1001", op: "19000000001", cause: "F", unitPrice: 10, classification: "B" }];
  let source = await buildScrapPdf({ signatureFields: true, number: "SCRAP-TEST-MAY", data });
  for (const [field, signer] of [["Assinatura_Producao", "Test Production"], ["Assinatura_Qualidade", "Test Quality"], ["Assinatura_Logistica", "Test Logistics"]]) {
    source = await signPdf(source, field, signer);
  }
  const rewritten = await PDFDocument.load(source, { updateMetadata: false });
  source = new Uint8Array(await rewritten.save({ useObjectStreams: false, updateFieldAppearances: false }));
  const previous = acceptOriginal((await readScrapPdf(source)).signatures);
  const context = { number: "SCRAP-TEST-MAY", kind: "scrap" as const, data };
  const prepared = await prepareScrapPdfForSigning(source, previous, context);
  assert.equal(prepared.continuation, true);

  const adobe = await PDFDocument.load(prepared.bytes, { updateMetadata: false });
  adobe.getPage(0).node.set(PDFName.of("LastModified"), PDFString.of("D:20261103141900-03'00'"));
  adobe.getPage(0).node.set(PDFName.of("PieceInfo"), adobe.context.obj({ Adobe: { LastModified: PDFString.of("D:20261103141900-03'00'") } }));
  const signed = await signPdf(new Uint8Array(await adobe.save({ useObjectStreams: false, updateFieldAppearances: false })), "Assinatura_Financeiro", "Test Finance");
  const inspected = await readScrapPdf(signed);
  const reviewed = await reviewScrapPdfReturn(source, signed, inspected, previous, context);
  assert.equal(reviewed.comparison.sameContent, true);
  assert.equal(reviewed.signatures.filter((signature) => signature.check === "imported").length, 3);
  assert.equal(reviewed.signatures.filter((signature) => signature.check === "valid").length, 1);
});

test("Assistente de recuperação: reconhece o erro de continuidade da tela", () => {
  assert.equal(pdfRecoveryReason("O conteúdo da cópia de continuidade foi alterado. Baixe a versão atual para assinar."), "content");
  assert.equal(pdfRecoveryReason("O PDF precisa manter os itens e valores do formulário."), "content");
  assert.equal(pdfRecoveryReason("Envie o PDF assinado do formulário SCRAP-2026-0030."), "wrong-form");
  assert.equal(pdfRecoveryReason("O formulário ainda não tem uma nova assinatura digital válida."), "signature");
  assert.equal(pdfRecoveryReason("Erro de conexão"), null);
});


test("Regeração de cópias de continuidade não altera itens ou valores por renomeação aleatória de fontes", async () => {
  const data = emptyForm();
  data.formDate = "2026-05-18";
  data.items = [{ date: "2026-05-18", material: "TEST-001", quantity: 1, name: "Test material", defect: "Test defect", vin: "1001", op: "19000000001", cause: "F", unitPrice: 10, classification: "B" }];
  const context = { number: "SCRAP-TEST-MAY-REGENERATED", kind: "scrap" as const, data };
  let source = await buildScrapPdf({ signatureFields: true, number: context.number, data });
  for (const [field, signer] of [["Assinatura_Producao", "Test Production"], ["Assinatura_Qualidade", "Test Quality"], ["Assinatura_Logistica", "Test Logistics"]]) {
    source = await signPdf(source, field, signer);
  }
  const rewritten = await PDFDocument.load(source, { updateMetadata: false });
  source = new Uint8Array(await rewritten.save({ useObjectStreams: false, updateFieldAppearances: false }));
  const previous = acceptOriginal((await readScrapPdf(source)).signatures);
  assert.ok(previous.every((signature) => signature.check === "imported"));

  const first = await prepareScrapPdfForSigning(source, previous, context);
  const second = await prepareScrapPdfForSigning(source, previous, context);
  assert.equal(first.continuation, true);
  assert.equal(second.continuation, true);
  assert.equal((await compareWithGenerated(first.bytes, second.bytes)).sameContent, true, "Mesmo conteúdo deve ser aceito independentemente dos IDs internos das fontes");

  // O Adobe pode repartir um /Contents em vários streams no meio do token:
  // PDF reparte os bytes, mas o desenho da página permanece exatamente igual.
  const divided = await PDFDocument.load(second.bytes, { updateMetadata: false });
  const array = divided.getPage(0).node.Contents();
  assert.ok(array instanceof PDFArray);
  const streams = array.asArray().map((value) => divided.context.lookup(value));
  assert.ok(streams.every((value) => value instanceof PDFRawStream));
  const joined = Buffer.concat(streams.map((value) => Buffer.from(decodePDFRawStream(value as PDFRawStream).decode())));
  const pieces = [];
  for (let index = 0; index < joined.length; index += 701) {
    pieces.push(divided.context.register(divided.context.flateStream(joined.subarray(index, index + 701))));
  }
  divided.getPage(0).node.set(PDFName.of("Contents"), divided.context.obj(pieces));
  const repartitioned = new Uint8Array(await divided.save({ useObjectStreams: false, updateFieldAppearances: false }));
  assert.equal((await compareWithGenerated(first.bytes, repartitioned)).sameContent, true, "Repartir streams não altera valores do formulário");


  const signed = await signPdf(second.bytes, "Assinatura_Financeiro", "Test Finance");
  const inspected = await readScrapPdf(signed, { legacy: true, kind: "scrap" });
  assert.ok(inspected.signatures.some((signature) => signature.check === "valid" && signature.slot === "finance"));
  const checked = await reviewScrapPdfReturn(source, signed, inspected, previous, context);
  assert.equal(checked.comparison.sameContent, true);
  assert.equal(checked.signatures.filter((signature) => signature.check === "imported").length, 3);
  assert.equal(checked.signatures.filter((signature) => signature.check === "valid").length, 1);

  const altered = await PDFDocument.load(second.bytes, { updateMetadata: false });
  altered.getPage(0).drawText("MATERIAL ALTERADO", { x: 50, y: 300 });
  const malicious = await signPdf(new Uint8Array(await altered.save({ useObjectStreams: false, updateFieldAppearances: false })), "Assinatura_Financeiro", "Test Finance");
  await assert.rejects(
    reviewScrapPdfReturn(source, malicious, await readScrapPdf(malicious, { legacy: true, kind: "scrap" }), previous, context),
    /alterado|não corresponde/,
    "Conteúdo adulterado não pode ser liberado mesmo com uma nova assinatura válida",
  );
});
