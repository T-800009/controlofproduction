import {buildIndependentCheck} from './ana-independent.ts';
import {anaReader} from './ana-columns.ts';
import {anaNumber,type AnaBomContext,type AnaCoverage,type AnaRecord,type AnaSummary} from './ana-check.ts';
import {matchAnaScrapProcess} from './ana-scrap-process.ts';
import {type Dataset,type Row,partNumber} from './materials.ts';
import {orderReport} from './report.ts';
import {addFixedBomItems} from './bom-additions.ts';
import {materialDescription} from './material-description.ts';
import {orderKey,unitKey,movementKey,sapKey,type MovementEvidence} from './mb51-evidence.ts';

const round=(n:number)=>Math.round(n*1e9)/1e9;
/** Only a numeric SAP formatting variant is an alias. Alphanumeric IDs keep punctuation. */
export function anaBomMaterial(value:unknown){
 const raw=String(value??'').replace(/\s+/g,'').toUpperCase();
 return /^\d{8}[-.]?\d{2}$/.test(raw)?raw.replace(/[-.]/g,''):partNumber(raw);
}
const pair=(op:unknown,material:unknown)=>JSON.stringify([orderKey(op),anaBomMaterial(material)]);
const coverage=(kob:number,zpp:number):AnaCoverage=>kob&&zpp?'both':kob?'missing_zpp':zpp?'missing_kob':'missing_both';
export type AnaBomScope={id:string;name:string;revision:string;version:string;updatedAt:string;mb51ReadAt:string;mb51Source:string;orders:number;excludedOrders:number;kobOrders:number;zppOrders:number;mb51Orders:number;missingBoth:number;outsideBom:number;reviewRequired:boolean};
export type AnaBomSummary=AnaSummary&{bomScope:AnaBomScope};

function emptyRecord(op:string,material:string,c:AnaCoverage):AnaRecord{
 return {id:JSON.stringify([op,material]),op,material,description:'',unit:'',costClass:'',actual:null,bom:null,difference:null,price:null,differenceValue:null,priceSource:null,priceCurrency:null,priceEstimated:false,priceMethod:'',priceNote:'',priceAmount:null,priceQuantity:null,cooisStatus:'',cooisReported:false,cooisConfirmation:'',displayDescription:materialDescription(material,''),completed:false,status:'incomplete',statusLabel:'Base incompleta',coverage:c,actualSeen:false,bomSeen:false,issues:[]};
}

/** Reconcile SAP by OP/material, then identify any Scrap Process postings using the MB51. */
export function buildAnaBomCheck(kob:Row[],zpp:Row[],base:Dataset,synced:Dataset|null):AnaBomSummary{
 const codes=new Map<string,string>();
 for(const row of base.rows)codes.set(anaBomMaterial(row.material),partNumber(row.material));
 function align(rows:Row[],source:'KOB1'|'ZPP009'){
  const reader=anaReader(rows,source),header=reader.header('Material');
  return header?rows.map(row=>{
   const raw=reader.get(row,'Material'),key=anaBomMaterial(raw);
   return key?{...row,[header]:codes.get(key)||key}:row;
  }):rows;
 }
 return linkAnaBom(buildIndependentCheck(align(kob,'KOB1'),align(zpp,'ZPP009')),base,synced);
}

export function linkAnaBom(summary:AnaSummary,base:Dataset,synced:Dataset|null):AnaBomSummary{
 if(!base.id.startsWith('consumo:')||!base.rows.length||!base.ops?.length)throw Error('Escolha uma BOM com materiais e OPs cadastrados no BOM × OP.');
 if(synced&&synced.id!==base.id)throw Error('A leitura MB51 pertence a outra BOM. Atualize novamente.');
 const ops=[...new Set(base.ops.map(orderKey))],allowed=new Set(ops);
 const sourceCoverage=new Map(summary.orderCoverage.map(row=>[orderKey(row.op),row]));
 const rows=new Map<string,AnaRecord>();
 const expected=new Map<string,{row:Row;required:number|null;issues:string[]}>();
 const evidence=new Map<string,MovementEvidence>();
 const source=addFixedBomItems(base.rows,base.ops);
 // Detect collisions that the existing BOM×OP movement index cannot distinguish.
 const movementAliases=new Map<string,Set<string>>();
 function recordMovementAlias(material:unknown){
  const key=sapKey(material),aliases=movementAliases.get(key)||new Set<string>();
  aliases.add(anaBomMaterial(material));movementAliases.set(key,aliases);
 }
 for(const row of source)recordMovementAlias(row.material);
 for(const row of summary.rows){
  if(!allowed.has(orderKey(row.op)))continue;
  recordMovementAlias(row.material);
  rows.set(pair(row.op,row.material),{...row,op:orderKey(row.op),issues:[...row.issues]});
 }
 for(const [index,op] of ops.entries()){
  const originalOp=base.ops.find(value=>orderKey(value)===op)||base.ops[index];
  for(const row of orderReport(source,originalOp)){
   const key=pair(op,row.material),previous=expected.get(key);
   const required=anaNumber(row.required);
   const issues=previous?.issues||[];
   // Registered consumption cells can be old. Only the freshly read MB51 is used below.
   if(row.consolidationIssue&&!/consumo da MB51 diverge/.test(row.consolidationIssue)&&!issues.includes(row.consolidationIssue))issues.push(row.consolidationIssue);
   if(required===null&&!issues.includes('Quantidade da BOM cadastrada não confirmada.'))issues.push('Quantidade da BOM cadastrada não confirmada.');
   if(previous&&unitKey(previous.row.unit)!==unitKey(row.unit))issues.push('Unidades diferentes na BOM cadastrada.');
   expected.set(key,{row,required:previous?(previous.required===null||required===null?null:round(previous.required+required)):required,issues});
   if(!rows.has(key)){
    const c=sourceCoverage.get(op);
    rows.set(key,emptyRecord(op,partNumber(row.material),coverage(c?.kobMaterials||0,c?.zppMaterials||0)));
   }
  }
 }
 for(const ev of Object.values(synced?.mb51Evidence||{})){
  const op=orderKey(ev.op);if(!allowed.has(op)||!ev.material)continue;
  const key=pair(op,ev.material);evidence.set(key,ev);
  if(!rows.has(key)){
   const c=sourceCoverage.get(op);
   rows.set(key,emptyRecord(op,partNumber(ev.material),coverage(c?.kobMaterials||0,c?.zppMaterials||0)));
  }
 }
 const orderCoverage=ops.map(op=>{
  const c=sourceCoverage.get(op);
  return {op,kobMaterials:c?.kobMaterials||0,zppMaterials:c?.zppMaterials||0,coverage:coverage(c?.kobMaterials||0,c?.zppMaterials||0)};
 });
 const coverageMap=new Map(orderCoverage.map(row=>[row.op,row]));
 const mb51Coverage=new Map(Object.entries(synced?.mb51OrderCoverage||{}).map(([op,count])=>[orderKey(op),count]));
 // OP consultada pelo robô e sem movimento: consumo zero confirmado.
 const readOps=new Set((synced?.mb51ReadOps||[]).map(orderKey));
 const linked=[...rows.entries()].map(([key,row])=>{
  const exp=expected.get(key),ev=evidence.get(key),c=coverageMap.get(row.op)!;
  const issues=exp?[...exp.issues]:['Material fora da BOM cadastrada para esta OP.'];
  const unit=String(exp?.row.unit||row.unit||ev?.units[0]||'').trim();
  if(exp&&row.unit&&row.unit.split(' / ').some(value=>unitKey(value)!==unitKey(unit)))issues.push('Unidade KOB1/ZPP009 diferente da BOM cadastrada.');
  const sourceUnitCompatible=!issues.some(value=>/unidade|unidades|colidem/i.test(value));
  const mb51Known=Boolean(synced&&((mb51Coverage.get(row.op)||0)>0||readOps.has(orderKey(row.op))));
  let consumed:number|null=null,mb51UnitConfirmed=false;
  if(!synced)issues.push('Consumo MB51 não foi atualizado nesta conferência.');
  else if(!mb51Known)issues.push('OP sem movimentos 261/262 na MB51 lida. Confira a extração.');
  else if(ev){
   if(ev.issue)issues.push(ev.issue);
   else if(!ev.units.length){consumed=ev.net;issues.push('UM básica não informada na MB51. Quantidade líquida exibida para conferência; comparação de unidade não confirmada.');}
   else if(!unit||ev.units.some(value=>unitKey(value)!==unitKey(unit)))issues.push('Unidade MB51 diferente da BOM.');
   else {consumed=ev.net;mb51UnitConfirmed=true;}
  }else {consumed=0;mb51UnitConfirmed=mb51Known&&!!unit;}
  const ambiguousMaterial=(movementAliases.get(sapKey(row.material))?.size||0)>1;
  if(ambiguousMaterial){consumed=null;issues.push('Códigos diferentes colidem na chave MB51. Confira o material original.');}
  const required=exp?.required??(exp?null:0);
  const actual=c.kobMaterials?(row.actualSeen?row.actual:0):null;
  const planned=c.zppMaterials?(row.bomSeen?row.bom:0):null;
  const zppDifference=sourceUnitCompatible&&required!==null&&planned!==null?round(planned-required):null;
  const kobDifference=sourceUnitCompatible&&mb51UnitConfirmed&&actual!==null&&consumed!==null?round(actual-consumed):null;
  const noSourceMaterial=!row.actualSeen&&!row.bomSeen;
  const invalidSap=noSourceMaterial||row.issues.some(value=>!/^OP sem /.test(value));
  const originalDifference=invalidSap||c.coverage!=='both'?null:round((actual??0)-(planned??0));
  const scrap=matchAnaScrapProcess(ambiguousMaterial?undefined:ev,row.kobEvidence?.postings||[]);
  const scrapProcess=scrap&&scrap.quantity!==null&&consumed!==null&&actual!==null&&row.actualSeen&&!invalidSap
   ?{quantity:scrap.quantity,productionConsumption:round(actual-scrap.quantity),originalDifference,documents:scrap.documents}:undefined;
  if(scrap&&!scrapProcess)issues.push('Scrap Process na MB51. Confira a referência e as quantidades do documento na KOB1.');
  const portal:AnaBomContext={inBom:!!exp,required,consumed,unit,mb51UnitConfirmed,mb51Evidence:ambiguousMaterial?undefined:ev,scrapProcess,classification:String(exp?.row.classification||''),zppDifference,kobDifference,issues:[...new Set(issues)]};
  const production=scrapProcess?.productionConsumption??actual;
  const difference=originalDifference!==null&&scrapProcess?round((production??0)-(planned??0)):originalDifference;
  const differenceValue=difference===null||row.price===null?null:round(difference*row.price);
  const balancedLabel=scrapProcess?.quantity?'Scrap Process':'Sem diferenças';
  if(noSourceMaterial)row.issues.push('Material sem registros na KOB1 e na ZPP009 lidas.');
  const description=row.description||String(exp?.row.description||ev?.description||'');
  return {...row,id:JSON.stringify([row.op,exp?partNumber(exp.row.material):row.material]),material:exp?partNumber(exp.row.material):row.material,unit:row.unit||unit,description,displayDescription:materialDescription(exp?partNumber(exp.row.material):row.material,description),coverage:c.coverage,difference,differenceValue,
   status:c.coverage!=='both'?'incomplete' as const:row.issues.length?'review' as const:difference===null?'review' as const:difference===0?'complete' as const:difference<0?'shortage' as const:'excess' as const,
   statusLabel:c.coverage!=='both'?'Base incompleta':difference===null?'Conferir quantidade / unidade':difference===0?balancedLabel:!row.actualSeen||production===0?'Sem consumo':!row.bomSeen||row.bom===0?'Consumo sem BOM':difference<0?'Consumo menor que BOM':'Consumo maior que BOM',portal};
 });
 return {...summary,rows:linked,orders:ops,orderCoverage,bomScope:{id:base.id,name:base.name,revision:base.revision,version:base.version||'',updatedAt:base.updatedAt||'',mb51ReadAt:synced?.updatedAt||'',mb51Source:synced?.source||'',orders:ops.length,excludedOrders:summary.orders.filter(op=>!allowed.has(orderKey(op))).length,kobOrders:orderCoverage.filter(row=>row.kobMaterials>0).length,zppOrders:orderCoverage.filter(row=>row.zppMaterials>0).length,mb51Orders:ops.filter(op=>(mb51Coverage.get(op)||0)>0).length,missingBoth:orderCoverage.filter(row=>row.coverage==='missing_both').length,outsideBom:linked.filter(row=>!row.portal.inBom).length,reviewRequired:!!base.reviewRequired}};
}
