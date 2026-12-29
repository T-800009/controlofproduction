/**
 * MIGO guiada: o usuário lança no SAP e o portal só diz qual é a próxima OP, o que colar
 * e quais peças devem ficar vermelhas. Não fala com o SAP.
 */
import {opItemMaterialKey} from './op-items.ts';
import type {Row} from './materials.ts';

export type GuideOrder={op:string;depot:string;bom:string;dataset:string};
export type GuideItem={material:string;description:string;unit:string;pending:number;/** Saldo livre no depósito, já sem o que as OPs feitas agora levaram. */free:number};
export type GuideCheck={/** Com saldo para tudo que falta: ficam flegadas. */ready:GuideItem[];/** Sem saldo ou só com parte dele: o SAP deixa vermelha. */red:GuideItem[];/** Sem conta confiável: quem decide é o Verificar do SAP. */review:number};
export type GuideUsed=Record<string,number>;

const round=(value:number)=>Math.round(value*1e6)/1e6;
export const guideKey=(depot:string,material:unknown)=>depot+'|'+opItemMaterialKey(material);
/** Uma conta por OP. As linhas são as mesmas do BOM × OP. */
export function guideChecks(rows:readonly Row[],depot:string,used:GuideUsed={}):Map<string,GuideCheck>{
  const checks=new Map<string,GuideCheck>();
  for(const row of rows){
    const op=String(row.op??'').trim();
    if(!op)continue;
    let check=checks.get(op);
    if(!check){check={ready:[],red:[],review:0};checks.set(op,check);}
    if(row.completion==='complete'||row.required===0)continue;
    if(row.completion!=='pending'||typeof row.pending!=='number'||typeof row.available!=='number'){check.review++;continue;}
    const free=Math.max(0,round(row.available-(used[guideKey(depot,row.material)]||0)));
    const item={material:String(row.material??''),description:String(row.description??''),unit:String(row.unit??''),pending:row.pending,free};
    (free>=row.pending?check.ready:check.red).push(item);
  }
  for(const check of checks.values())for(const list of [check.ready,check.red])list.sort((a,b)=>a.material.localeCompare(b.material));
  return checks;
}
/** Só falta peça sem saldo: abrir a OP na MIGO não consumiria nada. */
export const nothingToPost=(check?:GuideCheck)=>!!check&&!check.ready.length&&!check.review;
/** O que esta OP leva do depósito, para a conta das próximas. */
export function takeStock(used:GuideUsed,depot:string,check?:GuideCheck):GuideUsed{
  const next={...used};
  for(const item of check?.ready||[]){const key=guideKey(depot,item.material);next[key]=round((next[key]||0)+item.pending);}
  return next;
}
/** Soma o que cada OP feita agora levou. */
export function addStock(parts:readonly GuideUsed[]):GuideUsed{
  const total:GuideUsed={};
  for(const part of parts)for(const [key,value] of Object.entries(part))total[key]=round((total[key]||0)+value);
  return total;
}
/** O mesmo valor em várias linhas, para colar de uma vez numa coluna da MIGO. */
export const column=(value:string,lines:number)=>Array.from({length:Math.max(1,Math.min(500,lines))},()=>value).join('\r\n');
/** Próxima OP da fila que ainda tem o que consumir. BOM ainda não lida não é pulada. */
export function nextOrder(queue:readonly GuideOrder[],away:ReadonlySet<string>,checkOf:(order:GuideOrder)=>GuideCheck|undefined):GuideOrder|undefined{
  return queue.find(order=>!away.has(order.op)&&!nothingToPost(checkOf(order)));
}
