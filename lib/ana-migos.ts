import { mb51Columns } from './mb51-columns.ts';
import { number, type Row } from './materials.ts';
import { documentYear, unitKey } from './mb51-evidence.ts';
export const anaMigoOrder=(v:unknown)=>String(v??'').trim().replace(/\.0+$/,'').replace(/^0+(?=\d)/,'').toUpperCase();
export const anaMigoMaterial=(v:unknown)=>String(v??'').trim().replace(/^(\d+)\.0+$/,'$1').toUpperCase();
export const anaMigoKey=(op:unknown,material:unknown)=>JSON.stringify([anaMigoOrder(op),anaMigoMaterial(material)]);
export type AnaMigoPair={op:string;material:string;unit:string};
export type AnaMigoDocument={document:string;year:string;item:string;type:string;quantity:number|null;unit:string;depot:string;date:string;sourceOp?:string;sourceMaterial?:string};
export type AnaMigoEvidence={count:number;consumptionCount:number;otherCount:number;duplicates:number;issued:number;reversed:number;net:number|null;unit:string;description?:string;issues:string[];documents:AnaMigoDocument[]};
export type AnaMigos={evidence:Record<string,AnaMigoEvidence>;readAt:string;count:number;ignored:number};
const txt=(v:unknown)=>String(v??'').trim();
const round=(n:number)=>Math.round(n*1e9)/1e9;
/** Contexto da MB51 por chave exata. Não altera KOB1, ZPP009 nem inclui SCRAP na soma. */
export function buildAnaMigos(rows:Row[],pairs:AnaMigoPair[]):Omit<AnaMigos,'readAt'> {
 const allowed=new Map(pairs.map(p=>[anaMigoKey(p.op,p.material),p])),evidence:Record<string,AnaMigoEvidence>={};
 if(!rows.length)return {evidence,count:0,ignored:0};
 // Numeric SAP material separators and a unique short OP are formatting variants
 // already accepted by BOM × OP. Never guess between two different registered keys.
 const orders=[...new Set(pairs.map(p=>anaMigoOrder(p.op)))];
 const numeric=(s:string)=>/^[0-9][0-9 .-]*$/.test(s)?s.replace(/[^0-9]/g,''):'';
 const aliases=new Map<string,string|null>();
 for(const p of pairs){const n=numeric(anaMigoMaterial(p.material));if(!n)continue;const a=anaMigoOrder(p.op)+'|'+n,key=anaMigoKey(p.op,p.material);if(!aliases.has(a))aliases.set(a,key);else if(aliases.get(a)!==key)aliases.set(a,null);}
 const formulaPairs=new Map<string,string|null>();
 const formulaKey=(v:unknown)=>String(v??'').toUpperCase().replace(/[^A-Z0-9]/g,'');
 for(const p of pairs){for(const value of [formulaKey(p.material)+anaMigoOrder(p.op),anaMigoOrder(p.op)+formulaKey(p.material)]){const key=anaMigoKey(p.op,p.material);if(!formulaPairs.has(value))formulaPairs.set(value,key);else if(formulaPairs.get(value)!==key)formulaPairs.set(value,null);}}
 const resolve=(rawOp:unknown,rawMaterial:unknown)=>{
  let op=anaMigoOrder(rawOp);const mat=anaMigoMaterial(rawMaterial);
  if(!orders.includes(op)&&/^\d{1,6}$/.test(op)){const candidates=orders.filter(o=>o.endsWith(op));if(candidates.length===1)op=candidates[0];}
  const exact=anaMigoKey(op,mat);if(allowed.has(exact))return exact;
  const n=numeric(mat);return n?aliases.get(op+'|'+n)||'':'';
 };
 const columns=mb51Columns(Object.keys(rows[0])),names=Object.keys(rows[0]);
 const get=(row:Row,name:string)=>{const col=columns.find(c=>c.name===name);return col?row[names[col.index]]:undefined;};
 const seen=new Map<string,{signature:string;key:string}>();let count=0,ignored=0;
 const issue=(ev:AnaMigoEvidence,s:string)=>{if(!ev.issues.includes(s))ev.issues.push(s);};
 for(const row of rows){
  const key=!txt(get(row,'Ordem'))&&!txt(get(row,'Material'))?formulaPairs.get(formulaKey(get(row,'Chave material + OP')))||'':resolve(get(row,'Ordem'),get(row,'Material')),pair=allowed.get(key),type=txt(get(row,'Tipo de movimento')).replace(/\.0+$/,'');
  const plant=txt(get(row,'Centro')).toUpperCase();
  if(!pair||!/^\d{3}$/.test(type)||(plant&&plant!=='BR02')){ignored++;continue;}
  const ev=evidence[key]||(evidence[key]={count:0,consumptionCount:0,otherCount:0,duplicates:0,issued:0,reversed:0,net:0,unit:pair.unit||'',description:txt(get(row,'Texto breve material')),issues:[],documents:[]});
  const raw=get(row,'Quantidade');const quantity=number(typeof raw==='string'&&raw.trim().endsWith('-')?'-'+raw.trim().slice(0,-1):raw),signed=quantity===null?null:type==='261'?Math.abs(quantity):type==='262'?-Math.abs(quantity):quantity;
  const unit=txt(get(row,'UM básica')),date=txt(get(row,'Data de lançamento'))||txt(get(row,'Data do documento'));
  const doc:AnaMigoDocument={document:txt(get(row,'Doc.material')),year:txt(get(row,'Ano doc.material'))||documentYear(date),item:txt(get(row,'Item doc.material')),type,quantity:signed,unit,depot:txt(get(row,'Depósito')),date,sourceOp:txt(get(row,'Ordem')),sourceMaterial:txt(get(row,'Material'))};
  const signature=JSON.stringify([key,type,signed,unitKey(unit),doc.depot,date,plant]);
  if(doc.document&&doc.year&&doc.item){const id=JSON.stringify([doc.document,doc.year,doc.item]),prev=seen.get(id);if(prev){if(prev.signature===signature){ev.duplicates++;continue;}issue(ev,'Documento/ano/item repetido com dados diferentes. Soma suspensa.');issue(evidence[prev.key],'Documento/ano/item repetido com dados diferentes. Soma suspensa.');continue;}seen.set(id,{signature,key});}
  else issue(ev,'Há lançamento sem documento, ano ou item: não é possível confirmar sua identidade nem deduplicar.');
  ev.count++;count++;ev.documents.push(doc);
  if(!['261','262'].includes(type)){ev.otherCount++;continue;}
  ev.consumptionCount++;
  if(quantity===null){issue(ev,'Quantidade ausente ou inválida. Soma suspensa.');continue;}
  if(!plant)issue(ev,'Centro não informado em um lançamento. Confira o centro BR02.');
  if(!unit||!pair.unit){issue(ev,'Unidade não informada na MB51 ou no CHECK. Soma suspensa.');continue;}
  if(unitKey(unit)!==unitKey(pair.unit)){issue(ev,'Unidade MB51 diferente da unidade do CHECK. Sem conversão automática. Soma suspensa.');continue;}
  if(type==='261')ev.issued+=Math.abs(quantity);else ev.reversed+=Math.abs(quantity);
 }
 for(const ev of Object.values(evidence)){ev.issued=round(ev.issued);ev.reversed=round(ev.reversed);ev.net=ev.issues.length||!ev.consumptionCount?null:round(ev.issued-ev.reversed);}
 return {evidence,count,ignored};
}
export function anaMigoComparison(ev:AnaMigoEvidence|undefined,actual:number|null){
 if(!ev?.consumptionCount)return {state:'absent',label:ev?.otherCount?'Somente outros movimentos':'Sem movimentos na extração',delta:null} as const;
 if(ev.net===null||actual===null)return {state:'review',label:'Conferir documentos / unidade',delta:null} as const;
 const delta=round(ev.net-actual);
 return {state:Math.abs(delta)<1e-6?'match':'different',label:Math.abs(delta)<1e-6?'MB51 confere com KOB1':'MB51 difere da KOB1',delta} as const;
}
