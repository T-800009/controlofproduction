// Um e-mail por BOM: junta pendências da MIGO, BOM − MB51, saldos e a cor de cada OP.
import type {PortalDatabase} from './database';
import {list,listManualChecks,listOpStatuses,read,SAP_MB51_ID} from './storage';
import {listMigoOpen} from './migo-open';
import {readPartFlags} from './part-flags';
import {missingTable,schemaGate} from './schema-gate';
import {joinExcelMB51} from '../lib/excel-mb51.ts';
import {orderKey} from '../lib/mb51-evidence.ts';
import {orderReport} from '../lib/report.ts';
import {opItemMaterialKey} from '../lib/op-items.ts';
import {summarizeOpProgress,type OpProgress} from '../lib/op-progress.ts';
import {flagsMap,partKey} from '../lib/part-flags.ts';
import {productionDepot} from '../lib/production-depots.ts';
import {manualCheckKey} from '../lib/warehouse.ts';
import {shortageEmail,shortagesOf,type BomChart,type BomPending,type ShortageInput,type Shortages,type StockLedger} from '../lib/shortage-email.ts';
import {migoDepot,type MigoOpenItem,type MigoOrder,type MigoResult} from '../lib/stock-updater.ts';

export type BomEmail={dataset:string;name:string;subject:string;html:string;found:Shortages};
type EmailBom={id:string;name:string;label:string;ops:string[];orders:MigoOrder[];migo:boolean;statuses:Record<string,{status:string}>};

/** BOMs que entram: as que têm OP em Aguardando Warehouse ou OP que passou pela MIGO nesta rodada. */
async function emailBoms(db:PortalDatabase,results:MigoResult[]):Promise<EmailBom[]>{
  const visited=new Set(results.map(result=>result.op)),boms:EmailBom[]=[];
  for(const bom of (await list(db)) as any[]){
    if(bom.version==='seed'||!String(bom.id).startsWith('consumo:')||!Array.isArray(bom.ops)||!bom.ops.length)continue;
    const {statuses}=await listOpStatuses(db,bom.id),label=`${bom.name} ${bom.revision||''}`.replace(/[\u0000-\u001f]/g,' ').trim().slice(0,80),robot=migoDepot(label),depot=robot||productionDepot(bom);
    const ops=(bom.ops as unknown[]).map(String).sort(),orders=ops.filter(op=>statuses[op]?.status==='waiting'||visited.has(op)).map((op):MigoOrder=>({op,depot,bom:label,dataset:bom.id}));
    if(orders.length)boms.push({id:bom.id,name:bom.name,label,ops,orders,migo:!!robot,statuses});
  }
  // As BOMs da MIGO vêm primeiro: o saldo do 2000 é sugerido nesta ordem.
  return boms.sort((a,b)=>Number(b.migo)-Number(a.migo)||a.label.localeCompare(b.label));
}
export async function bomEmails(db:PortalDatabase,{results,stale,site,at}:{results:MigoResult[];stale:string[];site:string;at:string}):Promise<{mails:BomEmail[];failed:{name:string;message:string}[]}>{
  const boms=await emailBoms(db,results),mails:BomEmail[]=[],failed:{name:string;message:string}[]=[];
  if(!boms.length)return {mails,failed};
  const mb51=await read(db,SAP_MB51_ID),covered=new Set((mb51?.ops||[]).map(orderKey)),wanted=new Set(boms.flatMap(bom=>bom.orders.map(order=>orderKey(order.op))));
  const movements=(mb51?.rows||[]).filter(row=>wanted.has(orderKey(row.Ordem))),stock:ShortageInput['stock']={},ledger:StockLedger=new Map();
  for(const depot of ['7000','7001','2000']){
    if(depot!=='2000'&&!boms.some(bom=>bom.orders[0].depot===depot))continue;
    const data=await read(db,depot);
    if(!data?.rows?.length)continue;
    const balance:Record<string,number>={};
    for(const row of data.rows){const key=opItemMaterialKey(row.material),quantity=Number(row.quantity);if(key&&Number.isFinite(quantity))balance[key]=(balance[key]||0)+quantity;}
    stock[depot]=balance;
  }
  for(const bom of boms)try{
    const input=await bomInput(db,bom,{covered,movements});
    const full:ShortageInput={at,site,name:bom.label,results:results.filter(result=>bom.ops.includes(result.op)),stock,stale,mb51At:mb51?.updatedAt,...input};
    const found=shortagesOf(full,ledger);
    mails.push({dataset:bom.id,name:bom.label,found,...shortageEmail(full,found)});
  }catch(error){failed.push({name:bom.label,message:(error as Error).message});}
  return {mails,failed};
}
async function bomInput(db:PortalDatabase,bom:EmailBom,{covered,movements}:{covered:Set<string>;movements:Record<string,any>[]}):Promise<Pick<ShortageInput,'orders'|'open'|'pending'|'fromBom'|'unread'|'charts'>>{
  const known=await listMigoOpen(db,bom.id),open:ShortageInput['open']={},pending:ShortageInput['pending']={},fromBom:string[]=[],unread:string[]=[];
  const ops=movements.length?bom.orders.map(order=>order.op).filter(op=>covered.has(orderKey(op))):[],progress=new Map<string,OpProgress>(),missing=new Map<string,MigoOpenItem[]>();
  const data=ops.length?await read(db,bom.id):null;
  if(data){
    const joined=joinExcelMB51(data.rows,ops,movements,true),{checks}=await listManualChecks(db,bom.id),flags=flagsMap(await readPartFlags(db,bom.id)),charted:Record<string,unknown>[]=[];
    for(const op of ops){
      const rows:Record<string,BomPending>={},items:MigoOpenItem[]=[];
      for(const row of orderReport(joined.rows,op)){
        const flag=flags.get(partKey(row.material));
        if(flag?.removed)continue;
        const okMark=!!checks[manualCheckKey({...row,op})],key=opItemMaterialKey(row.material);
        charted.push({op,classification:row.classification,required:row.required,consumed:row.consumed,pending:row.pending,consolidationIssue:row.consolidationIssue,okMark});
        if(!key)continue;
        const line={material:String(row.material),description:String(row.description??''),unit:String(row.unit??'')};
        rows[key]={...line,pending:row.pending??null};
        // Mesma regra da aba Warehouse: item com OK, peça KIT e dado para conferir não viram falta.
        if(row.pending>0&&!okMark&&!flag?.kit)items.push({...line,missing:row.pending,depot:bom.orders[0].depot,reason:'Sem saldo',inBom:true});
      }
      pending[op]=rows;missing.set(op,items);
    }
    for(const item of summarizeOpProgress(charted as Parameters<typeof summarizeOpProgress>[0],ops))progress.set(item.op,item);
  }
  for(const {op} of bom.orders){
    if(known[op])open[op]=known[op];
    // BC22 não passa pela MIGO do robô: vale o BOM × OP. Nas outras, OP que a MIGO não leu
    // só não foi consumida ainda; tratar isso como falta encheria o e-mail com a BOM inteira.
    else if(!bom.migo&&missing.has(op)){open[op]={at:'',items:missing.get(op)!};fromBom.push(op);}
    else unread.push(op);
  }
  return {orders:bom.orders,open,pending,fromBom,unread,charts:bomChart(bom,progress)};
}
/** Situação das OPs marcadas (verde e amarela) da BOM. */
function bomChart(bom:EmailBom,progress:Map<string,OpProgress>):BomChart[]{
  const marked=bom.ops.flatMap(op=>{const status=bom.statuses[op]?.status;return status==='complete'||status==='waiting'?[{op,status,...(progress.has(op)?{progress:progress.get(op)}:{})}]:[];}) as BomChart['ops'];
  if(!marked.length)return [];
  const waiting=marked.filter(entry=>entry.status==='waiting').length;
  return [{name:bom.label,complete:marked.length-waiting,waiting,notStarted:bom.ops.length-marked.length,ops:marked}];
}

/**
 * Os e-mails de uma rodada são montados juntos, com os mesmos dados, e guardados
 * até o Outlook enviar cada um: assim o saldo do 2000 não é sugerido duas vezes.
 */
export type StoredEmail={id:string;subject:string;html:string};
const outbox=schemaGate(db=>db.prepare('CREATE TABLE IF NOT EXISTS email_outbox(id TEXT PRIMARY KEY NOT NULL,created_at TEXT NOT NULL,subject TEXT NOT NULL,html TEXT NOT NULL)').run());
export async function storeEmails(db:PortalDatabase,mails:StoredEmail[],at:string){
  await outbox.write(db);
  await db.batch([db.prepare('DELETE FROM email_outbox'),...mails.map(mail=>db.prepare('INSERT INTO email_outbox(id,created_at,subject,html) VALUES(?,?,?,?)').bind(mail.id,at,mail.subject,mail.html))]);
}
export async function storedEmail(db:PortalDatabase,id:string):Promise<StoredEmail|null>{
  await outbox.read(db);
  return db.prepare('SELECT id,subject,html FROM email_outbox WHERE id=?').bind(id).first<StoredEmail>().catch(error=>{if(missingTable(error,'email_outbox'))return null;throw error;});
}
export async function dropEmail(db:PortalDatabase,id:string){
  await db.prepare('DELETE FROM email_outbox WHERE id=?').bind(id).run().catch(()=>{});
}
