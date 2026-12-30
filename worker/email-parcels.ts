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
export type RosterBom=EmailBom&{ops:string[];waiting:number;complete:number;unfinished:boolean;/** Tem OP que não terminou, ou que a MIGO registrou há pouco. */live:boolean};
export const bomLabel=(bom:{name?:unknown;revision?:unknown})=>`${bom.name} ${bom.revision||''}`.replace(/[\u0000-\u001f]/g,' ').trim().slice(0,80);
/** Todas as BOMs cadastradas no site, com a situação das OPs de cada uma. */
export async function bomRoster(db:PortalDatabase,posted:Set<string>=new Set()):Promise<RosterBom[]>{
  const boms:RosterBom[]=[];
  for(const bom of (await list(db)) as any[]){
    if(bom.version==='seed'||!String(bom.id).startsWith('consumo:'))continue;
    const ops:string[]=Array.isArray(bom.ops)?bom.ops.map(String):[],statuses=ops.length?(await listOpStatuses(db,bom.id)).statuses:{};
    const total=(status:string)=>ops.filter(op=>statuses[op]?.status===status).length,complete=total('complete'),unfinished=ops.length>complete;
    boms.push({dataset:bom.id,name:bomLabel(bom),ops,waiting:total('waiting'),complete,unfinished,live:unfinished||ops.some(op=>posted.has(op))});
  }
  return boms.sort((a,b)=>a.name.localeCompare(b.name));
}
/** O e-mail só mostra OP em Aguardando Warehouse ou Concluída. */
export const showsEmail=(bom:RosterBom)=>bom.waiting+bom.complete>0;
/**
 * Em produção = recebe o e-mail do dia. Vale a escolha do ADM; sem escolha, a BOM que ainda tem OP
 * em aberto (ou registrada há pouco), menos o BC22, que saiu de linha em 28/12/2026.
 * Com todas as OPs concluídas, nem a BOM em produção recebe.
 */
export const inProduction=(bom:RosterBom,chosen?:Record<string,boolean>)=>chosen?.[bom.dataset]??(bom.live&&!/BC22/i.test(bom.name));
