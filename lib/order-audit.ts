/**
 * Conferência das OPs: a COOIS (o que existe no SAP) contra as BOMs do site, e o
 * motivo de cada OP entrar ou não na MIGO do robô. Só lê, não muda nada.
 */
import {bomLotNumber} from './chassis.ts';
import {productionDate} from './chassis-dates.ts';
import {cooisAliases} from './coois.ts';
import {pick,type Row} from './materials.ts';

export type CooisOrderInfo={op:string;version:number|null;model:string;/** Encerrada no SAP: ENTE/ENCE/TECO no sistema ou LOCK no usuário. */closed:boolean;status:string;copies:number;/** Data de conclusão base, AAAA-MM-DD. */finish:string};
export type AuditBom={dataset:string;name:string;revision:string;ops:string[]};
export type BomAudit={dataset:string;name:string;version:number|null;site:number;coois:number;
  /** Está na COOIS com a versão desta BOM e não está no site. */missing:string[];/** Idem, mas já encerrada no SAP. */missingClosed:string[];
  /** Está no site e não está na COOIS. */extra:string[];/** Está no site, mas a COOIS diz outra versão. */other:{op:string;version:number}[];
  /** A mesma OP também está em outra BOM do site. */repeated:string[];/** OPs do site anteriores ao período pedido: não entram na conta. */older:number;equal:boolean};
/** Versão com OP aberta na COOIS e sem nenhuma BOM no site. */
export type LooseVersion={version:number;model:string;open:number;closed:number;ops:string[]};
export type OrderReason='next'|'queue'|'complete'|'reopened'|'robot-only'|'not-marked'|'recent'|'idle'|'no-depot';
export type OrderTrace={op:string;dataset:string;bom:string;reason:OrderReason;/** Quando o robô tenta de novo. */until?:string};
export type OrderLast={at:string;status:string;message:string;document?:string};
export type AuditOrder=OrderTrace&{closed?:string;last?:OrderLast;missing?:number};

const text=(value:unknown)=>String(value??'').trim();
const modelOf=(value:unknown)=>text(value).toUpperCase().match(/\b(BC\d{2}S\d{2}|D9[WA])\b/)?.[1]||'';
/** BC12S01 e BC12S02 são o mesmo ônibus para a versão: a COOIS e o nome da BOM nem sempre usam o mesmo código. */
const family=(model:string)=>model.replace(/S\d{2}$/,'');
export const orderNumber=(value:unknown)=>{const op=text(value).replace(/\.0+$/,'').replace(/^0+(?=\d)/,'');return /^\d{8,18}$/.test(op)?op:'';};

/** Uma linha por OP. A COOIS costuma trazer a mesma ordem duas vezes. */
export function cooisOrders(rows:readonly Row[]):Map<string,CooisOrderInfo>{
  const aliases=cooisAliases(),orders=new Map<string,CooisOrderInfo>();
  for(const row of rows){
    const op=orderNumber(pick(row,aliases.op));
    if(!op)continue;
    const user=text(pick(row,aliases.statusUser)).toUpperCase(),system=text(pick(row,aliases.statusSystem)).toUpperCase();
    const version=Number(text(pick(row,aliases.version)).replace(/\.0+$/,'')),known=orders.get(op);
    const code=system.match(/\b(ENTE|ENCE|TECO|CLSD)\b/)?.[1]||'',lock=/\bLOCK\b/.test(user);
    orders.set(op,{op,version:Number.isSafeInteger(version)&&version>0?version:known?.version??null,model:modelOf(pick(row,aliases.description))||known?.model||'',
      closed:!!code||lock,status:[code,lock?'LOCK':''].filter(Boolean).join(' e '),copies:(known?.copies||0)+1,finish:productionDate(pick(row,aliases.finish))||known?.finish||''});
  }
  return orders;
}
/** `since` (AAAA-MM-DD): só conta OP com conclusão a partir desse dia. OP sem data na COOIS continua contando. */
export function compareBoms(boms:readonly AuditBom[],coois:Map<string,CooisOrderInfo>,since=''):{boms:BomAudit[];loose:LooseVersion[]}{
  const owners=new Map<string,number>(),used=new Set<string>(),older=(order?:CooisOrderInfo)=>!!since&&!!order?.finish&&order.finish<since;
  for(const bom of boms)for(const op of new Set(bom.ops.map(orderNumber)))if(op)owners.set(op,(owners.get(op)||0)+1);
  const result=boms.map((bom):BomAudit=>{
    const version=bomLotNumber(bom),model=modelOf(`${bom.name} ${bom.revision}`),all=[...new Set(bom.ops.map(orderNumber).filter(Boolean))],site=all.filter(op=>!older(coois.get(op)));
    const mine=[...coois.values()].filter(order=>version!==null&&order.version===version&&!older(order)&&(!model||!order.model||family(order.model)===family(model))),known=new Set(site);
    if(version!==null)used.add(`${version}|${family(model)}`);
    const absent=mine.filter(order=>!known.has(order.op)&&!owners.has(order.op));
    const missing=absent.filter(order=>!order.closed).map(order=>order.op).sort(),missingClosed=absent.filter(order=>order.closed).map(order=>order.op).sort();
    const extra=site.filter(op=>!coois.has(op)).sort(),repeated=site.filter(op=>owners.get(op)!>1).sort();
    const other=site.flatMap(op=>{const found=coois.get(op)?.version;return found&&version!==null&&found!==version?[{op,version:found}]:[];}).sort((a,b)=>a.op.localeCompare(b.op));
    return {dataset:bom.dataset,name:`${bom.name} ${bom.revision}`.trim(),version,site:site.length,coois:mine.length,missing,missingClosed,extra,other,repeated,older:all.length-site.length,
      equal:version!==null&&(mine.length>0||all.length>0&&!site.length)&&!missing.length&&!missingClosed.length&&!extra.length&&!other.length&&!repeated.length};
  });
  const loose=new Map<string,LooseVersion>();
  for(const order of coois.values()){
    if(order.version===null||!order.model||older(order)||owners.has(order.op)||used.has(`${order.version}|${family(order.model)}`)||used.has(`${order.version}|`))continue;
    const key=`${order.version}|${order.model}`,entry=loose.get(key)||{version:order.version,model:order.model,open:0,closed:0,ops:[]};
    if(order.closed)entry.closed++;else{entry.open++;entry.ops.push(order.op);}
    loose.set(key,entry);
  }
  return {boms:result,loose:[...loose.values()].filter(entry=>entry.open).map(entry=>({...entry,ops:entry.ops.sort()})).sort((a,b)=>b.version-a.version)};
}
