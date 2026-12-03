import {normalize,number,type Dataset,type Row} from './materials.ts';
import {anaReader} from './ana-columns.ts';
import {orderKey,unitKey} from './mb51-evidence.ts';
import {consolidateBomRows} from './report.ts';
import {bomQuantityForOp} from './bom-quantity.ts';

const text=(value:unknown)=>String(value??'').trim();
const round=(value:number)=>Math.round(value*1e9)/1e9;
/** Only the documented numeric SAP display variant is folded. A-1 and A1 stay distinct. */
export const planningMaterialKey=(value:unknown)=>text(value).toUpperCase().replace(/^(\d+)\.0+$/,'$1').replace(/^(\d{8})-(\d{2})$/,'$1$2');
type Component={material:string;description:string;unit:string;quantity:number|null;actualInput?:number|null;issues:string[];lines:number};
export type SapPlan={orders:Map<string,Map<string,Component>>;orphanRows:number;productHeaders:number;readAt:string};
export type SapPlanningInfo={available:boolean;source:string;readAt:string;coveredOps:number;missingOps:string[];componentPairs:number;actualInputPairs?:number;addedPairs:number;quantityDifferences:number;templateOnlyPairs:number;orphanRows:number;error?:string};

/** ZPP009 BOM QTY belongs to its actual production order, never to every OP in a model. */
export function parseSapPlan(rows:Row[],readAt:string):SapPlan{
 const reader=anaReader(rows,'ZPP009'),grouped=normalize(reader.header('Ordem'))==='prono';
 const reportsActual=!!reader.header('Actual input of raw material');
 const signedNumber=(raw:unknown)=>{const value=text(raw);return number(typeof raw==='string'&&value.endsWith('-')?'-'+value.slice(0,-1):raw);};
 const orders=new Map<string,Map<string,Component>>();let current='',orphanRows=0,productHeaders=0;
 for(const row of rows){
  if(Object.values(row).every(value=>!text(value))){current='';continue;}
  const explicit=orderKey(reader.get(row,'Ordem')),material=text(reader.get(row,'Material'));
  if(/^(total|subtotal|grandtotal|overallresult|resultado)$/.test(normalize(explicit))){current='';continue;}
  if(explicit)current=/^\d{8,16}$/.test(explicit)?explicit:'';
  const op=explicit||(grouped?current:'');
  if(!/^\d{8,16}$/.test(op)){if(material)orphanRows++;continue;}
  const raw=reader.get(row,'BOM QTY'),rawText=text(raw);
  const quantity=number(typeof raw==='string'&&rawText.endsWith('-')?'-'+rawText.slice(0,-1):raw);
  if(grouped&&explicit&&quantity===0&&[reader.get(row,'Planning QTY'),reader.get(row,'Issued QTY')].some(value=>(number(value)??0)>0)){productHeaders++;continue;}
  if(!material)continue;
  const key=planningMaterialKey(material),unit=text(reader.get(row,'Unidade'));
  let list=orders.get(op);if(!list){list=new Map();orders.set(op,list);}
  let item=list.get(key);
  if(!item){item={material,description:text(reader.get(row,'Descrição')),unit,quantity:0,...(reportsActual?{actualInput:0}:{}),issues:[],lines:0};list.set(key,item);}
  item.lines++;
  if(quantity===null||quantity<0){item.quantity=null;if(!item.issues.includes('ZPP009: BOM QTY vazia, inválida ou negativa.'))item.issues.push('ZPP009: BOM QTY vazia, inválida ou negativa.');}
  else if(item.quantity!==null)item.quantity=round(item.quantity+quantity);
  if(reportsActual){
   const actual=signedNumber(reader.get(row,'Actual input of raw material'));
   if(actual===null){item.actualInput=null;if(!item.issues.includes('ZPP009: consumo atual vazio ou inválido.'))item.issues.push('ZPP009: consumo atual vazio ou inválido.');}
   else if(item.actualInput!==null)item.actualInput=round((item.actualInput||0)+actual);
  }
  if(unit&&item.unit&&unitKey(unit)!==unitKey(item.unit))item.issues.push('ZPP009: unidades diferentes no mesmo material/OP.');
  if(!item.unit&&unit)item.unit=unit;
 }
 return {orders,orphanRows,productHeaders,readAt};
}

/** Builds a live projection. Registered BOM rows, corrections and revision history are preserved. */
export function applySapPlan(base:Dataset,plan:SapPlan|null,error=''):Dataset{
 const registered=base.registeredBomRows||base.rows,ops=[...new Set((base.ops||[]).map(String))];
 const missingOps=ops.filter(op=>!plan?.orders.has(orderKey(op)));
 const info:SapPlanningInfo={available:!!plan,source:'ZPP009 · Google Sheets · BOM QTY por OP',readAt:plan?.readAt||'',coveredOps:ops.length-missingOps.length,missingOps,componentPairs:0,actualInputPairs:0,addedPairs:0,quantityDifferences:0,templateOnlyPairs:0,orphanRows:plan?.orphanRows||0,...(error?{error}:{})};
 if(!plan)return {...base,rows:registered.map(row=>({...row,sapPlanningRequired:true})),registeredBomRows:registered,sapPlanning:info};
 const template=consolidateBomRows(registered,[]),byMaterial=new Map<string,Row[]>(),out=new Map<string,Row>();
 for(const row of template){const key=planningMaterialKey(row.material),list=byMaterial.get(key)||[];list.push(row);byMaterial.set(key,list);}
 const add=(row:Row,op:string,component?:Component)=>{
  const key=JSON.stringify([planningMaterialKey(row.material),unitKey(row.unit)]);
  let result=out.get(key);
  if(!result){result={...row,consumption:{},applicableOps:[],sapRequirements:{},sapPlanningRequired:true,registeredBomLines:row.bomLines||0,consolidationIssue:'',bomConsolidationIssue:row.consolidationIssue||''};out.set(key,result);}
  if(!result.applicableOps.includes(op))result.applicableOps.push(op);
  if(component){
   const issues=[...component.issues];if(!text(row.unit))issues.push('Unidade do componente não informada na ZPP009 nem na BOM cadastrada.');
   // The report uses negative actual input for an issue and positive input
   // for a reversal. Keep the signed net; never turn a reversal into usage.
   const hasActual=Object.hasOwn(component,'actualInput');
   result.sapRequirements[op]={quantity:component.quantity,issues,sourceRows:component.lines,unitSource:component.unit?'ZPP009':'BOM cadastrada',...(hasActual?{actualConsumed:component.actualInput===null?null:(round(-component.actualInput!)||0)}:{})};
   if(hasActual)info.actualInputPairs=(info.actualInputPairs||0)+1;
  }
 };
 for(const op of ops){
  const components=plan.orders.get(orderKey(op));
  if(!components){for(const row of template)if(!Array.isArray(row.applicableOps)||row.applicableOps.includes(op))add(row,op);continue;}
  const expected=new Set<string>();
  for(const [material,component] of components){
   const candidates=(byMaterial.get(material)||[]).filter(row=>!Array.isArray(row.applicableOps)||row.applicableOps.includes(op));
   const exact=component.unit?candidates.filter(row=>unitKey(row.unit)===unitKey(component.unit)):candidates;
   const match=exact.length===1?exact[0]:undefined;
   const known=candidates[0];
   const row=match||{id:'sap:'+material,material:known?.material||component.material,description:known?.description||component.description,unit:component.unit||'',classification:known?.classification||'',required:null,item:'ZPP009',bomLines:0};
   info.componentPairs++;if(!match)info.addedPairs++;else if(bomQuantityForOp(match,op)!==component.quantity)info.quantityDifferences++;
   expected.add(material);add(row,op,component);
  }
  info.templateOnlyPairs+=template.filter(row=>(!Array.isArray(row.applicableOps)||row.applicableOps.includes(op))&&!expected.has(planningMaterialKey(row.material))).length;
 }
 return {...base,rows:[...out.values()],registeredBomRows:registered,sapPlanning:info};
}

