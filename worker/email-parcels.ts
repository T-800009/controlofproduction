// E-mails do BOM × OP montados no portal, guardados até o Outlook do Windows enviar.
import type {PortalDatabase} from './database';
import {list,listOpStatuses} from './storage';
import {missingTable,schemaGate} from './schema-gate';
import type {EmailFile} from '../lib/stock-updater.ts';

export type EmailParcel={subject:string;html:string;files:EmailFile[];to:string[];cc:string[]};
// O D1 aceita até 2 MB por linha: a planilha e os gráficos vão em partes.
const PART=900_000;
const schema=schemaGate(db=>db.prepare('CREATE TABLE IF NOT EXISTS email_parcels(id TEXT NOT NULL,part INTEGER NOT NULL,created_at TEXT NOT NULL,payload TEXT NOT NULL,PRIMARY KEY(id,part))').run());
export async function storeParcel(db:PortalDatabase,id:string,parcel:EmailParcel,at:string){
  await schema.write(db);
  // Só ASCII: o tamanho em bytes é o do texto e nenhum caractere é cortado ao meio.
  const text=JSON.stringify(parcel).replace(/[\u007f-\uffff]/g,char=>'\\u'+char.charCodeAt(0).toString(16).padStart(4,'0'));
  const yesterday=new Date(Date.parse(at)-24*3600_000).toISOString();
  await db.batch([db.prepare('DELETE FROM email_parcels WHERE created_at<?').bind(yesterday),
    ...Array.from({length:Math.ceil(text.length/PART)},(_,part)=>db.prepare('INSERT INTO email_parcels(id,part,created_at,payload) VALUES(?,?,?,?)').bind(id,part,at,text.slice(part*PART,(part+1)*PART)))]);
}
export async function readParcel(db:PortalDatabase,id:string):Promise<EmailParcel|null>{
  await schema.read(db);
  const {results}=await db.prepare('SELECT payload FROM email_parcels WHERE id=? ORDER BY part').bind(id).all<{payload:string}>().catch(error=>{if(missingTable(error,'email_parcels'))return {results:[]};throw error;});
  return results.length?JSON.parse(results.map(row=>row.payload).join('')):null;
}
export async function dropParcel(db:PortalDatabase,id:string){
  await db.prepare('DELETE FROM email_parcels WHERE id=?').bind(id).run().catch(()=>{});
}

export type EmailBom={dataset:string;name:string};
export const bomLabel=(bom:{name?:unknown;revision?:unknown})=>`${bom.name} ${bom.revision||''}`.replace(/[\u0000-\u001f]/g,' ').trim().slice(0,80);
async function activeBoms(db:PortalDatabase,keep:(op:string,status:string|undefined)=>boolean):Promise<EmailBom[]>{
  const boms:EmailBom[]=[];
  for(const bom of (await list(db)) as any[]){
    if(bom.version==='seed'||!String(bom.id).startsWith('consumo:')||!Array.isArray(bom.ops)||!bom.ops.length)continue;
    const {statuses}=await listOpStatuses(db,bom.id);
    if((bom.ops as unknown[]).map(String).some(op=>keep(op,statuses[op]?.status)))boms.push({dataset:bom.id,name:bomLabel(bom)});
  }
  return boms.sort((a,b)=>a.name.localeCompare(b.name));
}
/** BOMs que o e-mail consegue mostrar: com alguma OP em Aguardando Warehouse ou Concluída. */
export const emailBoms=(db:PortalDatabase)=>activeBoms(db,(_,status)=>status==='waiting'||status==='complete');
/** BOMs que o portal relê no fim da rodada: com OP que não terminou, ou que a MIGO registrou há pouco. */
export const roundBoms=(db:PortalDatabase,posted:Set<string>)=>activeBoms(db,(op,status)=>status!=='complete'||posted.has(op));
