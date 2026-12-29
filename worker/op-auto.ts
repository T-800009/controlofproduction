// Situação das OPs marcada pelos dados: o que mudou, por quê, e o que a equipe desfez.
import type {PortalDatabase} from './database';
import {listMigoOpen} from './migo-open';
import {missingTable,schemaGate} from './schema-gate';
import {listOpStatuses,read} from './storage';
import {REOPENED,type AutoStatus} from '../lib/op-auto-status.ts';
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
/** A BOM está em produção? E quais OPs a última MB51 leu inteiras, e quando: a do robô e a enviada em arquivo. */
type Mb51Read={at:string;orders:string[]};
export type ReopenRule={production:boolean;read?:Mb51Read;file?:Mb51Read};
type Options={/** Verdes sem prova na tela: só pede a leitura. */check?:unknown;/** Hora da MB51 do robô usada na conta. */readAt?:unknown;/** Hora da MB51 enviada em arquivo usada na conta. */fileAt?:unknown;rule?:()=>Promise<ReopenRule>};
/**
 * Grava a situação que os dados provam. O que a equipe decidiu à mão contra o robô vale:
 * amarela que ele tinha posto verde, e verde que ele tinha reaberto. Verde só volta para
 * amarela em BOM em produção e com a OP lida no SAP depois da marcação; sem isso, ela
 * entra em `recheck` para a próxima MB51. OP em que a MIGO ainda pede peça fora da BOM
 * do site não é concluída: a BOM está completa, mas a ordem do SAP não.
 */
export async function applyOpAuto(db:PortalDatabase,dataset:string,changes:unknown,options:Options={}):Promise<Listed&{applied:AutoStatus[];recheck:string[]}>{
  const check=(Array.isArray(options.check)?options.check:[]).slice(0,1000).map(String);
  if(!Array.isArray(changes)||!changes.length&&!check.length||changes.length>1000)throw Error('Situação automática inválida.');
  const wanted=changes.map(entry=>{
    const {op,status,reason,weak}=(entry||{}) as Record<string,unknown>;
    if(typeof op!=='string'||!/^\d{8,18}$/.test(op)||status!=='waiting'&&status!=='complete'||typeof reason!=='string')throw Error('Situação automática inválida.');
    return {op,status,reason:reason.replace(/[\u0000-\u001f]/g,' ').trim().slice(0,160),...(weak===true?{weak}:{})} as AutoStatus;
  });
  const [bom,{statuses},marks,open]=await Promise.all([read(db,dataset),listOpStatuses(db,dataset),readMarks(db,dataset),listMigoOpen(db,dataset).catch(()=>({} as Awaited<ReturnType<typeof listMigoOpen>>))]);
  const known=new Set((bom?.ops||[]).map(String)),seen=new Set<string>(),applied:AutoStatus[]=[],recheck:string[]=[];
  const statusOf=(op:string):OpStatus=>statuses[op]?.status||'not_started';
  // Verde que o robô já reabriu e a equipe fechou de novo fica como a equipe deixou.
  const closedAgain=(op:string)=>{const mark=marks.get(op);return mark?.status==='waiting'&&mark.reason.startsWith(REOPENED);};
  const doubtful=(op:string)=>known.has(op)&&statusOf(op)==='complete'&&!closedAgain(op);
  const rule=wanted.some(change=>change.status==='waiting'&&doubtful(change.op))||check.some(doubtful)?await options.rule?.():undefined;
  // `same`: a conta foi feita com essa leitura, e não com uma cópia mais velha que ficou aberta.
  const reads=([[rule?.read,options.readAt],[rule?.file,options.fileAt]] as const).flatMap(([read,used])=>read?[{at:Date.parse(read.at),orders:new Set(read.orders),same:typeof used==='string'&&Date.parse(used)>=Date.parse(read.at)}]:[]);
  for(const change of wanted){
    const {op}=change,current=statusOf(op),mark=marks.get(op);
    if(!known.has(op)||seen.has(op)||change.status===current)continue;
    seen.add(op);
    if(change.status==='complete'){
      const outside=open[op]?.items.filter(item=>!item.inBom).length||0;
      if(outside){if(current==='not_started')applied.push({op,status:'waiting',reason:`A MIGO ainda pede ${outside===1?'1 peça':`${outside} peças`} fora da BOM do site`});continue;}
      if(current==='waiting'&&mark?.status==='complete')continue;
    }else if(current==='complete'){
      if(!rule?.production||closedAgain(op))continue;
      const proof=reads.filter(read=>read.orders.has(op)&&read.at>Date.parse(statuses[op].updatedAt));
      if(!proof.length){recheck.push(op);continue;}
      if(!proof.some(read=>read.same))continue;
    }else if(change.weak&&mark)continue;
    applied.push(change);
  }
  if(rule?.production)recheck.push(...check.filter(op=>doubtful(op)&&!seen.has(op)));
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
  return {...await withAuto(db,dataset,await listOpStatuses(db,dataset)),applied,recheck:[...new Set(recheck)]};
}
