/** ZIP sem compressão: PDFs já são compactados e seus bytes/assinaturas não podem ser regravados. */
export type ZipEntry = { name: string; bytes: Uint8Array };

const crcTable = new Uint32Array(256);
for (let n = 0; n < crcTable.length; n++) {
  let crc = n;
  for (let bit = 0; bit < 8; bit++) crc = crc & 1 ? 0xedb88320 ^ (crc >>> 1) : crc >>> 1;
  crcTable[n] = crc >>> 0;
}

function crc32(bytes: Uint8Array) {
  let crc = 0xffffffff;
  for (const byte of bytes) crc = crcTable[(crc ^ byte) & 255] ^ (crc >>> 8);
  return (crc ^ 0xffffffff) >>> 0;
}

function put16(bytes: Uint8Array, offset: number, value: number) {
  bytes[offset] = value & 255;
  bytes[offset + 1] = (value >>> 8) & 255;
}

function put32(bytes: Uint8Array, offset: number, value: number) {
  put16(bytes, offset, value);
  put16(bytes, offset + 2, value >>> 16);
}

/** Gera um único .zip legível pelo Windows/7-Zip, sem alterar os arquivos de origem. */
export function zipStored(entries: readonly ZipEntry[]): Uint8Array {
  if (!entries.length) throw Error("Nenhum arquivo para compactar.");
  if (entries.length > 65535) throw Error("Há arquivos demais para um único ZIP.");
  const encoder = new TextEncoder();
  const records = entries.map(({ name, bytes }) => {
    if (!name || !bytes.length) throw Error("O nome e o conteúdo dos arquivos são obrigatórios.");
    const filename = encoder.encode(name);
    if (filename.length > 65535 || bytes.length > 0xffffffff) throw Error("Arquivo maior que o limite do ZIP.");
    return { filename, bytes, crc: crc32(bytes), offset: 0 };
  });
  const localSize = records.reduce((total, item) => total + 30 + item.filename.length + item.bytes.length, 0);
  const centralSize = records.reduce((total, item) => total + 46 + item.filename.length, 0);
  if (localSize + centralSize + 22 > 0xffffffff) throw Error("O lote ultrapassa 4 GB. Divida o filtro em meses.");
  const out = new Uint8Array(localSize + centralSize + 22);
  const now = new Date();
  const year = Math.max(1980, Math.min(2107, now.getFullYear()));
  const dosDate = ((year - 1980) << 9) | ((now.getMonth() + 1) << 5) | now.getDate();
  const dosTime = (now.getHours() << 11) | (now.getMinutes() << 5) | Math.floor(now.getSeconds() / 2);
  let cursor = 0;
  for (const item of records) {
    item.offset = cursor;
    put32(out, cursor, 0x04034b50);
    put16(out, cursor + 4, 20);
    put16(out, cursor + 6, 0x0800); // UTF-8
    put16(out, cursor + 8, 0); // STORE: não reescreve os PDFs
    put16(out, cursor + 10, dosTime);
    put16(out, cursor + 12, dosDate);
    put32(out, cursor + 14, item.crc);
    put32(out, cursor + 18, item.bytes.length);
    put32(out, cursor + 22, item.bytes.length);
    put16(out, cursor + 26, item.filename.length);
    put16(out, cursor + 28, 0);
    out.set(item.filename, cursor + 30);
    out.set(item.bytes, cursor + 30 + item.filename.length);
    cursor += 30 + item.filename.length + item.bytes.length;
  }
  const centralOffset = cursor;
  for (const item of records) {
    put32(out, cursor, 0x02014b50);
    put16(out, cursor + 4, 20);
    put16(out, cursor + 6, 20);
    put16(out, cursor + 8, 0x0800);
    put16(out, cursor + 10, 0);
    put16(out, cursor + 12, dosTime);
    put16(out, cursor + 14, dosDate);
    put32(out, cursor + 16, item.crc);
    put32(out, cursor + 20, item.bytes.length);
    put32(out, cursor + 24, item.bytes.length);
    put16(out, cursor + 28, item.filename.length);
    put16(out, cursor + 30, 0);
    put16(out, cursor + 32, 0);
    put16(out, cursor + 34, 0);
    put16(out, cursor + 36, 0);
    put32(out, cursor + 38, 0);
    put32(out, cursor + 42, item.offset);
    out.set(item.filename, cursor + 46);
    cursor += 46 + item.filename.length;
  }
  put32(out, cursor, 0x06054b50);
  put16(out, cursor + 4, 0);
  put16(out, cursor + 6, 0);
  put16(out, cursor + 8, records.length);
  put16(out, cursor + 10, records.length);
  put32(out, cursor + 12, centralSize);
  put32(out, cursor + 16, centralOffset);
  put16(out, cursor + 20, 0);
  return out;
}
