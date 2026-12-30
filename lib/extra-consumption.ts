/**
 * Consumo extra: o que a MB51 mostra a mais do que a BOM do site pede, por OP e material,
 * e como devolver só o excesso. SCRAP (1500) fica fora da conta, como no CHECK BOMS.
 */
import {linkAnaBom} from './ana-bom.ts';
import type {AnaSummary} from './ana-check.ts';
import type {Dataset} from './materials.ts';
import {mb51DepotKey,type MovementEvidence} from './mb51-evidence.ts';

/** Um lançamento 261 inteiro que será estornado. */
export type ExtraDocument={document:string;year:string;item:string;quantity:number;depot:string};
export type ExtraItem={
 dataset:string;bom:string;op:string;material:string;description:string;unit:string;
 /** Quanto a BOM do site pede nesta OP; zero = não pede. */
 required:number;inBom:boolean;consumed:number;extra:number;
 /** Lançamentos inteiros que somam o excesso; vazio = estorno parcial na ordem (262). */
 documents:ExtraDocument[];depot:string;
 /** Por que o robô não pode mexer sozinho nesta linha. */
 block?:string;
};
export type ExtraMail={subject:string;from:string;at:string;text:string};
/** clear = nenhum e-mail; mail = achou e-mail; checked = simulado no SAP; again = já foi estornado e voltou. */
export type ExtraState='waiting'|'clear'|'mail'|'blocked'|'again'|'queued'|'checked'|'reversed'|'error'|'uncertain';
export type ExtraRunItem=ExtraItem&{state:ExtraState;mails?:ExtraMail[];mailCount?:number;document?:string;message?:string;/** Quando o SAP recusou: o automático só tenta de novo depois de 24 horas. */failedAt?:string};
export type ExtraRun={id:string;at:string;mb51At:string;auto:boolean;scanned?:number;note?:string;items:ExtraRunItem[]};
export type ExtraSettings={enabled:boolean;/** Material que a BOM não pede também é estornado sozinho. */outside:boolean};
export type ExtraReversal={op:string;material:string;quantity:number;document:string;at:string};

export const EXTRA_MAX_ITEMS=400;
/** Rodada automática com mais itens que isto não lança nada: costuma ser BOM trocada, e não consumo errado. */
export const EXTRA_AUTO_LIMIT=40;
export const EXTRA_MAIL_DAYS=90;
export const extraKey=(op:string,material:string)=>op+'|'+material.toUpperCase();

const round=(value:number)=>Math.round(value*1e6)/1e6;
const time=(value:string)=>{const br=value.match(/^(\d{2})[./](\d{2})[./](\d{4})/),google=value.match(/^Date\((\d{4}),(\d+),(\d+)/);return br?Date.UTC(+br[3],+br[2]-1,+br[1]):google?Date.UTC(+google[1],+google[2],+google[3]):Date.parse(value)||0;};

type Open=ExtraDocument&{when:number;order:number};
/** Lançamentos 261 fora do 1500 que nenhum 262 desfez. null = há estorno que não dá para casar com um lançamento. */
function openPostings(evidence:MovementEvidence):{open:Open[];paired:boolean}{
 const all=evidence.documents.map((doc,order)=>({...doc,order,when:time(doc.date),depot:mb51DepotKey(doc.depot),quantity:doc.quantity??0})).filter(doc=>doc.depot!=='1500')
  .sort((a,b)=>a.when-b.when||a.document.localeCompare(b.document)||a.order-b.order);
 const open:Open[]=[];let paired=true;
 for(const doc of all){
  if(doc.quantity>0){open.push({document:doc.document,year:doc.year,item:doc.item,quantity:doc.quantity,depot:doc.depot,when:doc.when,order:doc.order});continue;}
  const back=Math.abs(doc.quantity);let match=-1;
  for(let i=open.length-1;i>=0;i--)if(open[i].depot===doc.depot&&round(open[i].quantity-back)===0){match=i;break;}
  if(match>=0){open.splice(match,1);continue;}
  // Estorno parcial: abate do lançamento mais novo do mesmo depósito; daí em diante só dá para estornar pela ordem.
  paired=false;let left=back;
  for(let i=open.length-1;i>=0&&left>0;i--)if(open[i].depot===doc.depot){const take=Math.min(left,open[i].quantity);open[i].quantity=round(open[i].quantity-take);left=round(left-take);}
 }
 return {open:open.filter(doc=>doc.quantity>0),paired};
}
/** Do lançamento mais novo para o mais antigo: um que seja igual ao excesso ou uma sequência que some exatamente ele. */
function wholePostings(open:Open[],extra:number):Open[]{
 const newest=[...open].reverse(),single=newest.find(doc=>round(doc.quantity-extra)===0);
 if(single)return [single];
 let sum=0;
 for(const [index,doc] of newest.entries()){
  sum=round(sum+doc.quantity);
  if(sum===extra)return newest.slice(0,index+1);
  if(sum>extra)break;
 }
 return [];
}

const EMPTY={rows:[],orders:[],orderCoverage:[],diagnostics:{}} as unknown as AnaSummary;
export type ExtraScan={items:ExtraItem[];/** Consumo igual ou menor que o previsto, para liberar quem já foi estornado. */short:Set<string>;read:number};
/** Mesma leitura da BOM e da MB51 que o CHECK BOMS mostra. */
export function extraConsumption(base:Dataset,synced:Dataset):ExtraScan{
 const bom=`${base.name} ${base.revision||''}`.trim(),items:ExtraItem[]=[],short=new Set<string>();let read=0;
 for(const row of linkAnaBom(EMPTY,base,synced).rows){
  const portal=row.portal,evidence=portal?.mb51Evidence;
  if(!portal||portal.consumed===null||!evidence)continue;
  read++;
  const scrap=evidence.documents.filter(doc=>mb51DepotKey(doc.depot)==='1500').reduce((sum,doc)=>sum+(doc.quantity||0),0);
  const consumed=round(portal.consumed-scrap),required=portal.inBom?portal.required:0,key=extraKey(row.op,row.material);
  if(required!==null&&consumed<required)short.add(key);
  if(required===null||consumed<=0)continue;
  const extra=round(consumed-required);
  if(extra<=0)continue;
  const issue=portal.issues.find(text=>!/^Material fora da BOM|^Scrap Process na MB51/.test(text));
  const {open,paired}=openPostings(evidence),whole=paired?wholePostings(open,extra):[];
  const usable=whole.every(doc=>/^\d{10}$/.test(doc.document)&&/^\d{4}$/.test(doc.year)&&/^\d{1,6}$/.test(doc.item));
  const documents=usable?whole.map(({document,year,item,quantity,depot})=>({document,year,item,quantity,depot})):[];
  const depots=new Map<string,number>();for(const doc of open)depots.set(doc.depot,round((depots.get(doc.depot)||0)+doc.quantity));
  const depot=documents[0]?.depot||[...open].reverse().find(doc=>(depots.get(doc.depot)||0)>=extra)?.depot||'';
  const block=issue||(!/^\d{8,16}$/.test(row.op)?'Número da OP incompleto.':'')||(!/^\d{4}$/.test(depot)?'O consumo saiu de depósitos diferentes: não dá para saber para qual devolver.':'')
   ||(!evidence.units.length?'A MB51 veio sem a UM básica. Inclua a coluna no layout do SAP para o robô poder estornar.':'')
   ||(!documents.length&&!portal.inBom?'Fora da BOM e sem um lançamento inteiro para estornar.':'');
  items.push({dataset:base.id,bom,op:row.op,material:row.material,description:row.description,unit:portal.unit||row.unit,required,inBom:portal.inBom,consumed,extra,documents,depot,...(block?{block}:{})});
 }
 items.sort((a,b)=>a.op.localeCompare(b.op)||a.material.localeCompare(b.material));
 return {items,short,read};
}
