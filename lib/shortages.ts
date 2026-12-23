import {normalize,type Dataset,type Row} from './materials.ts';
import {consolidateBomRows} from './report.ts';
import {rowAppliesToOp} from './op-items.ts';
import {applyBomQuantity} from './bom-quantity.ts';
import {convertScrap,applyScrapConsumption,indexScrap} from './scrap.ts';
import {manualCheckKey} from './warehouse.ts';
import type {OpStatuses} from './op-status.ts';
import {productionDepot} from './production-depots.ts';
import {movementKey,unitKey,orderKey} from './mb51-evidence.ts';
import {planningMaterialKey} from './sap-planning.ts';

const canonical=(value:unknown)=>normalize(String(value??'').trim().replace(/\.0+$/,''));
const key=(row:Row)=>JSON.stringify([canonical(row.material),unitKey(row.unit)]);
const round=(value:number)=>Math.round(value*1e9)/1e9;

/** Fill only absent component units from an unambiguous BR02 material master
 * reference in the loaded MB52. Balances never change planned/consumed QTY. */
function withStockUnits(rows:Row[],sources:(Dataset|null)[]):Row[]{
 const references=new Map<string,Map<string,{unit:string;description:string;depots:Set<string>}>>();
 for(const source of sources){
  if(!source||!['7000','7001','2000'].includes(source.id))continue;
  for(const row of source.rows){
   if(canonical(row.center)!=='br02'||row.depot&&canonical(row.depot)!==canonical(source.id))continue;
   const material=planningMaterialKey(row.material),unit=unitKey(row.unit);if(!material||!unit)continue;
   let units=references.get(material);if(!units){units=new Map();references.set(material,units);}
   let ref=units.get(unit);if(!ref){ref={unit:row.unit,description:row.description||'',depots:new Set()};units.set(unit,ref);}
   ref.depots.add(source.id);
  }
 }
 return rows.map(row=>{
  if(unitKey(row.unit)||!row.sapRequirements)return row;
  const refs=references.get(planningMaterialKey(row.material));if(refs?.size!==1)return row;
  const ref=refs.values().next().value!;
  const unitSource=`MB52 · BR02 · ${[...ref.depots].sort().join(' / ')}`;
  return {...row,unit:ref.unit,description:ref.description||row.description,sapRequirements:Object.fromEntries(Object.entries(row.sapRequirements).map(([op,value])=>{
   const entry=value as Row;
   return [op,{...entry,unitSource,issues:(entry.issues||[]).filter((issue:string)=>issue!=='Unidade do componente não informada na ZPP009 nem na BOM cadastrada.')}];
  }))};
 });
}

function stockIndex(data:Dataset|null,depot:string){
 const sums=new Map<string,number|null>(),materials=new Set<string>();
 for(const row of data?.rows||[]){
  if(row.depot&&canonical(row.depot)!==canonical(depot))continue;
  if(row.center&&canonical(row.center)!==canonical('BR02'))continue;
  const material=canonical(row.material);if(!material)continue;
  materials.add(material);
  const k=key(row),previous=sums.get(k);
  sums.set(k,previous===null||!canonical(row.unit)||typeof row.quantity!=='number'||!Number.isFinite(row.quantity)
   ?null:round((previous||0)+row.quantity));
 }
 return (row:Row):number|null=>{
  if(!data?.rows.length||(data.id&&data.id!==depot)||!canonical(row.unit))return null;
  const k=key(row),material=canonical(row.material);
  return sums.has(k)?sums.get(k)!:materials.has(material)?null:0;
 };
}

export function shortageReport(data:Dataset,stock7000:Dataset|null,stock1500:Dataset|null,stock2000:Dataset|null=null,stock7001:Dataset|null=null,mb51Only=false){
 // Ignore stale SAP planning projections and rebuild consumption from MB51
 // evidence if a caller passes a previously projected dataset.
 if(mb51Only){
  const projected=!!data.sapPlanning;
  const rows=(projected?(data.registeredBomRows||[]):data.rows).map(({sapRequirements,sapPlanningRequired,sapPlanningIssue,sapUnitSource,requiredSource,...row})=>({
   ...row,...(projected?{consumption:Object.fromEntries((data.ops||[]).map(op=>{
    const ev=data.mb51Evidence?.[movementKey(row.material,op)];
    return [op,!data.mb51Evidence||ev?.issue?null:ev?.net??0];
   }))}:{})
  }));
  data={...data,rows,sapPlanning:undefined,scrap:undefined};
 }
 const depot=productionDepot(data);
 const balance7000=stockIndex(stock7000,'7000'),balance7001=stockIndex(stock7001,'7001'),balance2000=stockIndex(stock2000,'2000'),other=stockIndex(stock1500,'1500');
 const balanceProduction=depot==='7001'?balance7001:balance7000;
 const scrapRecords=convertScrap(data.scrap||[]);
 const scrapIndex=indexScrap(scrapRecords);
 const result:Row[]=[],completed:Row[]=[],sapPending:Row[]=[],reviewRows:Row[]=[],allRows:Row[]=[];
 const ops=[...new Set((data.ops||[]).map(String))];
 const strictSap=!!data.sapPlanning;
 const missingPlans=new Set(data.sapPlanning?.missingOps||[]);
 let unknown=0;const unknownByOp:Record<string,number>={};
 // An order with one material in a large BOM is not proof that the entire
 // movement history was exported. In particular, a Sheets extract filtered
 // by material must not convert hundreds of unseen components into shortages.
 // This is a conservative warning, not a claim that every sparse export is wrong.
 const postedByOp=new Map<string,Set<string>>();
 if(mb51Only)for(const evidence of Object.values(data.mb51Evidence||{})){
  if(!evidence.count)continue;
  const op=orderKey(evidence.op),materials=postedByOp.get(op)||new Set<string>();
  materials.add(canonical(evidence.material));postedByOp.set(op,materials);
 }
 const sparseMb51Orders=mb51Only?ops.filter(op=>{
  const fromSheet=data.mb51SourceByOp?.[op]?.source==='Google Sheets';
  if(!fromSheet||data.mb51OrderCoverage?.[op]===0)return false;
  const posted=postedByOp.get(orderKey(op))?.size||0;
  const expected=new Set(data.rows.filter(row=>rowAppliesToOp(row,op)&&Number(row.required)>0).map(row=>canonical(row.material))).size;
  return expected>=20&&posted<=1;
 }):[];
 const sparseOrders=new Set(sparseMb51Orders);
 const readOps=new Set(data.mb51ReadOps||[]),unread=(op:string)=>data.mb51OrderCoverage?.[op]===0&&!readOps.has(op);

 // Consolidate the BOM once for all OPs. The previous implementation called
 // orderReport (and therefore rebuilt every material/unit group) once per OP,
 // which multiplied the cost of a large BOM by the number of orders.
 const consolidated=mb51Only?[]:consolidateBomRows(strictSap?withStockUnits(data.rows,[stock7000,stock7001,stock2000]):data.rows,ops);

 // Compare the actual BOM and consumption independently of COOIS status.
 for(const op of ops)for(const base of (mb51Only?consolidateBomRows(data.rows.filter(row=>rowAppliesToOp(row,op)).map(row=>({...row,applicableOps:undefined})),[op]):consolidated)){
  const row=applyBomQuantity(base,op);
  if(!rowAppliesToOp(row,op))continue;
  const missingPlan=strictSap&&(!data.sapPlanning?.available||missingPlans.has(op));
  const evidence=data.mb51Evidence?.[movementKey(row.material,op)];
  const planned=row.sapRequirements?.[op];
  const usesZppActual=strictSap&&!!planned&&Object.hasOwn(planned,'actualConsumed');
  const mb51UnitMissing=!!evidence&&evidence.count>0&&(!evidence.units.length||evidence.units.some(unit=>!unitKey(unit))||evidence.documents.some(document=>!unitKey(document.unit)));
  const missingUnit=strictSap&&!usesZppActual&&mb51UnitMissing;
  const consumed=row.consumption?.[op];
  const mb51Known=!unread(op)&&typeof consumed==='number'&&Number.isFinite(consumed);
  // The ZPP009 tab is pasted by hand, so its Actual input is frozen at that
  // moment, while the MB51 is re-extracted from SAP. A posting made after the
  // paste must still close the item. MB51 only overrides a lower, valid
  // (non-negative) ZPP009 figure, and only without evidence issues, with no
  // stated unit that differs from the component's and a non-negative net.
  const zppConsumed=usesZppActual?planned.actualConsumed:null;
  const zppKnown=typeof zppConsumed==='number'&&Number.isFinite(zppConsumed);
  const rowUnit=unitKey(row.unit);
  // MB51 "Quantidade" is always in the base unit (UM básica), so a document
  // without the UM column still counts. Only a stated unit that differs from
  // the component's unit blocks it (the join already flags those as issues).
  const mb51Confirmed=mb51Known&&!!evidence&&evidence.count>0&&!evidence.issue&&evidence.units.every(unit=>!unitKey(unit)||!rowUnit||unitKey(unit)===rowUnit)&&(consumed as number)>=0;
  const mb51AheadOfZpp=usesZppActual&&zppKnown&&zppConsumed>=0&&mb51Confirmed&&round((consumed as number)-zppConsumed)>0;
  const useKob=usesZppActual&&zppConsumed===0&&!evidence&&Number.isFinite(planned.kobNet)&&planned.kobNet>0;
  const selectedConsumed=useKob?planned.kobNet:usesZppActual?(mb51AheadOfZpp?consumed:zppConsumed):consumed;
  const missingOrder=!usesZppActual&&unread(op);
  const known=!missingOrder&&typeof selectedConsumed==='number'&&Number.isFinite(selectedConsumed);
  const valid=typeof row.required==='number'&&Number.isFinite(row.required)&&row.required>=0;
  const linePending=known&&valid&&!row.consolidationIssue
   ?Math.max(0,round(row.required-(selectedConsumed as number))):null;
  const reportStatus=row.consolidationIssue||!known||!valid?'Dados para conferir':
   selectedConsumed!<0?'Estorno · conferir':linePending!>0?'Pendente de conferência':
   selectedConsumed!>row.required?'Consumo acima da BOM':'Previsto atendido';
  const sapSourceMismatch=usesZppActual&&zppKnown&&mb51Known&&round(consumed-zppConsumed)!==0;
  const source=useKob?'KOB1':usesZppActual&&!mb51AheadOfZpp?'ZPP009':'MB51';
  const reportRow={...row,op,kobDocs:useKob?planned.kobDocs:undefined,consumed:mb51Known?consumed:null,sapConsumed:known?selectedConsumed:null,zppConsumed:usesZppActual?(zppKnown?zppConsumed:null):undefined,usesZppActual,mb51AheadOfZpp,mb51UnitMissing,sapSourceMismatch,pending:linePending,reportStatus,completionSource:source,stockDepot:depot,sProduction:balanceProduction(row),s7000:balance7000(row),s7001:balance7001(row)};
  // A SCRAP PROCESS is a consumed piece for this Material + OP.  Apply it
  // before classifying the line so a duplicated scrap movement can close the
  // BOM item instead of becoming a false "conferir" or Warehouse request.
  const scrapRow:Row=mb51Only?{...reportRow,consumedWithScrap:known?selectedConsumed:null,scrapAdjustment:0,scrapQuantity:null,scrapStatus:'none',consumptionSource:'MB51 · 261 − 262'}:applyScrapConsumption(reportRow,scrapRecords,scrapIndex);
  // A native ZPP009 component reports its own signed actual consumption.
  // MB51 without complete evidence cannot close that component; a complete
  // MB51 that is ahead of the pasted ZPP009 can (see mb51AheadOfZpp).
  // Without this field, retain the existing MB51 rule.
  const rowWithScrap=strictSap?{...scrapRow,consumedWithScrap:known?selectedConsumed:null,pending:linePending,scrapAdjustment:0,consumptionSource:useKob?'KOB1 · consumo líquido':source==='ZPP009'?'ZPP009 · Actual input of raw material':mb51AheadOfZpp?'MB51 · 261 − 262 (à frente da ZPP009)':'MB51 · 261 − 262'}:scrapRow;
  // Consumption above the BOM is not a physical shortage. It is common when
  // SAP has a scrap/process posting or the BOM carries a smaller quantity.
  // Keep the excess visible as a warning, but classify the item as attended
  // (green), not as a false "Conferir dados" row.
  const overage=typeof rowWithScrap.required==='number'&&typeof rowWithScrap.consumedWithScrap==='number'&&rowWithScrap.consumedWithScrap>rowWithScrap.required;
  const sparsePending=sparseOrders.has(op)&&linePending!==null&&linePending>0;
  const dataIssue=sparsePending||(mb51Only&&!!evidence?.issue)||missingPlan||missingUnit||!!row.sapPlanningIssue||missingOrder||!!rowWithScrap.consolidationIssue||rowWithScrap.pending===null||(!usesZppActual&&rowWithScrap.consumed<0)||rowWithScrap.consumedWithScrap<0;
  if(dataIssue){
   unknown++;unknownByOp[op]=(unknownByOp[op]||0)+1;
   const action=(sparsePending?'MB51 do Google Sheets possivelmente filtrada: somente um material (ou nenhum) foi localizado nesta OP. Importe a MB51 completa do SAP, sem filtro de material e com todo o período da OP. A pendência não está confirmada.':'')||(mb51Only&&evidence?.issue)|| (missingPlan?(data.sapPlanning?.error||'OP sem componentes na ZPP009 lida. A BOM cadastrada não confirma a previsão SAP desta ordem.'):missingUnit?'MB51 sem UM básica neste material/OP. O líquido está disponível para conferência, mas a unidade precisa ser confirmada.':row.sapPlanningIssue||'')||(missingOrder?'OP sem movimentos 261/262 na MB51 recebida. Confira o período e a extração completa; não é uma falta confirmada.':'')||rowWithScrap.consolidationIssue||
    (rowWithScrap.consumedWithScrap<0?`Consumo líquido negativo — confira os estornos ${usesZppActual?'na ZPP009':'262'}.`:
     'Sem cálculo confiável — confira BOM e movimentos da MB51.');
   const review={...rowWithScrap,...(sparsePending&&!evidence?{consumed:null,sapConsumed:null,consumedWithScrap:null}:{}),pending:null,consumptionCoverage:sparsePending?'partial_extract':missingOrder?'missing_order':'review',s7000:balance7000(row),s2000:balance2000(row),s1500:other(row),available:null,covered:null,transferable2000:null,uncoveredBoth:null,request:null,stockSituation:'check_stock',completion:'review',action};
   reviewRows.push(review);allRows.push(review);continue;
  }
  if(rowWithScrap.pending<=0){
   const done={...rowWithScrap,s7000:balance7000(row),s2000:balance2000(row),s1500:other(row),available:null,covered:0,transferable2000:0,uncoveredBoth:0,stockSituation:'none',request:0,completion:'complete',overage,action:overage?`Atendido; o consumo SAP está acima da previsão (${rowWithScrap.consumedWithScrap} > ${rowWithScrap.required}). Não pedir saldo.`:mb51AheadOfZpp?`MB51 (261 − 262) confirma 100% concluído do previsto na ZPP009 desta OP. A ZPP009 colada ainda mostra ${zppConsumed} de consumo: foi extraída antes destes lançamentos. Não pedir saldo.`:`${source}${!strictSap&&rowWithScrap.scrapQuantity!==null?' + SCRAP':''} confirma 100% concluído do previsto ${strictSap?'na ZPP009 desta OP':'na BOM'}. Não pedir saldo.`};
   completed.push(done);allRows.push(done);continue;
  }
  const classification=String(rowWithScrap.classification||'').trim().toUpperCase();
  // Confirm that the item belongs to the A/B/C scope before recommending a
  // transfer. All confirmed classes use the same 7000-first stock rule.
  if(!mb51Only&&!['A','B','C'].includes(classification)&&row.requiredSource!=='ZPP009'){
   unknown++;unknownByOp[op]=(unknownByOp[op]||0)+1;
   const review={...rowWithScrap,s7000:balance7000(row),s1500:other(row),s2000:balance2000(row),available:null,covered:null,transferable2000:null,uncoveredBoth:null,request:null,stockSituation:'check_stock',completion:'review',completionSource:'BOM',action:'Classe A, B ou C ausente na BOM — confira antes de solicitar ao Warehouse.'};
   reviewRows.push(review);allRows.push(review);continue;
  }
  // All classes consult production 7000 first. Stock still held at 2000
  // requires a transfer; it must never be described as already in production.
  const s7000=balance7000(row),sProduction=balanceProduction(row),s2000=balance2000(row),s1500=other(row);
  const available=sProduction===null?null:Math.max(0,sProduction);
  const available2000=s2000===null?null:Math.max(0,s2000);
  const covered=available===null?null:Math.min(available,rowWithScrap.pending);
  const request=covered===null?null:round(rowWithScrap.pending-covered);
  // Unknown 2000 cannot block a decision already covered by known 7000.
  const transferable2000=request===0?0:request===null||available2000===null?null:Math.min(request,available2000);
  const uncoveredBoth=request===0?0:request===null||transferable2000===null?null:round(request-transferable2000);
  const stockSituation=request===0?'covered_7000':request===null||uncoveredBoth===null?'check_stock':uncoveredBoth>0?'short_both':'transfer_2000';
  const quantity=(value:number)=>value.toLocaleString('pt-BR',{maximumFractionDigits:3})+' '+row.unit;
  const action=request===null
   ?`Saldo ${depot} não confirmado. Confira a leitura antes de definir uma solicitação ao 2000.`
   :request===0
    ?`Tem saldo no ${depot}. Não precisa solicitar ao 2000. Falta conferir/apontar o consumo no SAP.`
    :available2000===null
     ?`O ${depot} não cobre ${quantity(request)}. Confira o saldo 2000 antes de solicitar a transferência.`
     :uncoveredBoth===0
      ?`Solicitar transferência de ${quantity(request)} do 2000 para o ${depot}. O 2000 tem saldo para essa quantidade.`
      :`O ${depot} não cobre ${quantity(request)}. O 2000 permite transferir ${quantity(transferable2000!)}; ainda faltam ${quantity(uncoveredBoth!)} nos dois depósitos. Verificar reposição com o Warehouse.`;
  const pending={...rowWithScrap,s7000,sProduction,s2000,s1500,coverageBalance:sProduction,stockDepot:depot,available,available2000,covered,request,transferable2000,uncoveredBoth,stockSituation,completion:'pending',action};
  result.push(pending);allRows.push(pending);
 }
 const rows=result,completedRows=completed,sapPendingRows=sapPending,reviewRowsDecorated=reviewRows,allRowsDecorated=allRows;
 const scrapRows=allRowsDecorated.filter(row=>row.scrapStatus&&row.scrapStatus!=='none');
 return {rows,completed:completedRows,sapPending:sapPendingRows,reviewRows:reviewRowsDecorated,allRows:allRowsDecorated,scrapRows,scrapRecords,unknown,unknownByOp,sparseMb51Orders,orderStatus:{}};
}

/** OPs lidas pelo robô sem nenhum movimento: o consumo é zero, com prova. */
export const unstartedOps=(data:Dataset)=>(data.mb51ReadOps||[]).filter(op=>data.mb51OrderCoverage?.[op]===0);
/**
 * OP sem consumo nenhum e ainda "Não iniciada": falta tudo porque ela não começou, e isso
 * não é diferença. Sai das listas e do pedido ao Warehouse; continua em Todos os materiais.
 */
export function holdUnstarted<T extends {rows:Row[];allRows:Row[]}>(report:T,data:Dataset,statuses:OpStatuses={}):T&{unstarted:string[]}{
 const held=new Set(unstartedOps(data).filter(op=>(statuses[op]?.status||'not_started')==='not_started'));
 if(!held.size)return {...report,unstarted:[]};
 const out=(row:Row)=>row.completion==='pending'&&held.has(String(row.op));
 return {...report,unstarted:[...held].sort(),rows:report.rows.filter(row=>!out(row)),
  allRows:report.allRows.map(row=>out(row)?{...row,completion:'not_started',stockSituation:'not_started',request:0,transferable2000:0,uncoveredBoth:0,action:'OP ainda não começou: nenhum consumo na MB51 lida pelo robô.'}:row)};
}

/** Item OK: marcado pelo ADM ou de uma OP concluída pela equipe. Ele continua na lista
 * (a diferença SAP fica registrada para auditoria), mas conta como atendido nos
 * percentuais e não pede material ao 2000 nem entra na Warehouse. */
export type OkMark='manual'|'op';
export function markOkRows<T extends {rows:Row[];reviewRows:Row[];allRows:Row[]}>(report:T,checks:Record<string,boolean>={},statuses:OpStatuses={}):T{
 const closed=new Set(Object.entries(statuses).filter(([,value])=>value?.status==='complete').map(([op])=>op));
 if(!closed.size&&!Object.values(checks).some(Boolean))return report;
 const marked=new Map<Row,Row>();
 const mark=(row:Row):Row=>{
  if(row.completion==='complete')return row;
  const ok:OkMark|null=closed.has(String(row.op))?'op':checks[manualCheckKey(row)]?'manual':null;
  if(!ok)return row;
  let out=marked.get(row);
  if(!out){out={...row,okMark:ok,stockSituation:'ok_marked',request:0,transferable2000:0,uncoveredBoth:0};marked.set(row,out);}
  return out;
 };
 return {...report,rows:report.rows.map(mark),reviewRows:report.reviewRows.map(mark),allRows:report.allRows.map(mark)};
}





