/// <reference lib="webworker" />
// Abre a planilha longe da página (ver lib/xlsx-read.ts).
import { read, type ParsingOptions } from "xlsx";

self.onmessage = (event: MessageEvent<{ data: ArrayBuffer; options: ParsingOptions }>) => {
  try {
    const book = read(new Uint8Array(event.data.data), { ...event.data.options, type: "array" });
    (self as unknown as Worker).postMessage({ book });
  } catch (error) {
    (self as unknown as Worker).postMessage({ error: (error as Error)?.message || "Não foi possível ler a planilha." });
  }
};
