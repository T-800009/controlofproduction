// Junta o que o e-mail de faltas compara: pendências da MIGO, BOM − MB51 e saldos.
import type {PortalDatabase} from './database';
import {list,listManualChecks,listOpStatuses,read,SAP_MB51_ID} from './storage';
import {listMigoOpen} from './migo-open';
import {joinExcelMB51} from '../lib/excel-mb51.ts';
import {orderKey} from '../lib/mb51-evidence.ts';
import {orderReport} from '../lib/report.ts';
import {opItemMaterialKey} from '../lib/op-items.ts';
import {summarizeOpProgress,type OpProgress} from '../lib/op-progress.ts';
import {manualCheckKey} from '../lib/warehouse.ts';
import type {BomChart,BomPending,ShortageInput} from '../lib/shortage-email.ts';
import {migoDepot,type MigoOpenOrder,type MigoOrder,type MigoResult} from '../lib/stock-updater.ts';

export async function shortageInput(db:PortalDatabase,{orders,results,stale,site,at}:{orders:MigoOrder[];results:MigoResult[];stale:string[];site:string;at:string}):Promise<ShortageInput>{
  const open:Record<string,MigoOpenOrder>={},pending:ShortageInput['pending']={},stock:ShortageInput['stock']={};
  const byBom=new Map<string,string[]>();
  for(const order of orders)if(order.dataset)byBom.set(order.dataset,[...(byBom.get(order.dataset)||[]),order.op]);
  for(const [dataset,ops] of byBom){
    const known=await listMigoOpen(db,dataset);
    for(const op of ops)if(known[op])open[op]=known[op];
  }
  const mb51=await read(db,SAP_MB51_ID),covered=new Set((mb51?.ops||[]).map(orderKey)),wanted=new Set(orders.map(order=>orderKey(order.op))),progress=new Map<string,OpProgress>();
  const movements=(mb51?.rows||[]).filter(row=>wanted.has(orderKey(row.Ordem)));
  if(movements.length)for(const [dataset,planned] of byBom){
    const ops=planned.filter(op=>covered.has(orderKey(op)));
    if(!ops.length)continue;
    const bom=await read(db,dataset);if(!bom)continue;
    const joined=joinExcelMB51(bom.rows,ops,movements,true),{checks}=await listManualChecks(db,dataset),charted:Record<string,unknown>[]=[];
    for(const op of ops){
      const rows:Record<string,BomPending>={};
      for(const row of orderReport(joined.rows,op)){
        charted.push({op,classification:row.classification,required:row.required,consumed:row.consumed,pending:row.pending,consolidationIssue:row.consolidationIssue,okMark:!!checks[manualCheckKey({...row,op})]});
        const key=opItemMaterialKey(row.material);
        if(key)rows[key]={material:String(row.material),description:String(row.description??''),unit:String(row.unit??''),pending:row.pending??null};
      }
      pending[op]=rows;
    }
    for(const item of summarizeOpProgress(charted as Parameters<typeof summarizeOpProgress>[0],ops))progress.set(item.op,item);
  }
  for(const depot of ['7000','7001','2000']){
    if(depot!=='2000'&&!orders.some(order=>order.depot===depot))continue;
    const data=await read(db,depot);
    if(!data?.rows?.length)continue;
    const balance:Record<string,number>={};
    for(const row of data.rows){const key=opItemMaterialKey(row.material),quantity=Number(row.quantity);if(key&&Number.isFinite(quantity))balance[key]=(balance[key]||0)+quantity;}
    stock[depot]=balance;
  }
  return {at,site,orders,open,results,pending,stock,stale,charts:await bomCharts(db,progress)};
}
/** Situação das OPs marcadas (verde e amarela) de cada BOM de BC12 e BC10. */
async function bomCharts(db:PortalDatabase,progress:Map<string,OpProgress>):Promise<BomChart[]>{
  const charts:BomChart[]=[];
  for(const bom of (await list(db)) as any[]){
    if(bom.version==='seed'||!String(bom.id).startsWith('consumo:')||!Array.isArray(bom.ops)||!migoDepot(`${bom.name} ${bom.revision}`))continue;
    const {statuses}=await listOpStatuses(db,bom.id),ops=(bom.ops as string[]).map(String).sort();
    const marked=ops.flatMap(op=>{const status=statuses[op]?.status;return status==='complete'||status==='waiting'?[{op,status,...(progress.has(op)?{progress:progress.get(op)}:{})}]:[];}) as BomChart['ops'];
    if(!marked.length)continue;
    const waiting=marked.filter(entry=>entry.status==='waiting').length;
    charts.push({name:`${bom.name} ${bom.revision}`.trim(),complete:marked.length-waiting,waiting,notStarted:ops.length-marked.length,ops:marked});
  }
  // BOMs com OP em espera primeiro; quatro cabem num e-mail que alguém lê.
  return charts.sort((a,b)=>Number(b.waiting>0)-Number(a.waiting>0)||a.name.localeCompare(b.name)).slice(0,4);
}
