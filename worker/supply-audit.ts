import type { PortalDatabase } from './database';
import { ensureReadSchema, ensureSchema } from './storage';
import { packChunks, chunkItems } from './chunks';
import { validateSupply, type SupplySnapshot, type SupplyData } from '../lib/supply-audit';

// A separate dataset id reuses the portal's generation/chunk storage. It is not a BOM or a stock source.
const ID = 'audit:supply-7000';
export class SupplyError extends Error { constructor(message: string, readonly status = 400) { super(message); } }
export async function readSupply(db: PortalDatabase): Promise<SupplySnapshot | null> {
 await ensureReadSchema(db);
 const result = await db.prepare('SELECT d.metadata,d.generation,d.updated_at,e.payload FROM datasets d LEFT JOIN entries e ON e.dataset=d.id AND e.generation=d.generation WHERE d.id=? ORDER BY CAST(e.id AS INTEGER)').bind(ID).all<{ metadata: string; generation: string; updated_at: string; payload: string | null }>();
 if (!result.results.length) return null;
 const first = result.results[0], records = result.results.flatMap(row => row.payload ? chunkItems(row.payload) : []);
 return { ...JSON.parse(first.metadata), version: first.generation, updatedAt: first.updated_at, requests: records.filter(row => row.kind === 'request').map(({ kind, ...row }) => row), movements: records.filter(row => row.kind === 'movement').map(({ kind, ...row }) => row) };
}
export async function saveSupply(db: PortalDatabase, input: unknown, version: unknown): Promise<SupplySnapshot> {
 let data: SupplyData;
 try { data = validateSupply(input); } catch (error) { throw new SupplyError((error as Error).message); }
 await ensureSchema(db);
 const old = await db.prepare('SELECT generation FROM datasets WHERE id=?').bind(ID).first<{ generation: string }>();
 if (version !== (old?.generation ?? 'new')) throw new SupplyError('A conferência foi alterada por outra pessoa. Recarregue os dados salvos antes de substituir.', 409);
 const generation = crypto.randomUUID(), updatedAt = new Date().toISOString();
 const { requests, movements, ...metadata } = data;
 const chunks = packChunks([...requests.map(row => ({ kind: 'request', ...row })), ...movements.map(row => ({ kind: 'movement', ...row }))]);
 try {
  for (let i = 0; i < chunks.length; i += 10) await db.batch(chunks.slice(i, i + 10).map((payload, j) => db.prepare('INSERT INTO entries(dataset,generation,id,payload) VALUES(?,?,?,?)').bind(ID, generation, String(i + j), payload)));
  const committed = old
   ? await db.prepare('UPDATE datasets SET generation=?,metadata=?,updated_at=? WHERE id=? AND generation=?').bind(generation, JSON.stringify(metadata), updatedAt, ID, old.generation).run()
   : await db.prepare('INSERT OR IGNORE INTO datasets(id,generation,metadata,updated_at) VALUES(?,?,?,?)').bind(ID, generation, JSON.stringify(metadata), updatedAt).run();
  if (!committed.meta.changes) throw new SupplyError('A conferência mudou durante a gravação. Recarregue os dados salvos.', 409);
 } catch (error) {
  await db.prepare('DELETE FROM entries WHERE dataset=? AND generation=? AND NOT EXISTS(SELECT 1 FROM datasets WHERE id=? AND generation=?)').bind(ID, generation, ID, generation).run().catch(() => {});
  throw error;
 }
 if (old) await db.prepare('DELETE FROM entries WHERE dataset=? AND generation=?').bind(ID, old.generation).run().catch(() => {});
 return { ...data, version: generation, updatedAt };
}
