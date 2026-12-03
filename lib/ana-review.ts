import type {AnaRecord} from './ana-check.ts';

export type AnaReviewGroup='pending'|'extra'|'complete'|'review'|'neutral';
export type AnaReviewFilter=AnaReviewGroup|'scrap'|'all';
export type AnaReviewCounts=Record<AnaReviewGroup,number>;
export type AnaReviewOrder=AnaReviewCounts&{op:string;total:number;attention:number};
export const emptyAnaCounts=():AnaReviewCounts=>({pending:0,extra:0,complete:0,review:0,neutral:0});
const fmt=(value:number)=>value.toLocaleString('pt-BR',{maximumFractionDigits:3});

export function anaProductionConsumption(row:AnaRecord){
 return row.portal?.scrapProcess?.productionConsumption??row.actual;
}

/** The result compares production consumption against ZPP009. */
export function anaReviewGroup(row:AnaRecord):AnaReviewGroup{
 if(row.status==='incomplete'||row.status==='review'||row.difference===null)return 'review';
 if((anaProductionConsumption(row)??0)<0||(row.bom??0)<0)return 'review';
 if(row.difference===0)return 'complete';
 return row.difference<0?'pending':'extra';
}
export function anaReviewOutcome(row:AnaRecord){
 const group=anaReviewGroup(row);
 if(row.status==='incomplete')return {group,label:'Conferir extração',detail:row.coverage==='missing_both'?'Esta OP cadastrada não tem materiais na KOB1 nem na ZPP009 lidas.':row.coverage==='missing_kob'?'Esta OP não tem materiais na KOB1 lida.':'Esta OP não tem materiais na ZPP009 lida.'};
 if(row.status==='review'||row.difference===null)return {group,label:'Conferir dados',detail:row.issues.join(' · ')||'Quantidade ou unidade não permite concluir.'};
 const production=anaProductionConsumption(row);
 if((production??0)<0||(row.bom??0)<0)return {group,label:'Conferir estorno',detail:'Há quantidade líquida negativa nas fontes.'};
 if(group==='complete'&&row.portal?.scrapProcess?.quantity)return {group,label:'Scrap Process',detail:'O consumo de produção confere com a ZPP009 após descontar o Scrap Process identificado na MB51.'};
 if(group==='complete')return {group,label:'Quantidade confere',detail:'Consumido KOB1 igual ao previsto ZPP009.'};
 const quantity=fmt(Math.abs(row.difference));
 if(group==='pending')return {group,label:`Falta consumir ${quantity}`,detail:(production??0)===0?'Sem consumo líquido de produção.':'Consumo menor que o previsto.'};
 if((row.bom??0)===0)return {group,label:`${quantity} sem previsão`,detail:'Consumo de produção sem quantidade prevista na ZPP009.'};
 return {group,label:`${quantity} a mais`,detail:'Consumo maior que o previsto.'};
}

/** Auxiliary BOM/MB51 warnings stay available without recoloring the SAP comparison. */
export function anaAuxiliaryOutcome(row:AnaRecord):{label:string;detail:string}|null{
 if(row.portal){
  const p=row.portal;
  if(p.issues.length)return {label:!p.inBom?'Fora da BOM cadastrada':p.issues.some(issue=>issue.startsWith('UM básica não informada'))?'Conferir unidade MB51':'Conferir BOM / MB51',detail:p.issues.join(' · ')};
  if(p.zppDifference!==null&&p.zppDifference!==0)return {label:'BOM difere da ZPP009',detail:`ZPP009 − BOM cadastrada = ${fmt(p.zppDifference)}. Confira a revisão e a quantidade prevista.`};
  if(p.kobDifference!==null&&p.kobDifference!==0)return {label:'MB51 difere da KOB1',detail:`KOB1 − MB51 = ${fmt(p.kobDifference)}. Confira o período e a extração dos lançamentos.`};
 }
 return null;
}
function primaryMaterialFilter(row:AnaRecord){
 const group=anaReviewGroup(row);
 return group==='complete'&&row.portal?.scrapProcess?'scrap':group;
}
export function anaReviewCounts(rows:readonly AnaRecord[]){
 const counts={...emptyAnaCounts(),scrap:0};
 for(const row of rows){
  const filter=primaryMaterialFilter(row);
  counts[filter]++;
  // A material can have documented scrap and a separate production discrepancy.
  if(filter!=='scrap'&&row.portal?.scrapProcess)counts.scrap++;
 }
 return counts;
}
export function anaReviewOrders(rows:readonly AnaRecord[]){
 const orders=new Map<string,AnaReviewOrder>();
 for(const row of rows){let order=orders.get(row.op);if(!order){order={op:row.op,total:0,attention:0,...emptyAnaCounts()};orders.set(row.op,order);}order.total++;const group=anaReviewGroup(row);order[group]++;if(group==='pending'||group==='extra'||group==='review')order.attention++;}
 return [...orders.values()].sort((a,b)=>b.attention-a.attention||a.op.localeCompare(b.op));
}
export function anaReviewDescription(row:AnaRecord){
 const display=row.displayDescription;
 // Use the existing display reference by exact SAP code; keep the original export auditable.
 return display?.text&&display.text!=='Sem descrição'?display.text:row.description||'Sem descrição';
}
export function anaReviewQuantities(row:AnaRecord){
 return {
  planned:row.coverage==='missing_zpp'||row.coverage==='missing_both'?null:row.bomSeen?row.bom:0,
  consumed:row.coverage==='missing_kob'||row.coverage==='missing_both'?null:row.actualSeen?anaProductionConsumption(row):0,
  difference:row.coverage==='both'?row.difference:null,
 };
}
const searchText=(value:string)=>value.normalize('NFD').replace(/[\u0300-\u036f]/g,'').toLowerCase();
export function anaReviewMatches(row:AnaRecord,query:string){
 const q=searchText(query.trim());
 return !q||[row.op,row.material,row.description,anaReviewDescription(row)].some(value=>searchText(value).includes(q))
  ||(/^\d+$/.test(q)&&row.material.replace(/[-.\s]/g,'').includes(q));
}
export function anaReviewRows(rows:readonly AnaRecord[],filter:AnaReviewFilter,query='',includeNeutral=false){
 return rows.filter(row=>{
  if(!anaReviewMatches(row,query))return false;
  if(filter==='scrap')return !!row.portal?.scrapProcess;
  const group=primaryMaterialFilter(row);
  return filter==='all'?(includeNeutral||group!=='neutral'):group===filter;
 });
}
export function anaReviewDefaultFilter(counts:ReturnType<typeof anaReviewCounts>):AnaReviewFilter{
 return counts.pending?'pending':counts.extra?'extra':counts.review?'review':counts.complete?'complete':counts.scrap?'scrap':'all';
}
