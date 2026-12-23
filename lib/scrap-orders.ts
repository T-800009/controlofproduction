/**
 * SCRAP das OPs do e-mail do GRÁFICO: cruza, por material + OP, o que saiu do
 * depósito 1500 na MB51 (261 − 262), o que está nos SCRAP FORM do portal e o que a
 * OP consumiu acima da BOM. O consumo do 1500 já faz parte do líquido da OP: aqui
 * ele só é mostrado em separado, nunca somado de novo.
 */
import type {MovementEvidence} from './mb51-evidence.ts';
import {mb51DepotKey,movementKey,orderKey} from './mb51-evidence.ts';
import type {Row} from './materials.ts';

export type ScrapState='matched'|'posted'|'different'|'no-form'|'not-posted'|'excess'|'review';
export type ScrapOrderItem={
 material:string;description:string;unit:string;classification:string;op:string;
 /** Líquido 261 − 262 do depósito 1500; null = a MB51 não permite afirmar. */
 posted:number|null;documents:string[];
 formQuantity:number;forms:string[];
 required:number|null;consumed:number|null;excess:number;
 /** Sem as peças do 1500, a OP ainda ficaria abaixo da BOM. */
 closesWithScrap:boolean;
 state:ScrapState;label:string;
};
export type ScrapOrders={
 items:ScrapOrderItem[];
 /** Movimentos do 1500 e OPs em que aparecem. */
 postings:number;postedOps:number;
 forms:number;
 /** Acima da BOM em mais da metade das OPs: parece quantidade da BOM, não SCRAP. */
 systematic:{material:string;description:string;ops:number}[];
 /** Materiais destas OPs com saldo hoje no 1500; null = saldo não lido. */
 stock1500:number|null;
 /** false = os SCRAP FORM do portal não foram lidos. */
 formsRead:boolean;
};
type FormLike={number:string;status:string;data:{items:{material:string;op:string;quantity:number|null;name?:string}[]}};

export const SCRAP_STATE_LABEL:Record<ScrapState,string>={matched:'Conciliado',posted:'Lançado no 1500',different:'Quantidade diferente','no-form':'Sem SCRAP FORM','not-posted':'Sem saída do 1500',excess:'Acima da BOM',review:'Conferir MB51'};
const ORDER:ScrapState[]=['review','not-posted','different','no-form','excess','posted','matched'];
const round=(value:number)=>Math.round(value*1e6)/1e6;

export function scrapOrders({ops,rows,evidence,forms}:{ops:string[];rows:Row[];evidence?:Record<string,MovementEvidence>;forms:FormLike[]|null}):ScrapOrders{
 const scope=new Map(ops.map(op=>[orderKey(op),op])),byKey=new Map<string,ScrapOrderItem>(),usedForms=new Set<string>(),postedOps=new Set<string>();
 const lines=new Map<string,Row>(),stocks=new Map<string,number|null>();
 for(const row of rows){
  if(!scope.has(orderKey(row.op)))continue;
  lines.set(movementKey(row.material,row.op),row);
  const material=String(row.material);if(typeof row.s1500==='number')stocks.set(material,row.s1500);
 }
 const ensure=(key:string,op:string,material:string,description:string,unit:string)=>{
  let item=byKey.get(key);
  if(!item){
   const row=lines.get(key),consumed=row?row.consumedWithScrap??row.consumed:evidence?.[key]?.net;
   const required=typeof row?.required==='number'?row.required:null;
   item={material:row?String(row.material):material,description:String(row?.description||description||''),unit:String(row?.unit||unit||''),classification:String(row?.classification||'').trim().toUpperCase(),op,posted:0,documents:[],formQuantity:0,forms:[],
    required,consumed:typeof consumed==='number'&&Number.isFinite(consumed)?consumed:null,excess:0,closesWithScrap:false,state:'matched',label:''};
   if(required!==null&&required>0&&item.consumed!==null&&item.consumed>required)item.excess=round(item.consumed-required);
   byKey.set(key,item);
  }
  return item;
 };
 let postings=0;
 for(const [key,ev] of Object.entries(evidence||{})){
  const op=scope.get(orderKey(ev.op));if(!op)continue;
  const scrap=ev.documents.filter(doc=>mb51DepotKey(doc.depot)==='1500');if(!scrap.length)continue;
  const net=ev.issue||scrap.some(doc=>doc.quantity===null)?null:round(scrap.reduce((sum,doc)=>sum+doc.quantity!,0));
  // 261 e 262 que se anulam: não sobrou SCRAP nesta OP.
  if(net===0)continue;
  const item=ensure(key,op,ev.material||'',ev.description||'',ev.units[0]||'');
  item.posted=net;item.documents=[...new Set(scrap.map(doc=>doc.document).filter(Boolean))];
  postings+=scrap.length;postedOps.add(op);
 }
 for(const form of forms||[]){
  // Rascunho ainda não é SCRAP FORM emitido.
  if(form.status==='draft')continue;
  for(const line of form.data.items||[]){
   const op=scope.get(orderKey(line.op));if(!op||!line.material||!line.quantity)continue;
   const item=ensure(movementKey(line.material,line.op),op,line.material,line.name||'','');
   item.formQuantity=round(item.formQuantity+line.quantity);if(!item.forms.includes(form.number))item.forms.push(form.number);
   usedForms.add(form.number);
  }
 }
 // Consumo acima da BOM, lançado junto na OP. Quando o material passa da BOM na maioria
 // das OPs em que foi consumido, a diferença é da BOM; vira aviso, não SCRAP.
 const over=new Map<string,{row:Row;key:string;op:string}[]>(),used=new Map<string,number>();
 for(const [key,row] of lines){
  const consumed=row.consumedWithScrap??row.consumed,material=String(row.material);
  if(typeof consumed!=='number'||!(consumed>0)||typeof row.required!=='number'||!(row.required>0)||row.consolidationIssue)continue;
  used.set(material,(used.get(material)||0)+1);
  if(round(consumed-row.required)>0)over.set(material,[...(over.get(material)||[]),{row,key,op:scope.get(orderKey(row.op))!}]);
 }
 const systematic:ScrapOrders['systematic']=[];
 for(const [material,list] of over){
  if(list.length>=3&&list.length*2>used.get(material)!){systematic.push({material,description:String(list[0].row.description||''),ops:list.length});continue;}
  for(const {row,key,op} of list)ensure(key,op,material,String(row.description||''),String(row.unit||''));
 }
 const items=[...byKey.values()];
 for(const item of items){
  const {posted,formQuantity:form}=item;
  item.closesWithScrap=posted!==null&&posted>0&&item.required!==null&&item.consumed!==null&&item.consumed>=item.required&&round(item.consumed-posted)<item.required;
  item.state=posted===null?'review':posted&&form?(posted===form?'matched':'different')
   // Classe C sai do 1500 direto na OP; SCRAP FORM é para A e B.
   :posted?(forms&&item.classification!=='C'?'no-form':'posted')
   // Sem saída do 1500, mas a OP já consumiu a peça a mais: o SCRAP foi lançado junto na OP.
   :form?(item.excess>=form?'matched':'not-posted'):'excess';
  item.label=item.state==='matched'&&!posted?'Lançado junto na OP':SCRAP_STATE_LABEL[item.state];
 }
 items.sort((a,b)=>ORDER.indexOf(a.state)-ORDER.indexOf(b.state)||a.op.localeCompare(b.op)||a.material.localeCompare(b.material));
 return {items,postings,postedOps:postedOps.size,forms:usedForms.size,systematic:systematic.sort((a,b)=>b.ops-a.ops||a.material.localeCompare(b.material)),
  stock1500:stocks.size?[...stocks.values()].filter(value=>value!==null&&value>0).length:null,formsRead:!!forms};
}
