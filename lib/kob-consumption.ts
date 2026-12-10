import {anaReader} from './ana-columns.ts';
import {number,type Row,type Dataset} from './materials.ts';
import {orderKey,unitKey,movementKey} from './mb51-evidence.ts';
import {planningMaterialKey,type SapPlan} from './sap-planning.ts';

type Entry={net:number;unit:string;invalid:boolean;docs:string[]};
const text=(v:unknown)=>String(v??'').trim();
const key=(op:string,material:unknown)=>JSON.stringify([orderKey(op),planningMaterialKey(material)]);

export function zeroOrders(plan:SapPlan|null,bases:Dataset[]){
 const orders=new Set<string>();
 for(const base of bases)for(const raw of base.ops||[]){
  const op=orderKey(raw),items=plan?.orders.get(op);
  if(items?.size&&[...items.values()].every(c=>c.actualInput===0))orders.add(op);
 }
 return orders;
}
export function kobTotals(rows:Row[],orders:Set<string>){
 const reader=anaReader(rows,'KOB1'),totals=new Map<string,Entry>(),seen=new Set<string>();
 for(const row of rows){
  const get=(field:string)=>text(reader.get(row,field));
  const op=orderKey(get('Ordem')),material=get('Material');
  if(!orders.has(op)||!material||get('Centro')!=='BR02')continue;
  if(!['411101','411106'].includes(get('Classe de custo')))continue;
  const id=key(op,material);
  let entry=totals.get(id);
  if(!entry){entry={net:0,invalid:false,unit:'',docs:[]};totals.set(id,entry);}
  const doc=get('Documento de referência'),unit=unitKey(get('Unidade'));
  const raw=get('Qtd.total entrada'),qty=number(raw.endsWith('-')?'-'+raw.slice(0,-1):raw);
  if(qty===null||!doc||get('Tipo de documento')!=='WA'||(unit&&entry.unit&&entry.unit!==unit)){entry.invalid=true;continue;}
  const signature=JSON.stringify(row);
  if(seen.has(signature))continue;
  seen.add(signature);
  entry.net=Math.round((entry.net+qty)*1e9)/1e9;
  if(unit)entry.unit=unit;
  if(!entry.docs.includes(doc))entry.docs.push(doc);
 }
 return totals;
}

export function reconcileKob(data:Dataset,totals:Map<string,Entry>){
 let count=0;
 for(const row of data.rows){
  for(const op of Object.keys(row.sapRequirements||{})){
   const plan=row.sapRequirements[op],entry=totals.get(key(op,row.material));
   if(!entry||entry.invalid||entry.net<=0||plan.actualConsumed!==0||plan.issues?.length)continue;
   if(entry.unit&&unitKey(row.unit)!==entry.unit)continue;
   // Never override MB51 reversals or double count issues.
   if(data.mb51Evidence?.[movementKey(row.material,op)])continue;
   plan.kobNet=entry.net;plan.kobDocs=entry.docs;count++;
  }
 }
 return count;
}
