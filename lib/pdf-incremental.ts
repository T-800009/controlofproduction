import { PDFArray, PDFDict, PDFDocument, PDFName, PDFNumber, PDFObjectParser, PDFRawStream, PDFRef, decodePDFRawStream, type PDFObject } from "pdf-lib";

const ascii = new TextDecoder("latin1");
const encoder = new TextEncoder();
const endOffset = (source: Uint8Array) => {
  const tail = ascii.decode(source.subarray(Math.max(0, source.length - 2048)));
  return Number(/startxref\s+(\d+)\s+%%EOF\s*$/.exec(tail)?.[1]);
};
const objectHeader = (source: Uint8Array, offset: number) => /^(\d+)\s+(\d+)\s+obj\b\s*/.exec(ascii.decode(source.subarray(offset, offset + 96)));
const isOffset = (offset: number, end: number) => Number.isSafeInteger(offset) && offset >= 0 && offset < end;

function trailerAt(source: Uint8Array, doc: PDFDocument, offset: number): PDFDict | null {
  const header = objectHeader(source, offset);
  if (header) {
    const object = PDFObjectParser.forBytes(source.subarray(offset + header[0].length), doc.context).parseObject();
    return object instanceof PDFRawStream && object.dict.get(PDFName.of("Type")) === PDFName.of("XRef") ? object.dict : null;
  }
  const table = ascii.decode(source.subarray(offset));
  if (!/^xref\s/.test(table)) return null;
  const trailer = /\btrailer\s*/.exec(table);
  if (!trailer || table.indexOf("startxref") < trailer.index) return null;
  const object = PDFObjectParser.forBytes(source.subarray(offset + trailer.index + trailer[0].length), doc.context).parseObject();
  return object instanceof PDFDict ? object : null;
}

function inheritedTrailerEntry(source: Uint8Array, doc: PDFDocument, key: string, offset: number) {
  const name = PDFName.of(key);
  for (let count = 0, end = source.length; count < 64 && isOffset(offset, end); count++) {
    let trailer: PDFDict | null;
    try { trailer = trailerAt(source, doc, offset); } catch { return undefined; }
    const value = trailer?.get(name);
    if (value) return value;
    const previous = trailer?.get(PDFName.of("Prev"));
    if (!(previous instanceof PDFNumber)) break;
    end = offset;
    offset = previous.asNumber();
  }
}

export function pdfInfoRef(source: Uint8Array, doc: PDFDocument) {
  // pdf-lib perde o /Info quando o último xref stream o deixa na revisão anterior.
  return doc.context.trailerInfo.Info ?? inheritedTrailerEntry(source, doc, "Info", endOffset(source));
}

const numbers = (value: unknown) => value instanceof PDFArray
  ? value.asArray().map((part) => part instanceof PDFNumber ? part.asNumber() : NaN) : [];
const nonnegativeIntegers = (values: number[]) => values.every((value) => Number.isSafeInteger(value) && value >= 0);

function coversIndex(doc: PDFDocument, offset: number) {
  const byteRange = PDFName.of("ByteRange");
  const covered = (object: PDFObject): boolean => {
    if (object instanceof PDFArray) return object.asArray().some(covered);
    if (!(object instanceof PDFDict)) return false;
    const range = numbers(object.lookup(byteRange));
    return (range.length >= 4 && range.length % 2 === 0 && nonnegativeIntegers(range) &&
      range.some((start, i) => i % 2 === 0 && start + range[i + 1] > offset)) || object.values().some(covered);
  };
  return doc.context.enumerateIndirectObjects().some(([, object]) => covered(object));
}

/** Substitui o índice final incompleto de uma revisão não assinada, preservando a sequência de revisões assinadas. */
export async function preparePdfForSigning(source: Uint8Array): Promise<{ bytes: Uint8Array; repaired: boolean }> {
  const unchanged = { bytes: source, repaired: false };
  const invalid = () => Error("O índice do PDF está incompleto. O arquivo original foi preservado.");
  if (source.length > 30_000_000) throw Error("O PDF passa de 30 MB.");
  const offset = endOffset(source);
  if (!isOffset(offset, source.length)) throw Error("O PDF não tem um índice final reconhecível. O arquivo original foi preservado.");
  const header = objectHeader(source, offset);
  if (!header) return unchanged;
  const doc = await PDFDocument.load(source, { updateMetadata: false });
  const object = PDFObjectParser.forBytes(source.subarray(offset + header[0].length), doc.context).parseObject();
  if (!(object instanceof PDFRawStream) || object.dict.get(PDFName.of("Type")) !== PDFName.of("XRef")) return unchanged;
  const number = Number(header[1]);
  const size = object.dict.get(PDFName.of("Size"));
  const index = object.dict.get(PDFName.of("Index"));
  if (!(size instanceof PDFNumber) || !Number.isSafeInteger(size.asNumber()) || !isOffset(number, size.asNumber())) throw invalid();
  if (!index) return unchanged; // /Index padrão já cobre todos os objetos.
  const ranges = numbers(index);
  if (!ranges.length || ranges.length % 2 || !nonnegativeIntegers(ranges)) throw invalid();
  let rows = 0, lastEnd = 0;
  for (let i = 0; i < ranges.length; i += 2) {
    const [start, count] = [ranges[i], ranges[i + 1]];
    if (start < lastEnd || start + count > size.asNumber()) throw invalid();
    if (number >= start && number < start + count) return unchanged;
    lastEnd = start + count;
    rows += count;
  }
  if (coversIndex(doc, offset)) return unchanged;
  const previous = object.dict.get(PDFName.of("Prev"));
  if (previous !== undefined && (!(previous instanceof PDFNumber) || !isOffset(previous.asNumber(), offset))) throw invalid();
  if (doc.isEncrypted || inheritedTrailerEntry(source, doc, "Encrypt", offset)) throw Error("O PDF está protegido. A preparação não altera permissões do documento.");
  const root = inheritedTrailerEntry(source, doc, "Root", offset);
  if (!(root instanceof PDFRef)) throw invalid();

  const widths = numbers(object.dict.get(PDFName.of("W")));
  if (widths.length !== 3 || !nonnegativeIntegers(widths) || widths.some((width) => width > 8)) throw invalid();
  const [typeWidth, positionWidth, generationWidth] = widths;
  const entryWidth = typeWidth + positionWidth + generationWidth;
  const decoded = decodePDFRawStream(object).decode();
  if (!entryWidth || decoded.length !== rows * entryWidth) throw invalid();
  const outputPositionWidth = Math.max(positionWidth, 4);
  const extra = outputPositionWidth - positionWidth;
  const outputWidth = entryWidth + extra;
  const entries = new Uint8Array((rows + 1) * outputWidth);
  for (let row = 0; row < rows; row++) {
    const start = row * entryWidth, at = row * outputWidth;
    entries.set(decoded.subarray(start, start + typeWidth), at);
    entries.set(decoded.subarray(start + typeWidth, start + entryWidth), at + typeWidth + extra);
  }
  const start = source.length + 1;
  if (typeWidth) entries[rows * outputWidth + typeWidth - 1] = 1;
  new DataView(entries.buffer).setUint32(rows * outputWidth + typeWidth + outputPositionWidth - 4, start);

  // Indexar o stream defeituoso em uma tabela posterior cria duas entradas
  // conflitantes. O stream novo assume as entradas dele e o mesmo /Prev.
  const ref = PDFRef.of(Math.max(doc.context.largestObjectNumber + 1, size.asNumber()));
  const stream = doc.context.flateStream(entries, {
    Type: "XRef", Size: ref.objectNumber + 1, Root: root, W: [typeWidth, outputPositionWidth, generationWidth], Index: [...ranges, ref.objectNumber, 1],
  });
  const replaced = new Set(["/Type", "/Size", "/Root", "/W", "/Index", "/Filter", "/DecodeParms", "/Length"]);
  for (const [key, value] of object.dict.entries()) {
    if (!replaced.has(key.asString())) stream.dict.set(key, value);
  }
  for (const key of ["Info", "ID"]) {
    const value = inheritedTrailerEntry(source, doc, key, offset);
    if (value) stream.dict.set(PDFName.of(key), value);
  }
  const prefix = encoder.encode(`\n${ref.objectNumber} 0 obj\n`);
  const end = encoder.encode(`\nendobj\nstartxref\n${start}\n%%EOF\n`);
  const bytes = new Uint8Array(source.length + prefix.length + stream.sizeInBytes() + end.length);
  bytes.set(source);
  bytes.set(prefix, source.length);
  stream.copyBytesInto(bytes, source.length + prefix.length);
  bytes.set(end, bytes.length - end.length);
  return { bytes, repaired: true };
}
