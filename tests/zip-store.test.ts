import { test } from "node:test";
import assert from "node:assert/strict";
import { zipStored } from "../lib/zip-store.ts";

test("ZIP inclui PDFs individuais e preserva os bytes, inclusive UTF-8", async () => {
  const a = new TextEncoder().encode("%PDF-1.7\nprimeiro\n");
  const b = new TextEncoder().encode("%PDF-1.4\nsegundo\n");
  const zip = zipStored([
    { name: "SCRAP-2026-0045-v3-para-assinar.pdf", bytes: a },
    { name: "SCRAP-2026-0050-v2-assinado-ação.pdf", bytes: b },
  ]);
  const decoder = new TextDecoder();
  assert.equal(new DataView(zip.buffer).getUint32(0, true), 0x04034b50);
  assert.equal(new DataView(zip.buffer).getUint32(zip.length - 22, true), 0x06054b50);
  const end = new DataView(zip.buffer, zip.length - 22);
  assert.equal(end.getUint16(10, true), 2);
  const central = end.getUint32(16, true);
  assert.equal(new DataView(zip.buffer).getUint32(central, true), 0x02014b50);
  for (const [name, original] of [["SCRAP-2026-0045-v3-para-assinar.pdf", a], ["SCRAP-2026-0050-v2-assinado-ação.pdf", b]] as const) {
    const encoded = new TextEncoder().encode(name);
    const start = zip.findIndex((_value, index) => index + encoded.length < zip.length && encoded.every((ch, j) => zip[index + j] === ch));
    assert.ok(start > 0, "Nome do arquivo está dentro do ZIP");
    assert.equal(decoder.decode(zip.subarray(start + encoded.length, start + encoded.length + original.length)), decoder.decode(original));
  }
});

test("ZIP recusa listas vazias e arquivos ausentes", () => {
  assert.throws(() => zipStored([]), /Nenhum arquivo/);
  assert.throws(() => zipStored([{ name: "vazio.pdf", bytes: new Uint8Array() }]), /obrigatórios/);
});
