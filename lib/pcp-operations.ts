import {buildAnaMigos,type AnaMigoPair} from './ana-migos.ts';
import {movementDate,orderKey} from './mb51-evidence.ts';
import {signatureProgress,type ScrapForm} from './scrap-form.ts';
import type {Row} from './materials.ts';

const normalize=(value:string)=>value.normalize('NFD').replace(/\p{Diacritic}/gu,'').toLowerCase();
export const validPcpOrder=(value:unknown):value is string=>typeof value==='string'&&/^\d{8,16}$/.test(value);

export function pcpOperation(question:string,selectedOp?:string){
 const text=normalize(question);
 if(/\b(?:migos?|documentos? de material)\b/.test(text)&&
  (/\b\d{4,16}\b/.test(text)||/\b(?:quais|qual|liste|listar|mande|mostre|dessa|desta|da op|op atual)\b/.test(text))){
  const numbers=[...new Set(text.match(/\b\d{4,16}\b/g)||[])];
  const explicit=text.match(/\b(?:op|ordem)\s*[:#-]?\s*(\d{4,16})\b/)?.[1];
  const candidate=explicit||(numbers.length===1?numbers[0]:undefined);
  const current=validPcpOrder(selectedOp)?selectedOp:undefined;
  const op=validPcpOrder(candidate)?candidate:
   candidate&&current?.endsWith(candidate)?current:!numbers.length?current:undefined;
  return {kind:'migos' as const,op};
 }
 if(/\b(?:scraps?|assinaturas?|assinar)\b/.test(text)&&
    /\b(?:quem|faltam?|faltando|pendente\w*|lembrete\w*|cobr\w*|envi\w*)\b/.test(text))return {kind:'assinaturas' as const};
 if(/^(?:por favor[, ]+)?(?:atualize\s+(?:tudo|(?:os )?saldos|(?:a )?mb51 e (?:a )?mb52)|atualizar tudo)[.!\s]*$/.test(text))return {kind:'atualizar' as const};
 return null;
}

export type PcpMigoDocument={number:string;year:string;date:string;movements:string[];items:number};
export type PcpMigos={op:string;source:string;readAt:string;covered:boolean;documents:PcpMigoDocument[];unidentified:number;needsReview:boolean};

export function pcpMigosForOrder(rows:Row[],op:string){
 const key=orderKey(op);
 const matches=rows.filter(row=>orderKey(row.Ordem)===key);
 const pairs=new Map<string,AnaMigoPair>();
 for(const row of matches){
  const material=String(row.Material??'').trim();
  if(material&&!pairs.has(material))pairs.set(material,{op:key,material,unit:String(row['UM básica']??'').trim()});
 }
 const evidence=Object.values(buildAnaMigos(matches,[...pairs.values()]).evidence);
 const groups=new Map<string,PcpMigoDocument>();
 let unidentified=0;
 for(const entry of evidence)for(const item of entry.documents){
  if(!item.document){unidentified++;continue;}
  const id=JSON.stringify([item.document,item.year]);
  const group=groups.get(id)??{number:item.document,year:item.year,date:movementDate(item.date),movements:[],items:0};
  if(!group.movements.includes(item.type))group.movements.push(item.type);
  group.items++;
  groups.set(id,group);
 }
 return {found:matches.length>0,documents:[...groups.values()],unidentified,needsReview:evidence.some(e=>e.issues.length>0)};
}

export type PendingSignature={id:string;number:string;slot:string;stage:string;name:string;issuedAt:string;readySince:string;review:boolean};
export type ReminderPreview={total:number;configured:boolean;items:Array<PendingSignature&{contactConfirmed:boolean;delivery?:string}>};
/** Same required slots and accepted signatures as Scrap Form. An unchecked signature goes to review. */
export function pendingScrapSignature(form:ScrapForm):PendingSignature|null{
 if(form.status!=='signing'||!form.fileVersion)return null;
 const file=form.files.find(entry=>entry.version===form.fileVersion);
 if(!file)return null;
 const progress=signatureProgress(form.data,form.signatures,'scrap',form.number);
 const next=progress.missing[0];
 if(!next?.expected)return null;
 return {id:form.id,number:form.number,slot:next.slot.id,stage:next.slot.label,name:next.expected,
  issuedAt:form.files[0]?.createdAt||file.createdAt,readySince:file.createdAt,review:Boolean(next.signature)||progress.issues.length>0};
}

export function scrapReminderLink(id:string){
 return '/?'+new URLSearchParams({modulo:'baixas',scrap:id});
}
