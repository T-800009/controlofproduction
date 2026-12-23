// Situação das OPs marcada pelos dados: o que mudou, por quê, e o que a equipe desfez.
import type {PortalDatabase} from './database';
import {listMigoOpen} from './migo-open';
import {missingTable,schemaGate} from './schema-gate';
import {listOpStatuses,read} from './storage';
import type {AutoStatus} from '../lib/op-auto-status.ts';
import type {OpStatus,OpStatuses} from '../lib/op-status.ts';

type Mark={status:OpStatus;reason:string;at:string};
const schema=schemaGate(db=>db.prepare('CREATE TABLE IF NOT EXISTS op_status_auto(dataset TEXT NOT NULL,op TEXT NOT NULL,status TEXT NOT NULL,reason TEXT NOT NULL,at TEXT NOT NULL,PRIMARY KEY(dataset,op))').run());
async function readMarks(db:PortalDatabase,dataset:string):Promise<Map<string,Mark>>{
  await schema.read(db);
  const {results}=await db.prepare('SELECT op,status,reason,at FROM op_status_auto WHERE dataset=?').bind(dataset).all<{op:string}&Mark>().catch(error=>{if(missingTable(error,'op_status_auto'))return {results:[]};throw error;});
  return new Map(results.map(({op,...mark})=>[op,mark]));
}
type Listed={statuses:OpStatuses;revision:number};
/** Junta o motivo às OPs que ainda estão como o robô deixou. Mudou à mão, o horário não bate mais. */
export async function withAuto<T extends Listed>(db:PortalDatabase,dataset:string,listed:T):Promise<T>{
  const marks=await readMarks(db,dataset);
  if(!marks.size)return listed;
  return {...listed,statuses:Object.fromEntries(Object.entries(listed.statuses).map(([op,entry])=>{
    const mark=marks.get(op);
    return [op,mark&&mark.status===entry.status&&mark.at===entry.updatedAt?{...entry,auto:mark.reason}:entry];
  }))};
}
const RANK:Record<OpStatus,number>={not_started:0,waiting:1,complete:2};
/**
 * Grava só o que anda para a frente. Uma situação que o robô já marcou e a equipe
 * desfez não volta sozinha. OP em que a MIGO ainda pede peça fora da BOM do site
 * não é concluída: a BOM está completa, mas a ordem do SAP não.
 */
export async function applyOpAuto(db:PortalDatabase,dataset:string,changes:unknown):Promise<Listed&{applied:AutoStatus[]}>{
  if(!Array.isArray(changes)||!changes.length||changes.length>1000)throw Error('Situação automática inválida.');
  const wanted=changes.map(entry=>{
    const {op,status,reason}=(entry||{}) as Record<string,unknown>;
    if(typeof op!=='string'||!/^\d{8,18}$/.test(op)||status!=='waiting'&&status!=='complete'||typeof reason!=='string')throw Error('Situação automática inválida.');
    return {op,status,reason:reason.replace(/[\u0000-\u001f]/g,' ').trim().slice(0,160)} as AutoStatus;
  });
  const [bom,{statuses},marks,open]=await Promise.all([read(db,dataset),listOpStatuses(db,dataset),readMarks(db,dataset),listMigoOpen(db,dataset).catch(()=>({} as Awaited<ReturnType<typeof listMigoOpen>>))]);
  const known=new Set((bom?.ops||[]).map(String)),seen=new Set<string>();
  const applied=wanted.filter(({op,status})=>{
    if(!known.has(op)||seen.has(op)||RANK[status]<=RANK[statuses[op]?.status||'not_started']||marks.get(op)?.status===status)return false;
    if(status==='complete'&&open[op]?.items.some(item=>!item.inBom))return false;
    seen.add(op);return true;
  });
  if(applied.length){
    await schema.write(db);
    const now=new Date().toISOString(),statements=[];
    for(let i=0;i<applied.length;i+=20){
      const part=applied.slice(i,i+20);
      statements.push(db.prepare(`INSERT INTO op_statuses(dataset,op,status,updated_at) VALUES ${part.map(()=>'(?,?,?,?)').join(',')} ON CONFLICT(dataset,op) DO UPDATE SET status=excluded.status,updated_at=excluded.updated_at`).bind(...part.flatMap(({op,status})=>[dataset,op,status,now])),
        db.prepare(`INSERT INTO op_status_auto(dataset,op,status,reason,at) VALUES ${part.map(()=>'(?,?,?,?,?)').join(',')} ON CONFLICT(dataset,op) DO UPDATE SET status=excluded.status,reason=excluded.reason,at=excluded.at`).bind(...part.flatMap(({op,status,reason})=>[dataset,op,status,reason,now])));
    }
    statements.push(db.prepare('INSERT INTO op_status_state(dataset,revision,updated_at) VALUES(?,1,?) ON CONFLICT(dataset) DO UPDATE SET revision=op_status_state.revision+1,updated_at=excluded.updated_at').bind(dataset,now));
    await db.batch(statements);
  }
  return {...await withAuto(db,dataset,await listOpStatuses(db,dataset)),applied};
}
