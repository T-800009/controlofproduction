// Apontamento do ônibus na CO11N: o que o SAP mostrou e respondeu, OP por OP.
import type {PortalDatabase} from './database';
import {missingTable,schemaGate} from './schema-gate';
import type {Co11nResult,StockJob} from '../lib/stock-updater.ts';

const schema=schemaGate(db=>db.batch([
  db.prepare('CREATE TABLE IF NOT EXISTS co11n_log(id TEXT PRIMARY KEY NOT NULL,op TEXT NOT NULL,created_at TEXT NOT NULL,status TEXT NOT NULL,payload TEXT NOT NULL)'),
  db.prepare('CREATE INDEX IF NOT EXISTS co11n_log_op ON co11n_log(op,created_at)'),
]));
const clean=(value:unknown,max:number)=>String(value??'').replace(/[\u0000-\u001f]/g,' ').trim().slice(0,max);

/** Só "posted" com pedido de registro conta como apontado; resposta estranha de um registro vira "sem confirmação". */
export function co11nResult(rows:unknown,job:StockJob):Co11nResult{
  const entry=(Array.isArray(rows)?rows[0]:null) as any,post=job.post===true;
  if(!entry||String(entry.op)!==job.co11n!.op)throw Error('O Windows não devolveu o resultado desta OP na CO11N.');
  let status:Co11nResult['status']=['ready','review','error','uncertain'].includes(entry.status)?entry.status:entry.status==='posted'&&post?'posted':post?'uncertain':'error';
  // Num registro, "ready" quer dizer que o robô parou antes de gravar.
  if(post&&status==='ready')status='review';
  const fields=(Array.isArray(entry.fields)?entry.fields:[]).slice(0,80).map((field:any)=>({name:clean(field?.name,60),label:clean(field?.label,80),value:clean(field?.value,80)}));
  return {id:job.id,op:job.co11n!.op,bom:job.co11n!.bom,createdAt:new Date().toISOString(),post,status,message:clean(entry.message,1200),fields};
}
export async function saveCo11n(db:PortalDatabase,result:Co11nResult){
  await schema.write(db);
  await db.prepare('INSERT OR REPLACE INTO co11n_log(id,op,created_at,status,payload) VALUES(?,?,?,?,?)').bind(result.id,result.op,result.createdAt,result.status,JSON.stringify(result)).run();
}
const empty=(error:unknown)=>{if(missingTable(error,'co11n_log'))return {results:[] as {payload:string}[]};throw error;};
export async function latestCo11n(db:PortalDatabase,op:string){
  await schema.read(db);
  const {results}=await db.prepare('SELECT payload FROM co11n_log WHERE op=? ORDER BY created_at DESC LIMIT 50').bind(op).all<{payload:string}>().catch(empty);
  const log=results.map(row=>JSON.parse(row.payload) as Co11nResult);
  return {last:log[0],posted:log.find(entry=>entry.status==='posted')};
}
export async function listCo11n(db:PortalDatabase):Promise<Co11nResult[]>{
  await schema.read(db);
  const {results}=await db.prepare('SELECT payload FROM co11n_log ORDER BY created_at DESC LIMIT 500').all<{payload:string}>().catch(empty);
  return results.map(row=>JSON.parse(row.payload));
}
