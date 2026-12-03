import type { PortalDatabase } from "./database";
import { sameOrigin, type PortalRole } from "./auth";
import { missingTable, schemaGate } from "./schema-gate";
import { validChassisPartNumber } from "../lib/chassis-labels";

const TABLE = "chassis_label_settings";
const schema = schemaGate((db) => db.prepare(`CREATE TABLE IF NOT EXISTS ${TABLE}(dataset TEXT PRIMARY KEY NOT NULL,part_number TEXT NOT NULL,model TEXT NOT NULL,lot TEXT NOT NULL,updated_at TEXT NOT NULL)`).run());
const json = (data: unknown, status = 200) => Response.json(data, { status, headers: { "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff" } });
type Stored = { part_number: string; model: string; lot: string; updated_at: string };
const MAX_BYTES = 2048;

/** Configuração compartilhada por BOM. Consultas não alteram o PN. */
export async function chassisLabelsRoute(req: Request, db: PortalDatabase, role: PortalRole) {
  if (!db) return json({ error: "Banco de dados não configurado." }, 503);
  const id = new URL(req.url).searchParams.get("id") || "";
  if (!/^consumo:[^\u0000-\u001f]{1,190}$/.test(id)) return json({ error: "BOM inválida." }, 400);
  const canEdit = role === "admin";
  if (req.method === "GET") {
    await schema.read(db);
    const stored = await db.prepare(`SELECT part_number,model,lot,updated_at FROM ${TABLE} WHERE dataset=?`).bind(id).first<Stored>().catch((error) => { if (missingTable(error, TABLE)) return null; throw error; });
    return json({ canEdit, setting: stored ? { partNumber: stored.part_number, model: stored.model, lot: stored.lot, updatedAt: stored.updated_at } : null });
  }
  if (req.method !== "POST") return json({ error: "Método não permitido." }, 405);
  if (!canEdit) return json({ error: "Somente o administrador cadastra o part number do chassi." }, 403);
  if (!sameOrigin(req)) return json({ error: "Origem inválida." }, 403);
  if (!req.headers.get("content-type")?.startsWith("application/json")) return json({ error: "Formato inválido." }, 415);
  // Limite real do stream, inclusive para requisições sem Content-Length.
  const reader = req.body?.getReader();
  if (!reader) return json({ error: "Dados inválidos." }, 400);
  let size = 0, raw = ""; const decoder = new TextDecoder();
  while (true) {
    const { value, done } = await reader.read(); if (done) break;
    size += value.byteLength;
    if (size > MAX_BYTES) { await reader.cancel(); return json({ error: "Dados inválidos." }, 413); }
    raw += decoder.decode(value, { stream: true });
  }
  raw += decoder.decode();
  let body: { partNumber?: unknown; model?: unknown; lot?: unknown; expectedUpdatedAt?: unknown };
  try { body = JSON.parse(raw); } catch { return json({ error: "Formato inválido." }, 400); }
  if (!body || typeof body.partNumber !== "string" || !validChassisPartNumber(body.partNumber.trim()) || typeof body.model !== "string" || !/^[A-Za-z0-9][A-Za-z0-9 ._/-]{0,39}$/.test(body.model.trim()) || typeof body.lot !== "string" || !/^\d{1,6}$/.test(body.lot) || typeof body.expectedUpdatedAt !== "string") return json({ error: "Informe modelo, lote e part number do chassi (ex.: 19006834-00)." }, 400);
  await schema.write(db);
  const previousTime = Date.parse(body.expectedUpdatedAt);
  const nextTime = Math.max(Date.now(), Number.isFinite(previousTime) ? previousTime + 1 : 0);
  const setting = { partNumber: body.partNumber.trim(), model: body.model.trim().toUpperCase(), lot: body.lot, updatedAt: new Date(nextTime).toISOString() };
  const result = body.expectedUpdatedAt
    ? await db.prepare(`UPDATE ${TABLE} SET part_number=?,model=?,lot=?,updated_at=? WHERE dataset=? AND updated_at=?`).bind(setting.partNumber, setting.model, setting.lot, setting.updatedAt, id, body.expectedUpdatedAt).run()
    : await db.prepare(`INSERT OR IGNORE INTO ${TABLE}(dataset,part_number,model,lot,updated_at) VALUES(?,?,?,?,?)`).bind(id, setting.partNumber, setting.model, setting.lot, setting.updatedAt).run();
  if (!result.meta.changes) return json({ error: "Este cadastro foi alterado por outra pessoa. Reabra a aba Etiquetas antes de salvar." }, 409);
  return json({ canEdit, setting });
}
