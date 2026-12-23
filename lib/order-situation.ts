/**
 * Situação de cada OP pela MB51 inteira: todo material da BOM entra como OK, em
 * falta ou para conferir. Usa as mesmas linhas da tela do BOM × OP, sem marcação
 * manual: OP concluída pela equipe com material em aberto aparece como divergência.
 */
import type {Row} from './materials.ts';
import {OP_STATUS_LABELS,type OpStatuses} from './op-status.ts';

export type OrderItem={material:string;description:string;unit:string;classification:string;required:number;consumed:number|null;pending:number};
export type OrderSituation={op:string;status:'complete'|'waiting'|'not_started';total:number;ok:number;missing:OrderItem[];review:number;
 /** A equipe concluiu a OP, mas a MB51 ainda mostra material em aberto. */
 divergent:boolean};
export type ItemState='ok'|'missing'|'review';

const CLASS_ORDER=['A','B','C'];
const rank=(item:OrderItem)=>{const index=CLASS_ORDER.indexOf(item.classification);return index<0?CLASS_ORDER.length:index;};
/** Mesma regra de confiança do gráfico (lib/op-progress.ts), sem contar o OK manual. */
export function itemState(row:Row):ItemState|null{
 if(row.required===0)return null;
 const consumed=row.consumedWithScrap??row.consumed;
 const reliable=!row.consolidationIssue&&typeof row.required==='number'&&Number.isFinite(row.required)&&row.required>0&&
  typeof consumed==='number'&&Number.isFinite(consumed)&&consumed>=0&&!(typeof row.consumed==='number'&&row.consumed<0)&&
  typeof row.pending==='number'&&Number.isFinite(row.pending)&&row.pending>=0;
 return !reliable?'review':row.pending===0?'ok':'missing';
}
export function orderSituations(rows:Row[],ops:string[],statuses:OpStatuses):OrderSituation[]{
 const result=new Map<string,OrderSituation>(ops.map(op=>[op,{op,status:statuses[op]?.status||'not_started',total:0,ok:0,missing:[],review:0,divergent:false}]));
 for(const row of rows){
  const item=result.get(String(row.op??'').trim()),state=item&&itemState(row);
  if(!item||!state)continue;
  item.total++;
  if(state==='ok')item.ok++;else if(state==='review')item.review++;
  else item.missing.push({material:String(row.material??''),description:String(row.description??''),unit:String(row.unit??''),classification:String(row.classification??'').trim().toUpperCase(),required:row.required,consumed:row.consumedWithScrap??row.consumed??null,pending:row.pending});
 }
 for(const item of result.values()){
  item.missing.sort((a,b)=>rank(a)-rank(b)||a.material.localeCompare(b.material));
  item.divergent=item.status==='complete'&&item.missing.length>0;
 }
 return [...result.values()];
}

/** Abas da planilha: resumo por OP e todos os materiais × OPs, com OK ou a quantidade em falta. */
export function situationSheets(rows:Row[],situations:OrderSituation[]){
 const summary=situations.map(item=>({OP:item.op,'Status da equipe':OP_STATUS_LABELS[item.status],Materiais:item.total,OK:item.ok,'Em falta':item.missing.length,Conferir:item.review,
  Situação:item.divergent?'Concluída pela equipe, em aberto na MB51':item.missing.length?'Com falta':item.review?'Conferir':item.total?'Completa na MB51':'Sem dados'}));
 const ops=situations.map(item=>item.op),known=new Set(ops),lines=new Map<string,Record<string,unknown>>(),fmt=(value:number)=>value.toLocaleString('pt-BR',{maximumFractionDigits:3});
 for(const row of rows){
  const op=String(row.op??'').trim(),state=itemState(row);
  if(!known.has(op)||!state)continue;
  const key=`${row.material}|${row.unit}`;
  let line=lines.get(key);
  if(!line){line={Material:String(row.material??''),Descrição:String(row.description??''),Classe:String(row.classification??''),UN:String(row.unit??''),'BOM por OP':row.required,'OPs OK':0,'OPs em falta':0,'Falta total':0,...Object.fromEntries(ops.map(value=>['OP '+value,'']))};lines.set(key,line);}
  line['OP '+op]=state==='ok'?'OK':state==='missing'?`FALTA ${fmt(row.pending)}`:'Conferir';
  if(state==='ok')line['OPs OK']=Number(line['OPs OK'])+1;
  if(state==='missing'){line['OPs em falta']=Number(line['OPs em falta'])+1;line['Falta total']=Math.round((Number(line['Falta total'])+row.pending)*1e6)/1e6;}
 }
 // O que falta em mais OPs vem primeiro; o que está OK em todas fica no fim.
 const items=[...lines.values()].sort((a,b)=>Number(b['OPs em falta'])-Number(a['OPs em falta'])||String(a.Material).localeCompare(String(b.Material)));
 return {summary,items};
}
