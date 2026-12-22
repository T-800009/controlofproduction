// Junta o que o e-mail de faltas compara: pendências da MIGO, BOM − MB51 e saldos.
import type {PortalDatabase} from './database';
import {read,SAP_MB51_ID} from './storage';
import {listMigoOpen} from './migo-open';
import {joinExcelMB51} from '../lib/excel-mb51.ts';
import {orderKey} from '../lib/mb51-evidence.ts';
import {orderReport} from '../lib/report.ts';
import {opItemMaterialKey} from '../lib/op-items.ts';
import type {BomPending,ShortageInput} from '../lib/shortage-email.ts';
import type {MigoOpenOrder,MigoOrder,MigoResult} from '../lib/stock-updater.ts';

export async function shortageInput(db:PortalDatabase,{orders,results,stale,site,at}:{orders:MigoOrder[];results:MigoResult[];stale:string[];site:string;at:string}):Promise<ShortageInput>{
  const open:Record<string,MigoOpenOrder>={},pending:ShortageInput['pending']={},stock:ShortageInput['stock']={};
  const byBom=new Map<string,string[]>();
  for(const order of orders)if(order.dataset)byBom.set(order.dataset,[...(byBom.get(order.dataset)||[]),order.op]);
  for(const [dataset,ops] of byBom){
    const known=await listMigoOpen(db,dataset);
    for(const op of ops)if(known[op])open[op]=known[op];
  }
  const mb51=await read(db,SAP_MB51_ID),covered=new Set((mb51?.ops||[]).map(orderKey)),wanted=new Set(Object.keys(open).map(orderKey));
  const movements=(mb51?.rows||[]).filter(row=>wanted.has(orderKey(row.Ordem)));
  if(movements.length)for(const [dataset,list] of byBom){
    const ops=list.filter(op=>open[op]&&covered.has(orderKey(op)));
    if(!ops.length)continue;
    const bom=await read(db,dataset);if(!bom)continue;
    const joined=joinExcelMB51(bom.rows,ops,movements,true);
    for(const op of ops){
      const rows:Record<string,BomPending>={};
      for(const row of orderReport(joined.rows,op)){
        const key=opItemMaterialKey(row.material);
        if(key)rows[key]={material:String(row.material),description:String(row.description??''),unit:String(row.unit??''),pending:row.pending??null};
      }
      pending[op]=rows;
    }
  }
  for(const depot of ['7000','7001','2000']){
    if(depot!=='2000'&&!orders.some(order=>order.depot===depot))continue;
    const data=await read(db,depot);
    if(!data?.rows?.length)continue;
    const balance:Record<string,number>={};
    for(const row of data.rows){const key=opItemMaterialKey(row.material),quantity=Number(row.quantity);if(key&&Number.isFinite(quantity))balance[key]=(balance[key]||0)+quantity;}
    stock[depot]=balance;
  }
  return {at,site,orders,open,results,pending,stock,stale};
}
