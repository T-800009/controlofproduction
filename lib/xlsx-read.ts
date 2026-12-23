/**
 * Leitura de planilhas (.xlsx/.xls/.csv) num Web Worker.
 *
 * O leitor SheetJS 0.18.5 tem duas falhas conhecidas que só aparecem ao abrir um
 * arquivo preparado de propósito: poluição de protótipo (GHSA-4r6h-8v6p-xvw6) e
 * uma expressão regular lenta (GHSA-5pgg-2g8v-p4x9). A versão corrigida não está
 * no npm. Aqui o arquivo é aberto num worker descartável: um arquivo malicioso não
 * alcança os objetos da página (sessão, telas) e, se travar, só o worker trava —
 * ele é encerrado no tempo limite e a tela continua respondendo.
 * Sem Worker (testes em Node/jsdom), a leitura é feita direto, com o mesmo resultado.
 */
import type { ParsingOptions, WorkBook } from "xlsx";
import { openWorkbook } from "./workbook-file.ts";

export const READ_TIMEOUT_MS = 60_000;

export async function readWorkbook(data: ArrayBuffer | Uint8Array, options: ParsingOptions = {}, timeoutMs = READ_TIMEOUT_MS): Promise<WorkBook> {
  const bytes = data instanceof Uint8Array ? data : new Uint8Array(data);
  if (typeof Worker === "undefined") {
    const x = await import("xlsx");
    return openWorkbook(x.read, bytes, options);
  }
  let worker: Worker;
  try {
    worker = new Worker(new URL("./xlsx-read-worker.ts", import.meta.url), { type: "module" });
  } catch {
    const x = await import("xlsx");
    return openWorkbook(x.read, bytes, options);
  }
  try {
    return await new Promise<WorkBook>((resolve, reject) => {
      const timer = setTimeout(() => reject(Error("A planilha demorou demais para abrir. Confira se é o arquivo certo e tente de novo.")), timeoutMs);
      worker.onmessage = (event: MessageEvent<{ book?: WorkBook; error?: string }>) => {
        clearTimeout(timer);
        if (event.data?.book) resolve(event.data.book);
        else reject(Error(event.data?.error || "Não foi possível ler a planilha."));
      };
      worker.onerror = (event) => {
        clearTimeout(timer);
        event.preventDefault?.();
        reject(Error("Não foi possível ler a planilha. Confira se o arquivo abre no Excel."));
      };
      // Uma cópia vai para o worker (transferida, sem duplicar na memória da página).
      const copy = bytes.slice();
      worker.postMessage({ data: copy.buffer, options }, [copy.buffer]);
    });
  } finally {
    worker.terminate();
  }
}
