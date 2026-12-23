/**
 * Consulta por part number no CHECK BOMS: um material em todas as OPs da BOM, com a
 * resposta "foi consumido?". Quem responde é o líquido da MB51 (261 − 262) sem o
 * depósito 1500, que é SCRAP; a KOB1 aparece ao lado para mostrar quando diverge.
 */
import type {AnaRecord} from './ana-check.ts';
import {anaReviewDescription,anaReviewQuantities} from './ana-review.ts';
import {mb51DepotKey} from './mb51-evidence.ts';

export type PartState='yes'|'partial'|'no'|'review'|'absent';
export const PART_STATE_LABEL:Record<PartState,string>={yes:'Sim',partial:'Parcial',no:'Não',review:'Conferir',absent:'Fora da OP'};
export type Part={material:string;description:string;unit:string;rows:AnaRecord[]};
/** `mb51` é o líquido inteiro; `used` tira o SCRAP do 1500 e é o que a tela compara com o previsto. */
export type PartOrder={op:string;state:PartState;required:number|null;mb51:number|null;used:number|null;kob1:number|null;planned:number|null;scrap:number;missing:number|null;note:string;documents:string[];row:AnaRecord|null};

const round=(value:number)=>Math.round(value*1e6)/1e6;
const fmt=(value:number)=>value.toLocaleString('pt-BR',{maximumFractionDigits:3});
const plain=(value:string)=>value.normalize('NFD').replace(/[\u0300-\u036f]/g,'').toLowerCase();
const compact=(value:string)=>plain(value).replace(/[-.\s]/g,'');

export function anaParts(rows:readonly AnaRecord[]):Part[]{
 const parts=new Map<string,Part>();
 for(const row of rows){
  const part=parts.get(row.material);
  if(part)part.rows.push(row);
  else parts.set(row.material,{material:row.material,description:anaReviewDescription(row),unit:row.portal?.unit||row.unit,rows:[row]});
 }
 return [...parts.values()].sort((a,b)=>a.material.localeCompare(b.material));
}
/** Código exato responde sozinho; senão, o começo do código, um trecho dele e, por fim, a descrição. */
export function findParts(parts:readonly Part[],query:string):Part[]{
 const code=compact(query),words=plain(query).split(/\s+/).filter(Boolean);
 if(code.length<3)return [];
 const exact=parts.filter(part=>compact(part.material)===code);
 if(exact.length)return exact;
 const rank=(part:Part)=>{const material=compact(part.material),text=plain(part.description);return material.startsWith(code)?0:material.includes(code)?1:words.every(word=>text.includes(word))?2:3;};
 return parts.map(part=>({part,rank:rank(part)})).filter(entry=>entry.rank<3).sort((a,b)=>a.rank-b.rank).map(entry=>entry.part);
}
function partOrder(op:string,row:AnaRecord|undefined):PartOrder{
 const base={op,required:null,mb51:null,used:null,kob1:null,planned:null,scrap:0,missing:null,note:'',documents:[],row:row||null};
 if(!row)return {...base,state:'absent',note:'A BOM e as fontes não trazem este material nesta OP.'};
 const portal=row.portal,mb51=portal?.consumed??null,planned=anaReviewQuantities(row).planned,required=portal?.inBom?portal.required:planned;
 const kob1=row.coverage==='missing_kob'||row.coverage==='missing_both'?null:row.actualSeen?row.actual:0;
 const evidence=portal?.mb51Evidence?.documents||[],scrap=mb51===null?0:round(evidence.filter(doc=>mb51DepotKey(doc.depot)==='1500').reduce((sum,doc)=>sum+(doc.quantity||0),0));
 const values={...base,required,mb51,used:mb51===null?null:round(mb51-scrap),kob1,planned,scrap,documents:[...new Set(evidence.map(doc=>doc.document).filter(Boolean))]},notes:string[]=[];
 // Sem MB51 para esta OP, só um consumo positivo na KOB1 permite dizer que sim.
 const net=mb51===null?kob1!==null&&kob1>0?kob1:null:round(mb51-scrap);
 if(net===null)return {...values,state:'review',note:portal?.issues.find(issue=>/MB51/.test(issue))||'Sem leitura da MB51 para esta OP.'};
 if(net<0)return {...values,state:'review',note:'Líquido negativo: há mais estorno do que consumo.'};
 const missing=required===null?null:Math.max(0,round(required-net)),extra=required===null?0:round(net-required);
 const state:PartState=net===0?required===0?'absent':'no':missing?'partial':'yes';
 if(mb51===null)notes.push('Pela KOB1; a MB51 lida não traz esta OP.');
 if(scrap>0)notes.push(net===0?`Só saiu SCRAP: ${fmt(scrap)} do depósito 1500.`:`Mais ${fmt(scrap)} de SCRAP do depósito 1500.`);
 if(net>0&&required===0)notes.push('Consumido sem previsão na BOM.');else if(net>0&&extra>0)notes.push(`${fmt(extra)} a mais que a BOM.`);
 if(mb51!==null&&kob1!==null&&round(kob1-mb51)!==0)notes.push(`KOB1 mostra ${fmt(kob1)}.`);
 return {...values,state,missing,note:notes.join(' ')};
}
/** Uma linha por OP da BOM, inclusive as que não têm o material. */
export function partOrders(part:Part,orders:readonly string[]):PartOrder[]{
 const byOp=new Map(part.rows.map(row=>[row.op,row]));
 return [...orders].sort((a,b)=>a.localeCompare(b)).map(op=>partOrder(op,byOp.get(op)));
}
export function partCounts(orders:readonly PartOrder[]):Record<PartState,number>{
 const counts:Record<PartState,number>={yes:0,partial:0,no:0,review:0,absent:0};
 for(const order of orders)counts[order.state]++;
 return counts;
}
export function partSheet(part:Part,orders:readonly PartOrder[],bom:string){
 return orders.map(order=>({BOM:bom,Material:part.material,Descrição:part.description,OP:order.op,'Consumido?':PART_STATE_LABEL[order.state],'Previsto BOM × OP':order.required,'Consumido MB51':order.used,'SCRAP (1500)':order.scrap||null,Falta:order.missing,
  'Consumido KOB1':order.kob1,'Previsto ZPP009':order.planned,UN:part.unit,'Documentos MB51':order.documents.join(' · '),Observação:order.note}));
}
