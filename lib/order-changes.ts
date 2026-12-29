/** O que uma MB51 nova mudou em cada OP, item por item. As linhas são as mesmas do BOM × OP. */
import type {Row} from './materials.ts';
import type {OpStatus,OpStatuses} from './op-status.ts';
import {itemState} from './order-situation.ts';
import {manualCheckKey} from './warehouse.ts';

type Item={material:string;description:string;unit:string;consumed:number;pending:number|null};
export type OrderPhoto={status:OpStatus;total:number;done:number;missing:number;items:Map<string,Item>};
export type ItemChange={material:string;description:string;unit:string;before:number;after:number;/** Falta depois da MB51 nova; null quando a conta não é confiável. */pending:number|null};
export type OrderChange={op:string;bom:string;from:OpStatus;to:OpStatus;reason:string;total:number;doneBefore:number;done:number;missing:number;items:ItemChange[]};

export function photograph(rows:readonly Row[],ops:readonly string[],statuses:OpStatuses,checks:Record<string,boolean>={}):Map<string,OrderPhoto>{
  const photos=new Map<string,OrderPhoto>(ops.map(op=>[String(op),{status:statuses[op]?.status||'not_started',total:0,done:0,missing:0,items:new Map()}]));
  for(const row of rows){
    const photo=photos.get(String(row.op??'').trim()),state=photo&&itemState(row);
    if(!photo||!state)continue;
    photo.total++;
    if(state==='ok'||checks[manualCheckKey(row)])photo.done++;else if(state==='missing')photo.missing++;
    const consumed=row.consumedWithScrap??row.consumed;
    photo.items.set(row.material+'|'+row.unit,{material:String(row.material??''),description:String(row.description??''),unit:String(row.unit??''),consumed:typeof consumed==='number'?consumed:0,pending:state==='review'?null:row.pending});
  }
  return photos;
}
const same=(a:number,b:number)=>Math.abs(a-b)<1e-6;
/** `reasons`: o motivo que o site gravou para cada OP que mudou de cor. */
export function orderChanges(bom:string,before:ReadonlyMap<string,OrderPhoto>,after:ReadonlyMap<string,OrderPhoto>,reasons:ReadonlyMap<string,string>):OrderChange[]{
  return [...after].map(([op,now])=>{
    const old=before.get(op),items:ItemChange[]=[];
    for(const [key,item] of now.items){
      const previous=old?.items.get(key)?.consumed??0;
      if(!same(previous,item.consumed))items.push({material:item.material,description:item.description,unit:item.unit,before:previous,after:item.consumed,pending:item.pending});
    }
    return {op,bom,from:old?.status||'not_started',to:now.status,reason:reasons.get(op)||'',total:now.total,doneBefore:old?.done||0,done:now.done,missing:now.missing,items:items.sort((a,b)=>a.material.localeCompare(b.material))};
  });
}
/** Mudou de cor, mudou só nos itens, ou ficou igual. `kept`: a cor não acompanha a MB51 porque a regra do site não deixou. */
export function sortChanges(changes:readonly OrderChange[]){
  const status=changes.filter(change=>change.from!==change.to),items=changes.filter(change=>change.from===change.to&&change.items.length),same=changes.filter(change=>change.from===change.to&&!change.items.length);
  const kept=changes.filter(change=>change.from===change.to&&change.total>0&&(change.to==='complete'?change.missing>0:change.to==='waiting'&&change.done===change.total));
  return {status,items,same,kept};
}
