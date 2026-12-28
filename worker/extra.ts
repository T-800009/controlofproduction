// Consumo extra do CHECK BOMS: a última análise (com os e-mails achados) e o que já foi estornado.
// Quem estorna é o Windows; aqui ficam a conferência do que entra na fila e a prova do que saiu.
import type {PortalDatabase} from './database';
import {EXTRA_MAX_ITEMS,extraKey,type ExtraItem,type ExtraMail,type ExtraReversal,type ExtraRun,type ExtraRunItem} from '../lib/extra-consumption.ts';
import {missingTable,schemaGate} from './schema-gate.ts';

const schema=schemaGate(async db=>{await db.batch([
 db.prepare('CREATE TABLE IF NOT EXISTS extra_runs(id TEXT PRIMARY KEY NOT NULL,created_at TEXT NOT NULL,payload TEXT NOT NULL)'),
 db.prepare('CREATE TABLE IF NOT EXISTS extra_reversals(op TEXT NOT NULL,material TEXT NOT NULL,payload TEXT NOT NULL,created_at TEXT NOT NULL,PRIMARY KEY(op,material))'),
]);});
const KEEP_RUNS=20;
const clean=(value:unknown,max:number)=>String(value??'').replace(/[\u0000-\u001f\u007f]/g,' ').replace(/\s+/g,' ').trim().slice(0,max);
const positive=(value:unknown)=>typeof value==='number'&&Number.isFinite(value)&&value>0&&value<1e9;

/** O portal manda a conta; só entra linha completa e de uma OP que existe na BOM. */
export function extraItems(raw:unknown,known:Map<string,Set<string>>):ExtraItem[]{
 if(!Array.isArray(raw)||raw.length>EXTRA_MAX_ITEMS)throw Error(`Envie no máximo ${EXTRA_MAX_ITEMS} itens com consumo extra.`);
 const seen=new Set<string>();
 return raw.map((entry:any):ExtraItem=>{
  const dataset=String(entry?.dataset||''),op=String(entry?.op||''),material=clean(entry?.material,40).toUpperCase(),depot=clean(entry?.depot,8),block=clean(entry?.block,200);
  if(!known.get(dataset)?.has(op))throw Error('Há uma OP que não está na BOM informada.');
  if(!/^[A-Z0-9][A-Z0-9 ./_-]{2,39}$/.test(material)||!positive(entry.extra)||!positive(entry.consumed)||!(entry.required===0||positive(entry.required))||entry.extra>entry.consumed)throw Error(`Linha inválida na OP ${op}.`);
  if(seen.has(extraKey(op,material)))throw Error(`O material ${material} veio repetido na OP ${op}.`);
  seen.add(extraKey(op,material));
  const documents=(Array.isArray(entry.documents)?entry.documents.slice(0,20):[]).map((doc:any)=>({document:String(doc?.document||''),year:String(doc?.year||''),item:String(doc?.item||''),quantity:doc?.quantity,depot:clean(doc?.depot,8)}));
  if(documents.some((doc:any)=>!/^\d{10}$/.test(doc.document)||!/^\d{4}$/.test(doc.year)||!/^\d{1,6}$/.test(doc.item)||!positive(doc.quantity)))throw Error(`Documento inválido na OP ${op}.`);
  // Documento inteiro só vale se somar exatamente o excesso.
  if(documents.length&&Math.abs(documents.reduce((sum:number,doc:any)=>sum+doc.quantity,0)-entry.extra)>1e-6)throw Error(`Os documentos da OP ${op} não somam o consumo extra.`);
  if(!block&&!/^\d{4}$/.test(depot))throw Error(`Depósito inválido na OP ${op}.`);
  return {dataset,bom:clean(entry.bom,80),op,material,description:clean(entry.description,120),unit:clean(entry.unit,8),required:entry.required,inBom:entry.inBom===true,consumed:entry.consumed,extra:entry.extra,documents,depot,...(block?{block}:{})};
 });
}
export async function saveExtraRun(db:PortalDatabase,run:ExtraRun){
 await schema.write(db);
 await db.prepare('INSERT INTO extra_runs(id,created_at,payload) VALUES(?,?,?) ON CONFLICT(id) DO UPDATE SET payload=excluded.payload').bind(run.id,run.at,JSON.stringify(run)).run();
 await db.prepare('DELETE FROM extra_runs WHERE id NOT IN (SELECT id FROM extra_runs ORDER BY created_at DESC,rowid DESC LIMIT ?)').bind(KEEP_RUNS).run();
}
export async function readExtraRun(db:PortalDatabase,id?:string):Promise<ExtraRun|null>{
 await schema.read(db);
 const statement=id?db.prepare('SELECT payload FROM extra_runs WHERE id=?').bind(id):db.prepare('SELECT payload FROM extra_runs ORDER BY created_at DESC,rowid DESC LIMIT 1');
 const row=await statement.first<{payload:string}>().catch(error=>{if(missingTable(error,'extra_runs'))return null;throw error;});
 return row?JSON.parse(row.payload):null;
}
export async function listReversals(db:PortalDatabase):Promise<Map<string,ExtraReversal>>{
 await schema.read(db);
 const result=await db.prepare('SELECT payload FROM extra_reversals ORDER BY created_at DESC LIMIT 5000').all<{payload:string}>().catch(error=>{if(missingTable(error,'extra_reversals'))return {results:[] as {payload:string}[]};throw error;});
 return new Map(result.results.map(row=>JSON.parse(row.payload) as ExtraReversal).map(entry=>[extraKey(entry.op,entry.material),entry]));
}
export async function saveReversals(db:PortalDatabase,entries:ExtraReversal[]){
 if(!entries.length)return;
 await schema.write(db);
 await db.batch(entries.map(entry=>db.prepare('INSERT INTO extra_reversals(op,material,payload,created_at) VALUES(?,?,?,?) ON CONFLICT(op,material) DO UPDATE SET payload=excluded.payload,created_at=excluded.created_at')
  .bind(entry.op,entry.material.toUpperCase(),JSON.stringify(entry),entry.at)));
}
/** A BOM passou a pedir mais do que ficou consumido: a MIGO volta a poder consumir o material. */
export async function releaseReversals(db:PortalDatabase,entries:ExtraReversal[]){
 if(!entries.length)return;
 await schema.write(db);
 await db.batch(entries.slice(0,200).map(entry=>db.prepare('DELETE FROM extra_reversals WHERE op=? AND material=?').bind(entry.op,entry.material.toUpperCase())));
}

/** Situação de cada linha antes de olhar o e-mail. */
const RETRY_MS=24*3600_000;
export function startItems(items:ExtraItem[],reversals:Map<string,ExtraReversal>,mb51At:string,last?:ExtraRun|null):ExtraRunItem[]{
 const refused=new Map((last?.items||[]).filter(item=>item.failedAt&&Date.now()-Date.parse(item.failedAt)<RETRY_MS).map(item=>[extraKey(item.op,item.material),item]));
 return items.map((item):ExtraRunItem=>{
  const before=reversals.get(extraKey(item.op,item.material)),failed=refused.get(extraKey(item.op,item.material));
  // Estornado depois desta leitura da MB51: ela ainda mostra o consumo antigo.
  if(before&&before.at>=mb51At)return {...item,state:'reversed',document:before.document,message:'Estornado; a próxima MB51 já traz o consumo novo.'};
  if(item.block)return {...item,state:'blocked',message:item.block};
  if(failed)return {...item,state:'error',failedAt:failed.failedAt,message:failed.message};
  return {...item,state:'waiting',...(before?{message:`Já foi estornado em ${new Date(before.at).toLocaleDateString('pt-BR',{timeZone:'America/Sao_Paulo'})} e voltou a ter consumo extra.`}:{})};
 });
}
export type InboxReading={scanned:number;unread:number;partial:boolean;found:Map<string,{count:number;mails:ExtraMail[]}>};
/** O que o Windows leu no Outlook: só assunto, remetente, data e o trecho que cita o material. */
export function inboxReading(raw:unknown,materials:string[]):InboxReading{
 const entry=(Array.isArray(raw)?raw[0]:null) as any,asked=new Set(materials);
 const whole=(value:unknown)=>Number.isInteger(value)&&Number(value)>=0?Number(value):-1;
 if(!entry||whole(entry.scanned)<0||whole(entry.unread)<0||!Array.isArray(entry.materials))throw Error('O Windows não devolveu a leitura da caixa de entrada.');
 const found:InboxReading['found']=new Map();
 for(const row of entry.materials.slice(0,EXTRA_MAX_ITEMS)){
  const material=String(row?.material||'');
  if(!asked.has(material))throw Error('A leitura do Outlook trouxe um material que não foi pedido.');
  const mails=(Array.isArray(row.mails)?row.mails:[]).slice(0,3).map((mail:any):ExtraMail=>({subject:clean(mail?.subject,160),from:clean(mail?.from,100),at:clean(mail?.at,30),text:clean(mail?.text,200)}));
  const count=Math.max(whole(row.count),mails.length);
  if(count>0)found.set(material,{count,mails});
 }
 return {scanned:entry.scanned,unread:entry.unread,partial:entry.partial===true,found};
}
/** Leitura incompleta não prova que não há e-mail: nesse caso nada é estornado. */
export function inboxProblem(reading:InboxReading){
 if(!reading.scanned)return 'O Outlook não devolveu nenhum e-mail da caixa de entrada.';
 if(reading.partial)return 'A caixa de entrada é grande e o robô não chegou até o fim do período.';
 if(reading.unread>Math.max(5,reading.scanned*.1))return `O Outlook não deixou ler ${reading.unread} de ${reading.scanned} e-mails.`;
 return '';
}

/** Uma linha por lançamento a estornar (D = documento inteiro, Q = quantidade na ordem com 262). */
export type ReversalLine={n:number;mode:'D'|'Q';op:string;material:string;quantity:number;depot:string;document:string;year:string;item:string};
export function reversalLines(items:ExtraRunItem[]):{line:ReversalLine;key:string}[]{
 let n=0;
 return items.flatMap((item):{line:ReversalLine;key:string}[]=>{
  const common={op:item.op,material:item.material},key=extraKey(item.op,item.material);
  return item.documents.length?item.documents.map(doc=>({key,line:{n:++n,mode:'D' as const,...common,quantity:doc.quantity,depot:doc.depot,document:doc.document,year:doc.year,item:doc.item}}))
   :[{key,line:{n:++n,mode:'Q' as const,...common,quantity:item.extra,depot:item.depot,document:'',year:'',item:''}}];
 });
}
export type ReversalOutcome={items:Map<string,{state:'reversed'|'checked'|'error'|'uncertain';document:string;message:string;refused:boolean}>;posted:ExtraReversal[];uncertain?:string};
/** Só vira "estornado" com o número do documento do SAP, e só num pedido de registro. */
export function reversalOutcome(raw:unknown,items:ExtraRunItem[],post:boolean,at:string):ReversalOutcome{
 if(!Array.isArray(raw))throw Error('O Windows não enviou o resultado do estorno.');
 const lines=reversalLines(items),answers=new Map<number,any>();
 for(const row of raw){if(!lines.some(entry=>entry.line.n===row?.n))throw Error('O estorno trouxe uma linha que não foi pedida.');answers.set(row.n,row);}
 const result:ReversalOutcome={items:new Map(),posted:[]};
 for(const item of items){
  const key=extraKey(item.op,item.material),own=lines.filter(entry=>entry.key===key).map(({line})=>{
   const row=answers.get(line.n),document=/^\d{10}$/.test(String(row?.document||''))?String(row.document):'';
   const status=!row?'missing':row.status==='posted'?(post&&document?'posted':'uncertain'):['checked','uncertain'].includes(row.status)?row.status:'error';
   return {line,status,document,message:clean(row?.message,400),lost:row?.lost===true};
  });
  const posted=own.filter(entry=>entry.status==='posted'),documents=posted.map(entry=>entry.document).join(', '),bad=own.find(entry=>entry.status==='uncertain')||own.find(entry=>entry.status==='error');
  if(posted.length)result.posted.push({op:item.op,material:item.material,quantity:posted.reduce((sum,entry)=>sum+entry.line.quantity,0),document:documents,at});
  if(own.some(entry=>entry.status==='uncertain')&&!result.uncertain)result.uncertain=`OP ${item.op}, material ${item.material}: ${bad!.message||'o SAP não confirmou o estorno.'}`;
  const state=own.some(entry=>entry.status==='uncertain')?'uncertain' as const:bad||own.some(entry=>entry.status==='missing')?'error' as const:posted.length===own.length?'reversed' as const:'checked' as const;
  const message=(posted.length&&state!=='reversed'?`Estornado só em parte (${documents}). `:'')+(bad?.message||(state==='error'?'O robô parou antes desta linha.':own.at(-1)?.message||''));
  result.items.set(key,{state,document:documents,message,refused:state==='error'&&!!bad&&!bad.lost});
 }
 return result;
}
