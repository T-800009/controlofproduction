import {canonicalMb51,documentKey,mergeMb51} from './mb51-merge.ts';
import {loadLocalMb51} from './mb51-local-store.ts';
import {FILE_FORMAT,FILE_LABEL,unpackMovements} from './mb51-file.ts';
import {zeroOrders,kobTotals,reconcileKob} from './kob-consumption.ts';
import {buildAnaMigos,type AnaMigoPair,type AnaMigos} from './ana-migos.ts';
import {convert,validateRows,type Dataset,type Row} from './materials.ts';
import {mb51Columns} from './mb51-columns.ts';
import {joinExcelMB51} from './excel-mb51.ts';
import {convertScrap,auditScrapAgainstMB51} from './scrap.ts';
import {applySapPlan,parseSapPlan,type SapPlan} from './sap-planning.ts';
import {decodeAnaSource} from './ana-client.ts';
import {stockColumns} from './stock-columns.ts';
import {stockModule} from './stock-modules.ts';
import {movementDay,orderKey} from './mb51-evidence.ts';
import {pcpMigosForOrder,validPcpOrder,type PcpMigos} from './pcp-operations.ts';

type SourcePayload={text:string;format:string|null;readAt:string;ok:boolean;status:number};
const sourceCache=new Map<string,{at:number;promise:Promise<SourcePayload>}>();
const SOURCE_CACHE_MS=30_000;

/** Deduplicates simultaneous reads and puts a hard upper bound on a stalled
 * browser request. The short cache only covers duplicate reads caused by two
 * visible panels during the same manual refresh. */
async function fetchSource(url:string):Promise<SourcePayload>{
 const now=Date.now(),cached=sourceCache.get(url);
 if(cached&&now-cached.at<SOURCE_CACHE_MS)return cached.promise;
 const promise=(async()=>{
  const response=await fetch(url,{signal:AbortSignal.timeout(30_000)});
  const text=await response.text();
  return {text,format:response.headers.get('X-Source-Format'),readAt:response.headers.get('X-Source-Read-At')||new Date().toISOString(),ok:response.ok,status:response.status};
 })();
 sourceCache.set(url,{at:now,promise});
 try{return await promise;}catch(error){if(sourceCache.get(url)?.promise===promise)sourceCache.delete(url);throw error;}
}

export function clearAutomaticCache(){sourceCache.clear();}
/** Leitura da COOIS com modelo e material do cabeçalho de cada ordem. */
export async function readChassisLabelOrders(bomId:string,fresh=false):Promise<{rows:Row[];readAt:string}>{
 const url='/api/coois?id='+encodeURIComponent(bomId);
 if(fresh)sourceCache.delete(url);
 const source=await fetchSource(url);
 if(!source.ok)throw sourceError(source);
 return {rows:decodeSource(source.text,source.format,'coois'),readAt:source.readAt};
}
export function decodeSource(text:string,format:string|null,kind:string):Row[]{
 let matrix:any[][];
 if(format==='sheets-api'){
  const data=JSON.parse(text);if(!Array.isArray(data.valueRanges))throw Error('Resposta da planilha inválida.');
  if(kind==='consumo'||(stockModule(kind)&&data.valueRanges.length>1)){
   if(kind==='consumo'&&data.valueRanges.length<3)throw Error('Colunas da MB51 incompletas.');const cols=data.valueRanges.map((v:any)=>v.values||[]);
   matrix=Array.from({length:Math.max(...cols.map((c:any[])=>c.length))},(_,i)=>cols.map((c:any[])=>c[i]?.[0]??null));
  }else matrix=data.valueRanges[0]?.values||[];
 }else if(format==='gviz'){
  const match=text.match(/setResponse\(([\s\S]*)\);?\s*$/);if(!match)throw Error('O Google não retornou dados válidos. Confira a autorização da fonte.');const data=JSON.parse(match[1]);if(data.status==='error'||!data.table)throw Error(`Aba ou colunas indisponíveis (${kind}): ${(data.errors||[]).map((e:any)=>e.detailed_message||e.message||e.reason).join('; ')||'confira o nome da aba e seu cabeçalho'}.`);
  matrix=[data.table.cols.map((c:any)=>c.label||c.id),...data.table.rows.map((r:any)=>data.table.cols.map((_:any,i:number)=>r.c[i]?.v??null))];
 }else throw Error('Servidor e interface estão em versões diferentes. Publique o pacote completo MB51-61.');
 const [headers,...values]=matrix;if(!headers)throw Error('Fonte sem cabeçalho.');
 if(kind==='consumo'){const columns=mb51Columns(headers);return values.filter(r=>r.some(v=>v!==null&&v!=='' )).map(r=>Object.fromEntries(columns.map(c=>[c.name,r[c.index]??null])));}
 const stock=stockModule(kind);
 if(stock){
  const columns=stockColumns(headers,stock.sheet),hasDepot=columns.some(column=>column.name==='Depósito');
  return values.filter(row=>row.some(value=>value!==null&&value!==''))
   .map(row=>Object.fromEntries(columns.map(column=>[column.name,row[column.index]??null])))
   .filter(row=>!stock.depot||!hasDepot||String(row['Depósito']??'').trim().replace(/\.0+$/,'').replace(/^0+/,'')===stock.depot);
 }
 return values.filter(r=>r.some(v=>v!==null&&v!=='')).map(r=>Object.fromEntries(headers.map((h,i)=>[String(h),r[i]??null])));
}
function sourceError(response:SourcePayload){
 let message='Falha na atualização manual.';
 try{message=JSON.parse(response.text).error||message;}catch{if(response.text.includes('1102'))message='O servidor excedeu os recursos. Confira se a versão MB51-61 foi publicada.';}
 return Error(message);
}
/** Joins one BOM with MB51 movements already decoded. Same rules for every BOM. */
function joinConsumption(base:Dataset,movements:Row[],origin='Google Sheets',ops=base.ops||[],exactOrder=false){
 const joined=joinExcelMB51(base.rows,ops,movements,exactOrder);
 const source=joined.formulaKey
  ?`${origin} · MB51 · Material + Ordem do SAP · ${joined.matched} movimentos 261/262 · ${joined.ignored} ignorados · ${joined.formulaFallbacks} chaves auxiliares corrigidas pelas colunas SAP`
  :`${origin} · MB51 · ${joined.matched} movimentos 261/262 · ${joined.ignored} ignorados · ${joined.duplicates} duplicatas removidas · ${joined.duplicateConflicts} conflitos`;
 validateRows(joined.rows,'consumo');
 return {joined,source};
}
/** SCRAP is optional: an absent tab is reported, never invented. */
async function readScrap(movements:Row[]):Promise<{scrap:Row[]|undefined;scrapSource:string}>{
 const scrapResponse=await fetchSource('/api/automatic?id=scrap');
 const scrapText=scrapResponse.text;
 if(!scrapResponse.ok){
  let message='A aba SCRAP não está disponível.';try{message=JSON.parse(scrapText).error||message;}catch{}
  if(scrapResponse.status===422||/aba scrap|scrap não está disponível/i.test(message))return {scrap:undefined,scrapSource:'SCRAP não configurada · duplicidades sem lançamento ficam em Conferir dados'};
  throw Error(message);
 }
 try{
  const scrapRows=decodeSource(scrapText,scrapResponse.format,'scrap');
  const scrap=convertScrap(auditScrapAgainstMB51(scrapRows,movements));
  return {scrap,scrapSource:`Google Sheets · SCRAP · ${scrap.length} lançamentos material/OP`};
 }catch(e){
  return {scrap:undefined,scrapSource:`SCRAP não configurada · ${(e as Error).message}`};
 }
}
function consumptionDataset(base:Dataset,part:ReturnType<typeof joinConsumption>&{sourceByOp?:Dataset['mb51SourceByOp']},scrap:{scrap:Row[]|undefined;scrapSource:string},readAt:string):Dataset{
 const {joined,source}=part;
 return {...base,rows:joined.rows,ops:joined.ops,source,mb51SourceByOp:part.sourceByOp,mb51Sources:undefined,mb51Until:undefined,mb51Covered:undefined,mb51ReadOps:undefined,coois:undefined,cooisSource:undefined,scrap:scrap.scrap,scrapSource:scrap.scrapSource,mb51Mode:'movement-type',mb51OrderCoverage:joined.mb51OrderCoverage,mb51Evidence:joined.mb51Evidence,updatedAt:readAt||new Date().toISOString(),sheetId:undefined,sheetName:undefined};
}
export async function readAutomatic(base:Dataset):Promise<Dataset>{
 const kind=base.id.startsWith('consumo:')?'consumo':base.id;
 if(kind==='consumo'){
  // BOM × OP is a standalone reconciliation: registered BOM + MB51 only.
  // Keep readConsumptionMany unchanged for the independent projects workflow.
  return readBomMb51(base);
 }
 const response=await fetchSource('/api/automatic?id='+encodeURIComponent(base.id));
 if(!response.ok)throw sourceError(response);
 if(response.format==='portal-stock'){const next=JSON.parse(response.text).dataset as Dataset;if(!stockModule(kind)||next?.id!==base.id||next.stockOrigin!=='sap-agent'||!Array.isArray(next.rows))throw Error('A leitura de saldos do SAP está incompleta.');validateRows(next.rows,kind);return next;}
 const rows=decodeSource(response.text,response.format,kind);
 const result=convert(rows,kind);
 validateRows(result.rows,kind);
 return {...base,rows:result.rows,ops:result.ops,source:'Google Sheets · '+(stockModule(kind)?.sheet||kind),coois:undefined,cooisSource:undefined,scrap:undefined,scrapSource:'',mb51Mode:undefined,mb51OrderCoverage:undefined,mb51Evidence:undefined,updatedAt:response.readAt||new Date().toISOString(),sheetId:undefined,sheetName:undefined};
}
export type ConsumptionResult={id:string;data?:Dataset;error?:string};
async function consumptionSource(url:string){
 const response=await fetchSource(url);
 if(!response.ok)throw sourceError(response);
 const {readAt}=response;
 if(response.format==='portal-mb51'){
  const {rows,orders}=JSON.parse(response.text);
  if(!Array.isArray(rows)||!Array.isArray(orders))throw Error('A leitura da MB51 do SAP está incompleta.');
  return {rows:rows as Row[],orders:new Set(orders.map(orderKey)),origin:'SAP',readAt};
 }
 return {rows:decodeSource(response.text,response.format,'consumo'),orders:null,origin:'Google Sheets',readAt};
}

/** A MB51 que o ADM enviou pelo site; null quando não há. */
export async function readMb51File(ops?:readonly string[]):Promise<{rows:Row[];readAt:string;version:string}|null>{
 const response=await fetchSource('/api/automatic?id=consumo:arquivo&source=arquivo');
 if(!response.ok)throw sourceError(response);
 if(response.format!==FILE_FORMAT)return null;
 const {parts,version}=JSON.parse(response.text) as {parts:string[];version:string};
 return parts.length?{rows:await unpackMovements(parts,ops),readAt:response.readAt,version}:null;
}
/** Só a MB51 que o robô leu no SAP, para saber o que o site já conhece. Vazia apenas quando ele nunca enviou uma. */
export async function readRobotMb51():Promise<Row[]>{
 const response=await fetchSource('/api/automatic?id=consumo:arquivo&source=sap');
 if(response.status===404)return [];
 if(!response.ok||response.format!=='portal-mb51')throw sourceError(response);
 const {rows}=JSON.parse(response.text);
 if(!Array.isArray(rows))throw Error('A leitura da MB51 do SAP está incompleta.');
 return rows;
}
/** Read the existing MB51 source, without recomputing the BOM or using KOB1. */
export async function readPcpMigos(op:string):Promise<PcpMigos>{
 if(!validPcpOrder(op))throw Error('Informe o número completo da OP.');
 const url='/api/automatic?id=consumo:pcp-migos';
 const primary=await consumptionSource(url);
 const source=await withReceived(primary.orders&&!primary.orders.has(orderKey(op))?await consumptionSource(url+'&source=google'):primary);
 const {found,documents,unidentified,needsReview}=pcpMigosForOrder(source.rows,op);
 return {op,documents,unidentified,needsReview,readAt:source.readAt,covered:found||Boolean(source.orders?.has(orderKey(op))),
  source:(source.origin==='SAP'?'MB51 SAP · 261/262':'MB51 · Google Sheets')+(source.received?' + '+source.received:'')};
}

type ConsumptionSource=Awaited<ReturnType<typeof consumptionSource>>;
/** O que o site já recebeu além da fonte lida: a MB51 enviada em arquivo e a última do robô. */
async function receivedMb51(primary:'SAP'|'Google Sheets'):Promise<{parts:{rows:Row[];label:string;readAt:string}[];error:string}>{
 const parts:{rows:Row[];label:string;readAt:string}[]=[];let error='';
 try{const file=await readMb51File();if(file?.rows.length)parts.push({rows:file.rows,label:FILE_LABEL,readAt:file.readAt});}
 catch(e){error=FILE_LABEL+': '+(e as Error).message;}
 if(primary!=='SAP')try{const rows=await readRobotMb51();if(rows.length)parts.push({rows,label:'Conector SAP',readAt:''});}catch{/* o robô ainda não enviou uma MB51 */}
 return {parts,error};
}
/**
 * Soma à leitura os lançamentos que só o site recebeu. Um lançamento do SAP não muda, então nada já consumido
 * se perde e o mesmo documento nunca conta duas vezes. As linhas da leitura original ficam como vieram.
 */
function addReceived(rows:Row[],received:readonly {rows:Row[]}[]):{rows:Row[];added:number[]}{
 const added=received.map(()=>0);
 if(!received.length)return {rows,added};
 const names=[...new Set(rows.slice(0,50).flatMap(row=>Object.keys(row)))],columns=rows.length?mb51Columns(names):[];
 const title=new Map(columns.map(column=>[column.name,names[column.index]]));
 const seen=new Set<string>(),unnumbered=new Set<string>();
 for(const row of rows){
  const plain=Object.fromEntries(columns.map(column=>[column.name,row[names[column.index]]])) as Row,key=documentKey(plain);
  // Sem número do documento não dá para saber o que é repetido: nessa OP vale só a leitura original.
  if(key)seen.add(key);else unnumbered.add(orderKey(plain.Ordem));
 }
 const out=[...rows];
 for(const [index,part] of received.entries())for(const row of canonicalMb51(part.rows)){
  const key=documentKey(row);
  if(!key||seen.has(key)||unnumbered.has(orderKey(row.Ordem)))continue;
  seen.add(key);added[index]++;
  out.push(Object.fromEntries(Object.entries(row).map(([name,value])=>[title.get(name)||name,value])));
 }
 return {rows:out,added};
}
async function withReceived(source:ConsumptionSource):Promise<ConsumptionSource&{received:string;notes:string}>{
 const {parts,error}=await receivedMb51(source.origin==='SAP'?'SAP':'Google Sheets'),{rows,added}=addReceived(source.rows,parts);
 const used=parts.filter((_,index)=>added[index]),orders=source.orders;
 return {...source,rows,orders,received:used.map(part=>part.label).join(' + '),notes:error,
  readAt:[source.readAt,...used.map(part=>part.readAt)].filter(Boolean).sort().at(-1)||source.readAt};
}
/** A missing OP must not send all the other orders back to an older Sheets export. */
async function joinOrderSources(base:Dataset,primary:ConsumptionSource,fallback:()=>Promise<ConsumptionSource>,exactOrder=false){
 if(!base.ops?.length)throw Error('Cadastre as OPs deste modelo na BOM do site.');
 const ops=base.ops||[],direct=ops.filter(op=>!primary.orders||primary.orders.has(orderKey(op))),remaining=ops.filter(op=>!direct.includes(op));
 const selections:{source:ConsumptionSource;ops:string[]}[]=[];
 if(direct.length)selections.push({source:primary,ops:direct});
 let fallbackError='';
 if(remaining.length){try{selections.push({source:await fallback(),ops:remaining});}catch(error){fallbackError=(error as Error).message;}}
 if(!selections.length)throw Error(fallbackError||'Não foi possível ler os movimentos destas OPs.');
 const parts=selections.map(selection=>joinConsumption(base,selection.source.rows,selection.source.origin,selection.ops,exactOrder));
 const sourceByOp:NonNullable<Dataset['mb51SourceByOp']>={};
 for(const selection of selections)for(const op of selection.ops)sourceByOp[op]={source:selection.source.origin,readAt:selection.source.readAt};
 for(const op of remaining)if(!sourceByOp[op])sourceByOp[op]={source:'Indisponível · '+fallbackError,readAt:''};
 const joined={...parts[0].joined,ops,
  rows:base.rows.map((row,index)=>({...row,consumption:Object.assign(Object.fromEntries(ops.map(op=>[op,null])),...parts.map(part=>part.joined.rows[index].consumption))})),
  mb51Evidence:Object.assign({},...parts.map(part=>part.joined.mb51Evidence)),
  mb51OrderCoverage:Object.assign(Object.fromEntries(ops.map(op=>[op,0])),...parts.map(part=>part.joined.mb51OrderCoverage)),
  matched:parts.reduce((sum,part)=>sum+part.joined.matched,0),ignored:parts.reduce((sum,part)=>sum+part.joined.ignored,0)};
 const source=selections.map(selection=>`${selection.source.origin} · ${selection.ops.length} OP(s) · ${selection.source.readAt}`).join(' / ')+(fallbackError?' · algumas OPs sem leitura: '+fallbackError:'');
 // SCRAP reconciliation sees each order from exactly the same source as its MB51 total.
 const movements=selections.flatMap(selection=>{const allowed=new Set(selection.ops.map(orderKey));return selection.source.rows.filter(row=>allowed.has(orderKey(row.Ordem??row.OP??row.Order)));});
 const origins=[...new Set(selections.map(selection=>selection.source.origin))].join(' + ');
 return {joined,source:origins+' · MB51 por OP · '+source,sourceByOp,movements,readAt:selections.map(selection=>selection.source.readAt).sort()[0]};
}

async function readSapPlan():Promise<{plan:SapPlan|null;error:string}>{
 try{
  const response=await fetchSource('/api/ana-source?sheet=ZPP009');if(!response.ok)throw sourceError(response);
  return {plan:parseSapPlan(decodeAnaSource(response.text,response.format,'ZPP009'),response.readAt),error:''};
 }catch(error){return {plan:null,error:(error as Error).message};}
}

/** Actual ZPP009 components and the freshest available MB51 are selected per order. */
export async function readConsumptionMany(bases:Dataset[]):Promise<ConsumptionResult[]>{
 const boms=bases.filter(base=>base.id.startsWith('consumo:'));
 if(!boms.length)return [];
 const url='/api/automatic?id='+encodeURIComponent(boms[0].id);
 const [primary,planning]=await Promise.all([consumptionSource(url).then(withReceived),readSapPlan()]);
 const empty=zeroOrders(planning.plan,boms);
 const ledger=empty.size?(async()=>{
  try{
   const r=await fetchSource('/api/ana-source?sheet=KOB1');
   if(!r.ok)throw sourceError(r);
   return {totals:kobTotals(decodeAnaSource(r.text,r.format,'KOB1'),empty),note:r.readAt};
  }catch(e){return {totals:null,note:(e as Error).message};}
 })():null;
 let fallback:Promise<ConsumptionSource>|undefined;
 return Promise.all(boms.map(async base=>{
  try{
   const planned=applySapPlan(base,planning.plan,planning.error);
   const part=await joinOrderSources(planned,primary,()=>fallback??=consumptionSource(url+'&source=google').then(withReceived));
   const scrap=await readScrap(part.movements).catch(error=>({scrap:undefined,scrapSource:'SCRAP não lido · '+(error as Error).message}));
   const data=consumptionDataset(planned,part,scrap,part.readAt);
   if(primary.received)data.source+=' · mais '+primary.received;
   if(primary.notes)data.source+=' · '+primary.notes;
   if(ledger&&base.ops?.some(op=>empty.has(orderKey(op)))){
    const {totals,note}=await ledger;
    if(totals)data.source+=' · KOB1 · '+reconcileKob(data,totals)+' consumos complementares · '+note;
    else if(data.sapPlanning)data.sapPlanning.error='KOB1 indisponível. Confira as OPs com consumo zerado antes de solicitar materiais. '+note;
   }
   return {id:base.id,data};
  }catch(error){return {id:base.id,error:(error as Error).message};}
 }));
}

/** Same BOM×OP source selection and 261−262 reconciliation, without adding SCRAP to the audit. */
export async function readBomMb51(base:Dataset):Promise<Dataset>{
 const url='/api/automatic?id='+encodeURIComponent(base.id);
 const rows=(base.registeredBomRows||base.rows).map(({sapRequirements,sapPlanningRequired,sapPlanningIssue,sapUnitSource,requiredSource,...row})=>row);
 const registered={...base,rows,registeredBomRows:rows,sapPlanning:undefined};
 // Every MB51 the site knows is joined: the file imported here, the SAP
 // connector snapshot and the Google Sheets tab. A posting is immutable, so the
 // union is the most complete view and an older copy can never hide a newer one.
 const parts:{rows:Row[];label:string}[]=[],notes:string[]=[],times:string[]=[],readAts=new Map<string,string>();
 const add=(rows:Row[],label:string,at:string)=>{parts.push({rows,label});times.push(at);readAts.set(label,at);};
 const local=await loadLocalMb51();
 if(local?.rows.length)add(local.rows,'Arquivo MB51 importado',local.savedAt);
 let primary:ConsumptionSource|null=null;
 try{primary=await consumptionSource(url);add(primary.rows,primary.origin==='SAP'?'Conector SAP':'Google Sheets',primary.readAt);}
 catch(error){notes.push((error as Error).message);}
 if(primary&&primary.origin!=='SAP'){
  // A MB51 do robô ficou mais velha que a planilha: entra na união do mesmo jeito.
  try{const sap=await consumptionSource(url+'&source=sap');if(sap.origin==='SAP'&&sap.rows.length)add(sap.rows,'Conector SAP',sap.readAt);}
  catch{/* sem MB51 do conector ainda */}
 }
 if(primary?.origin==='SAP'){
  try{const google=await consumptionSource(url+'&source=google');add(google.rows,'Google Sheets',google.readAt);}
  catch(error){notes.push('Google Sheets: '+(error as Error).message);}
 }
 try{const file=await readMb51File(base.ops||[]);if(file?.rows.length)add(file.rows,FILE_LABEL,file.readAt);}
 catch(error){notes.push(FILE_LABEL+': '+(error as Error).message);}
 if(!parts.length)throw Error(notes[0]||'Não foi possível ler a MB51.');
 const merged=mergeMb51(parts);
 for(const part of merged.perSource)if(part.error)notes.push(part.label+': '+part.error);
 if(!merged.rows.length)throw Error(notes[0]||'A MB51 lida não tem movimentos. Confira a aba MB51 ou importe a exportação do SAP.');
 const readAt=times.filter(Boolean).sort().at(-1)||new Date().toISOString();
 const origin=merged.perSource.filter(part=>part.rows).map(part=>`${part.label} (${part.added.toLocaleString('pt-BR')} de ${part.rows.toLocaleString('pt-BR')})`).join(' + ');
 const source:ConsumptionSource={rows:merged.rows,orders:null,origin:'MB51 unificada: '+origin+(notes.length?' · '+notes.join(' · '):''),readAt};
 const part=await joinOrderSources(registered,source,()=>Promise.reject(Error('MB51 indisponível.')),true);
 // A origem já vem completa: repetir por OP e com a hora em ISO só atrapalha quem lê.
 const joined=consumptionDataset(registered,{...part,source:`${source.origin} · ${registered.ops!.length} OPs`},{scrap:undefined,scrapSource:''},part.readAt);
 // A leitura do robô (até 12 h) lista as OPs consultadas: nelas, nenhum movimento quer dizer nenhum consumo.
 const read=primary?.origin==='SAP'?primary.orders:null;
 // Último lançamento destas OPs que o site conhece: consumo feito no SAP depois disso ainda não chegou aqui.
 // A leitura do robô e o arquivo enviado valem até a hora deles, mesmo sem lançamento no dia.
 const own=new Set(registered.ops!.map(orderKey)),day=(at='')=>at&&Number.isFinite(Date.parse(at))?new Date(at).toLocaleDateString('sv-SE'):'';
 const mb51Until=merged.rows.reduce((last,row)=>{const date=own.has(orderKey(row.Ordem))?movementDay(row['Data de lançamento']||row['Data do documento']):'';return date>last?date:last;},'');
 const mb51Covered=[mb51Until,day(readAts.get('Conector SAP')),day(readAts.get(FILE_LABEL))].sort().at(-1)!;
 return {...joined,...(mb51Until?{mb51Until,mb51Covered}:{}),mb51ReadOps:read?registered.ops!.filter(op=>read.has(orderKey(op))):[],mb51Sources:merged.perSource.filter(entry=>entry.rows).map(({label,rows,added})=>({label,rows,added,readAt:readAts.get(label)||''}))};
}



/**
 * Só a MB51 que o robô leu no SAP, sem juntar arquivo nem planilha. É a base do estorno de
 * consumo extra: uma cópia sem o número do item poderia contar um lançamento duas vezes.
 */
export async function readSapConsumption(base:Dataset):Promise<Dataset>{
 const rows=(base.registeredBomRows||base.rows).map(({sapRequirements,sapPlanningRequired,sapPlanningIssue,sapUnitSource,requiredSource,...row})=>row);
 const registered={...base,rows,registeredBomRows:rows,sapPlanning:undefined};
 const sap=await consumptionSource('/api/automatic?id='+encodeURIComponent(base.id)+'&source=sap');
 if(sap.origin!=='SAP'||!sap.rows.length)throw Error('O robô ainda não leu a MB51 no SAP.');
 const merged=mergeMb51([{rows:sap.rows,label:'Conector SAP'}]),failed=merged.perSource.find(part=>part.error);
 if(failed)throw Error(failed.error);
 const part=await joinOrderSources(registered,{...sap,rows:merged.rows,orders:null},()=>Promise.reject(Error('MB51 indisponível.')),true);
 return consumptionDataset(registered,part,{scrap:undefined,scrapSource:''},part.readAt);
}
export async function readAnaBomConsumption(base:Dataset):Promise<Dataset>{return readBomMb51(base);}

/** CHECK BOMS: uma leitura auxiliar independente, sem SCRAP nem alteração da conta KOB1 − ZPP009. */
export async function readAnaMigos(pairs:AnaMigoPair[]):Promise<AnaMigos>{
 const response=await fetchSource('/api/automatic?id=consumo:ana-migos');
 if(!response.ok)throw sourceError(response);
 const source=await withReceived({rows:decodeSource(response.text,response.format,'consumo'),orders:null,origin:'Google Sheets',readAt:response.readAt});
 return {...buildAnaMigos(source.rows,pairs),readAt:source.readAt};
}



