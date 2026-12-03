import type { PortalDatabase } from './database';
import { ensureReadSchema, ensureSchema } from './storage';
import { validateReturn, returnKey, type ReturnRecord, type ReturnData } from '../lib/warehouse-returns';
const PREFIX='audit:return-7000:';
export class ReturnError extends Error { constructor(message:string,readonly status=400){super(message);} }
export async function listReturns(db:PortalDatabase):Promise<ReturnRecord[]> {
 await ensureReadSchema(db);
 const rows=await db.prepare('SELECT metadata,generation,updated_at FROM datasets WHERE id LIKE ? ORDER BY updated_at DESC').bind(PREFIX+'%').all<{metadata:string;generation:string;updated_at:string}>();
 return rows.results.map(r=>({...JSON.parse(r.metadata),version:r.generation,updatedAt:r.updated_at}));
}
export async function saveReturn(db:PortalDatabase,input:unknown,version:unknown):Promise<ReturnRecord> {
 let data:ReturnData;
 try{data=validateReturn(input);}catch(e){throw new ReturnError((e as Error).message);}
 await ensureSchema(db);
 const id=PREFIX+returnKey(data.material,data.unit);
 const old=await db.prepare('SELECT generation,metadata,updated_at FROM datasets WHERE id=?').bind(id).first<{generation:string;metadata:string;updated_at:string}>();
 if(version!==(old?.generation??'new'))throw new ReturnError('Esta conferência foi alterada por outra pessoa. Feche a janela, atualize os registros e revise antes de salvar.',409);
 const previous:ReturnRecord|null=old?{...JSON.parse(old.metadata),version:old.generation,updatedAt:old.updated_at}:null;
 // The target is a fixed snapshot. A later stock refresh must not silently rewrite a signed conference.
 if(previous&&data.target!==previous.target)throw new ReturnError('A quantidade prevista do registro não pode ser alterada. Documente a nova análise nas observações.');
 const history=previous?[{at:previous.updatedAt,by:previous.updatedBy,data:validateReturn(previous)},...previous.history].slice(0,20):[];
 const generation=crypto.randomUUID(),updatedAt=new Date().toISOString(),updatedBy='ADM';
 const metadata=JSON.stringify({...data,history,updatedBy});
 const result=old?await db.prepare('UPDATE datasets SET generation=?,metadata=?,updated_at=? WHERE id=? AND generation=?').bind(generation,metadata,updatedAt,id,old.generation).run():await db.prepare('INSERT OR IGNORE INTO datasets(id,generation,metadata,updated_at) VALUES(?,?,?,?)').bind(id,generation,metadata,updatedAt).run();
 if(!result.meta.changes)throw new ReturnError('A conferência mudou durante a gravação. Atualize os registros e tente novamente.',409);
 return {...data,history,updatedBy,version:generation,updatedAt};
}
