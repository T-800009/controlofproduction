import TableViewport from '@/components/table-viewport';
import {readAutomatic,clearAutomaticCache} from '@/lib/automatic-worker-client';
import {lazy,Suspense,useDeferredValue,useEffect,useMemo,useRef,useState} from 'react';
import type {Dataset,Row} from '@/lib/materials';
import {productionDepot,rowProductionDepot} from '@/lib/production-depots';
import {stockModule} from '@/lib/stock-modules';
import {holdUnstarted,markOkRows,shortageReport} from '@/lib/shortages';
import {autoStatuses,sapReadAt,unprovenOrders} from '@/lib/op-auto-status';
import {applyPartFlags,flagsMap,type PartFlag} from '@/lib/part-flags';
import {toast} from 'sonner';
import {scrapLabel} from '@/lib/scrap';
import {requestJson,responseError,pollRetryMs} from '@/lib/api';
import OpProgressChart from './op-progress-chart';
import Warehouse from './warehouse';
import {Mail,Plus,Pencil} from 'lucide-react';
import OpItemDialog from './op-items';
import BomQuantityDialog from './bom-quantity';
import type {GraficoEmailProps} from './grafico-email';
const GraficoEmailDialog=lazy(()=>import('./grafico-email'));
import {manualCheckKey} from '@/lib/warehouse';
import {MigoOpenPanel,migoOpenItem,useMigoOpen} from './migo-open';
import {OpStatusButton,AllOpsOkButton,type OpStatusControls} from './op-status';
import {OP_STATUS_LABELS,type OpStatuses} from '@/lib/op-status';
import MovementProof from './movement-proof';
import {movementDate,movementKey} from '@/lib/mb51-evidence';
import {paymentLabel} from '@/lib/local-mb51';
import {mb51MaterialRows} from '@/lib/mb51-materials';
import MaterialsMb51 from './materials-mb51';

/** "Enviar por e-mail" no GRÁFICO: a janela (gráficos, lista de faltas, .eml) só carrega ao clicar. */
function GraficoEmail(props:GraficoEmailProps){
 const [open,setOpen]=useState(false);
 return <><button type="button" className="grafico-email-open" onClick={()=>setOpen(true)} title="E-mail para o Warehouse com os gráficos e os materiais que faltam enviar"><Mail size={16}/>Enviar por e-mail</button>
  {open&&<Suspense fallback={null}><GraficoEmailDialog {...props} onClose={()=>setOpen(false)}/></Suspense>}</>;
}

export type ViewMode='overview'|'chart'|'warehouse'|'missing'|'complete'|'review'|'scrap'|'materials';
/** No GRÁFICO só conta a MB51: o OK manual não entra (e a referência fixa evita recalcular a cada leitura). */
const NO_CHECKS:Record<string,boolean>={};
const EMPTY_REPORT=shortageReport({id:'',name:'',revision:'',source:'',rows:[],ops:[]},null,null);
const fmt=(v:number|null|undefined)=>v===null||v===undefined?'—':v.toLocaleString('pt-BR',{maximumFractionDigits:3});
const count=(v:number)=>v.toLocaleString('pt-BR');
const pct=(value:number,total:number)=>total?Math.max(0,Math.min(100,value/total*100)):0;
const stockLabelsFor=(depot:string):Record<string,string>=>({covered_7000:`Tem no ${depot} · falta apontar`,transfer_2000:'Transferir do 2000',short_both:'Sem saldo suficiente nos dois',check_stock:'Conferir saldos',ok_marked:'OK manual'});
async function checksRequest(url:string,method:'GET'|'POST',body?:unknown):Promise<any>{const r=await fetch(url,{method,headers:body?{'Content-Type':'application/json'}:undefined,body:body?JSON.stringify(body):undefined,signal:AbortSignal.timeout(15_000)});const payload:any=await r.json().catch(()=>({}));if(!r.ok)throw responseError(r,payload,'Não foi possível salvar as marcações.');return payload;}

function StockProof({row:r}:{row:Row}){
 const depot=rowProductionDepot(r);
 return <details className="stock-proof"><summary>Ver conta {depot} + 2000</summary><div><p><b>OP {r.op} · {r.material} · {r.unit}</b></p><p>Previsto {fmt(r.required)} − consumo efetivo {fmt(r.consumedWithScrap??r.consumed)} = {fmt(r.pending)} a conferir no SAP.</p><p>Cobertura no {depot}: mínimo({fmt(r.pending)}, {fmt(r.available)}) = {fmt(r.covered)}.</p><p>Necessário do 2000: {fmt(r.pending)} − {fmt(r.covered)} = {fmt(r.request)}.</p><p>Pode transferir: mínimo({fmt(r.request)}, {fmt(r.available2000)}) = {fmt(r.transferable2000)}.</p><p>Sem saldo nos dois: {fmt(r.request)} − {fmt(r.transferable2000)} = {fmt(r.uncoveredBoth)}.</p><p>Consulta independente por OP, sem reservar estoque. Saldo negativo vale zero disponível; leitura ausente permanece desconhecida.</p></div></details>;
}

function Overview({pending,complete,review,ops,onSelect,busy,statuses,depot='7000'}:{depot?:string;statuses:OpStatuses;pending:Row[];complete:Row[];review:Row[];ops:string[];onSelect:(op:string)=>void;busy:boolean}){
 const total=pending.length+complete.length+review.length;
 const okCount=pending.filter(r=>r.okMark).length,kitCount=pending.filter(r=>r.kit&&!r.okMark).length;
 const covered=pending.filter(r=>!r.okMark&&!r.kit&&r.request===0).length;
 const request=pending.filter(r=>typeof r.request==='number'&&r.request>0).length;
 const transfer=pending.filter(r=>r.stockSituation==='transfer_2000').length;
 const shortBoth=pending.filter(r=>r.stockSituation==='short_both').length;
 const noBalance=pending.filter(r=>r.stockSituation==='check_stock').length;
 const classes=['A','B','C'].map(name=>({name,pending:pending.filter(r=>String(r.classification||'').trim().toUpperCase()===name).length,complete:complete.filter(r=>String(r.classification||'').trim().toUpperCase()===name).length}));
 const maxClass=Math.max(1,...classes.map(item=>item.pending));
 const orderSummary=ops.slice(0,10).map(op=>({op,state:statuses[op]?.status||'not_started'}));

 return <section className="overview" aria-label="Visão geral da conciliação BOM e SAP">
  <div className="overview-title"><div><h3>Resumo visual das OPs</h3><p>Previsão e consumo por material/OP, com a fonte da quantidade identificada na conferência.</p></div><span>{busy?'Atualizando saldos…':'O andamento da OP é definido manualmente no botão acima de cada ordem.'}</span></div>
  <div className="overview-metrics">
   <article className="overview-metric metric-done"><span>Atendidos no SAP</span><strong>{fmt(complete.length)}</strong><small>materiais com a quantidade da BOM atendida</small></article>
   <article className="overview-metric metric-pending"><span>Diferenças BOM × SAP</span><strong>{fmt(pending.length)}</strong><small>{okCount?`${fmt(okCount)} já marcadas OK (não pedem ao 2000)`:'diferenças entre a BOM e o consumo consultado'}</small></article>


   <article className="overview-metric metric-covered"><span>Já tem no {depot}</span><strong>{fmt(covered)}</strong><small>não precisa solicitar ao 2000; conferir apontamento</small></article>
   <article className="overview-metric metric-request"><span>Precisam do 2000</span><strong>{fmt(request)}</strong><small>{kitCount?`${fmt(kitCount)} KIT fora do pedido ao 2000`:`somente a quantidade que o ${depot} não cobre`}</small></article>
   <article className="overview-metric metric-review"><span>Conferir dados</span><strong>{fmt(review.length)}</strong><small>MB51 ou BOM sem conciliação confiável</small></article>
  </div>
  <div className="overview-grid">
   <article className="overview-panel">
    <div className="overview-panel-title"><div><h4>Situação da BOM × MB51</h4><p>Combinações material/OP no filtro atual</p></div><b>{fmt(total)}</b></div>
    <div className="stacked-bar" role="img" aria-label={`${complete.length} atendidos, ${pending.length} com diferença de consumo e ${review.length} para conferir`}>
     <span className="bar-done" style={{width:`${pct(complete.length,total)}%`}}/>
     <span className="bar-pending" style={{width:`${pct(pending.length,total)}%`}}/>
     <span className="bar-review" style={{width:`${pct(review.length,total)}%`}}/>
    </div>
    <div className="chart-legend"><span><i className="legend-done"/>Atendidos <b>{fmt(complete.length)}</b></span><span><i className="legend-pending"/>Diferenças SAP <b>{fmt(pending.length)}</b></span><span><i className="legend-review"/>Conferir <b>{fmt(review.length)}</b></span></div>
   </article>
   <article className="overview-panel">
    <div className="overview-panel-title"><div><h4>Diferenças por classe</h4><p>Pares OP/material com diferença de consumo</p></div><b>{fmt(pending.length)}</b></div>
    <div className="class-chart">{classes.map(item=><div className="class-chart-row" key={item.name}><div><b>Classe {item.name}</b><span>{fmt(item.pending)} diferenças · {fmt(item.complete)} atendidos</span></div><div className="class-track"><i style={{width:`${pct(item.pending,maxClass)}%`}}/></div><strong>{fmt(item.pending)}</strong></div>)}</div>
   </article>
   <article className="overview-panel">
    <div className="overview-panel-title"><div><h4>O que fazer com a pendência</h4><p>Primeiro {depot}; somente a diferença é consultada no 2000</p></div><b>{fmt(pending.length)}</b></div>
    <div className="stacked-bar warehouse-bar" role="img" aria-label={`${covered} cobertas pelo ${depot}, ${transfer} cobertas após transferência do 2000, ${shortBoth} sem saldo suficiente nos dois e ${noBalance} para conferir saldo`}>
     <span className="bar-done" style={{width:`${pct(covered,pending.length)}%`}}/>
     <span className="bar-transfer" style={{width:`${pct(transfer,pending.length)}%`}}/>
     <span className="bar-pending" style={{width:`${pct(shortBoth,pending.length)}%`}}/>
     <span className="bar-review" style={{width:`${pct(noBalance,pending.length)}%`}}/>
    </div>
    <div className="chart-legend"><span><i className="legend-done"/>Tem no {depot} <b>{fmt(covered)}</b></span><span><i className="legend-transfer"/>Transferir do 2000 <b>{fmt(transfer)}</b></span><span><i className="legend-pending"/>Sem saldo nos dois <b>{fmt(shortBoth)}</b></span><span><i className="legend-review"/>Conferir saldo <b>{fmt(noBalance)}</b></span></div>
    <small className="chart-footnote">Todas as classes consultam primeiro o {depot}. O 2000 mostra o que pode ser transferido pelo Warehouse. O 1500 fica separado. Cada OP consulta o mesmo saldo disponível; a visão não reserva nem promete esse saldo para várias OPs ao mesmo tempo.</small>
   </article>
   <article className="overview-panel">
    <div className="overview-panel-title"><div><h4>Andamento das OPs</h4><p>Situação registrada pelo administrador</p></div><span>Até 10 OPs · veja todas no gráfico</span></div>
    <div className="op-chart">{orderSummary.length?orderSummary.map(row=><button className={`op-chart-row operational-op-row status-${row.state}`} key={row.op} onClick={()=>onSelect(row.op)}><span className="op-chart-label"><b>OP {row.op}</b><small>{OP_STATUS_LABELS[row.state]}</small></span><strong>{row.state==='complete'?'Equipe':'→'}</strong></button>):<p className="chart-empty">Nenhuma OP neste filtro.</p>}</div>
   </article>
  </div>
 </section>;
}

export default function Shortages({data,view,onViewChange:setView,sourceReady=true,syncing=false,syncError='',opStatus,onDataChanged,onAssistantOrder,onRecheck}:{data:Dataset;view:ViewMode;onViewChange:(view:ViewMode)=>void;sourceReady?:boolean;syncing?:boolean;syncError?:string;opStatus:OpStatusControls;onDataChanged:(data:Dataset)=>Promise<void>|void;onAssistantOrder?:(order:string)=>void;onRecheck?:()=>Promise<void>}){
 const depot=productionDepot(data),stockLabels=stockLabelsFor(depot);
 const hasZppActual=false;
 const [addItemOpen,setAddItemOpen]=useState(false);
 const [quantityRow,setQuantityRow]=useState<Row|null>(null);
 const [stocks,setStocks]=useState<(Dataset|null)[]>([null,null,null]);
 const [error,setError]=useState(''),[checksError,setChecksError]=useState('');
 const [busy,setBusy]=useState(true);
 const [readAt,setReadAt]=useState('');
 const today=new Date().toLocaleDateString('sv-SE');
 const [op,setOp]=useState('all');
 useEffect(()=>{onAssistantOrder?.(op);return ()=>onAssistantOrder?.('');},[op,onAssistantOrder]);
 const [cls,setCls]=useState('all');
 const [search,setSearch]=useState('');
 const [page,setPage]=useState(0);
 const [stockFilter,setStockFilter]=useState('all');
 const [manualChecks,setManualChecks]=useState<Record<string,boolean>>({});
 // Peças KIT e removidas desta BOM (ADM marca; vale para todas as OPs).
 const [partFlags,setPartFlags]=useState<PartFlag[]>([]),[flagsBusy,setFlagsBusy]=useState('');
 const [isAdmin,setIsAdmin]=useState(false);
 const [checksLoading,setChecksLoading]=useState(true);
 const [checksReady,setChecksReady]=useState(false),[checksSaving,setChecksSaving]=useState(false);
 const [checksProgress,setChecksProgress]=useState('');
 const [auditOpen,setAuditOpen]=useState(false);
 const checksWriting=useRef(false),checksNeedSnapshot=useRef(false);
 const checksSeq=useRef(0);
 const checksRevision=useRef<number|null>(null);
 const seq=useRef(0);
 const refreshing=useRef(false);

 const rowKey=manualCheckKey;
 const migoOpen=useMigoOpen(data.id);
 useEffect(()=>{
  let alive=true;let timer:ReturnType<typeof setTimeout>|undefined;let requestInFlight=false;let failures=0,retryDelay=0;
  const sequence=++checksSeq.current;checksRevision.current=null;checksWriting.current=false;checksNeedSnapshot.current=false;setChecksSaving(false);setChecksReady(false);setChecksLoading(true);setChecksError('');setManualChecks({});
  const readSharedChecks=async(initial=false)=>{
   if(requestInFlight||checksWriting.current)return;
   requestInFlight=true;const startRevision=checksRevision.current;
   try{
    const params=new URLSearchParams({id:data.id});
    if(!initial&&!checksNeedSnapshot.current&&checksRevision.current!==null)params.set('revision',String(checksRevision.current));
    const payload=await checksRequest('/api/checks?'+params.toString(),'GET');
    if(!alive||sequence!==checksSeq.current||checksWriting.current||checksRevision.current!==startRevision)return;
    setChecksReady(true);setChecksError('');checksNeedSnapshot.current=false;failures=0;retryDelay=0;
    if(Number.isSafeInteger(payload.revision))checksRevision.current=Number(payload.revision);
    setIsAdmin(payload.role==='admin');
    if(!payload.unchanged)setManualChecks(payload.checks&&typeof payload.checks==='object'?payload.checks:{});
   }catch(error){failures++;retryDelay=pollRetryMs(error,failures);if(alive&&sequence===checksSeq.current){setIsAdmin(false);setChecksReady(false);setChecksError((error as Error).message);}}
   finally{requestInFlight=false;if(initial&&alive&&sequence===checksSeq.current)setChecksLoading(false);}
  };
  const poll=async()=>{
   await readSharedChecks(false);
   if(alive)timer=setTimeout(poll,retryDelay||(document.visibilityState==='visible'?5_000:15_000));
  };
  // Load the marks immediately, then use a tiny revision-only request every
  // five seconds. The viewer sees a new admin mark quickly without reloading
  // MB51, COOIS, SCRAP or any stock tab.
  void (async()=>{await readSharedChecks(true);if(alive)timer=setTimeout(poll,retryDelay||5_000);})();
  return()=>{alive=false;if(timer)clearTimeout(timer);};
 },[data.id,data.version]);
 const selectedManualKeys=useMemo(()=>op==='all'?[]:Object.keys(manualChecks).filter(key=>manualChecks[key]&&key.split('|',1)[0]===op),[manualChecks,op]);
 const readOps=new Set(data.mb51ReadOps||[]);
 const missingMb51Orders=Object.entries(data.mb51OrderCoverage||{}).filter(([op,count])=>count===0&&!readOps.has(op)).map(([op])=>op);
 /** The server accepts a bounded list per request. Marks are stored in pages
  * (one per OP group), so keys go sorted by OP: each chunk touches few pages and
  * costs a handful of D1 writes. If one chunk fails, what was already saved
  * stays saved and the next poll shows it. */
 const CHECK_CHUNK=5000;
 async function saveChecks(input:string[],checked:boolean){
  if(!isAdmin||!input.length||checksWriting.current)return false;
  const keys=[...input].sort();
  const sequence=checksSeq.current;checksWriting.current=true;setChecksSaving(true);
  const done:string[]=[];
  try{
   for(let i=0;i<keys.length;i+=CHECK_CHUNK){
    const chunk=keys.slice(i,i+CHECK_CHUNK);
    if(keys.length>CHECK_CHUNK)setChecksProgress(`Salvando ${Math.min(i+chunk.length,keys.length).toLocaleString('pt-BR')} de ${keys.length.toLocaleString('pt-BR')}…`);
    const payload=await checksRequest('/api/checks?id='+encodeURIComponent(data.id),'POST',{id:data.id,keys:chunk,checked});
    if(sequence!==checksSeq.current)return false;
    if(Number.isSafeInteger(payload.revision))checksRevision.current=Number(payload.revision);
    done.push(...chunk);
   }
   setChecksError('');return true;
  }catch(error){
   if(sequence===checksSeq.current)setChecksError((error as Error).message+(done.length?` ${done.length.toLocaleString('pt-BR')} de ${keys.length.toLocaleString('pt-BR')} marcações já foram salvas; clique novamente para concluir.`:''));
   return false;
  }finally{
   if(sequence===checksSeq.current){
    checksNeedSnapshot.current=true;
    if(done.length)setManualChecks(current=>{const next={...current};for(const key of done){if(checked)next[key]=true;else delete next[key];}return next;});
    checksWriting.current=false;setChecksSaving(false);setChecksProgress('');
   }
  }
 }
 function toggleManual(row:Row){
  if(!isAdmin||row.completion==='complete')return;
  const key=rowKey(row);
  void saveChecks([key],!manualChecks[key]);
 }
 /** Limpa apenas as chaves OP/material/unidade da ordem selecionada, inclusive fora dos filtros. */
 async function clearSelectedOpChecks(){
  if(op==='all'||!isAdmin||!checksReady||checksWriting.current||checksSaving||opStatus.loading||!!opStatus.saving||!opStatus.canEdit)return;
  const selected=op,keys=[...selectedManualKeys],closed=opStatus.states[selected]?.status==='complete';
  if(!keys.length&&!closed){toast.info('Esta OP não tem OKs manuais para remover.');return;}
  if(typeof window!=='undefined'&&!window.confirm(`Remover todos os OKs manuais da OP ${selected}?\n\n${keys.length.toLocaleString('pt-BR')} marcações individuais serão removidas${closed?' e esta OP será reaberta':''}. Os OKs SAP automáticos e as demais OPs permanecem intactos.`))return;
  const sequence=checksSeq.current;
  if(keys.length&&!await saveChecks(keys,false))return;
  if(sequence!==checksSeq.current)return;
  if(closed&&!await opStatus.saveMany([selected],'not_started')){toast.error('Não foi possível reabrir a OP. Tente novamente.');return;}
  if(sequence===checksSeq.current)toast.success(`OKs manuais removidos da OP ${selected}. OKs SAP preservados.`);
 }

 async function readStock(id:string){
  const module=stockModule(id);
  if(!module)throw Error(`Depósito ${id} indisponível.`);
  // /api/automatic already returns the SAP snapshot or reads the stock tab.
  // A preceding /api/data download duplicates the same rows and can time out
  // before the current source is even requested.
  return readAutomatic({id,name:module.name,revision:'',source:'',rows:[]});
 }
 async function refresh(){
  if(!sourceReady||refreshing.current)return;
  refreshing.current=true;
  clearAutomaticCache();
  const n=++seq.current;setBusy(true);setError('');const errors:string[]=[];
  // The 7000/2000 balances are the only sources used to decide a Warehouse
  // request. Load those first so the report becomes usable without waiting on
  // the informational 1500 tab.
  const primary=await Promise.all([depot,'2000'].map(async id=>{try{return await readStock(id);}catch(e){errors.push(`Depósito ${id}: ${(e as Error).message}`);return null;}}));
  if(n!==seq.current){refreshing.current=false;return;}
  setStocks([primary[0],primary[1],null]);setError(errors.join(' '));setReadAt(new Date().toLocaleString('pt-BR'));setBusy(false);
  // 1500 is displayed as a reference only and never affects coverage. Read
  // it after the first paint so a slow/absent tab cannot block the dashboard.
  try{
   const reference=await readStock('1500');
   if(n===seq.current)setStocks(previous=>[previous[0],previous[1],reference]);
  }catch(e){if(n===seq.current)setError(previous=>[previous,`Depósito 1500: ${(e as Error).message}`].filter(Boolean).join(' '));}
  finally{if(n===seq.current)refreshing.current=false;}
 }
 useEffect(()=>{
  setStocks([null,null,null]);setError('');
  // Let the MB51/COOIS/SCRAP sync finish before opening the two stock reads.
  // This avoids six simultaneous Google requests on the first paint while
  // the old report remains visible to the user.
  if(!sourceReady||syncing){setBusy(false);return;}
  void refresh();
  return()=>{seq.current++;refreshing.current=false;};
 },[data.id,depot,sourceReady,syncing]);
 // Depósitos novos do robô: relê os saldos sem ninguém clicar.
 const stockSeen=useRef(opStatus.stockAt);
 useEffect(()=>{
  if(stockSeen.current===opStatus.stockAt)return;
  const first=!stockSeen.current;stockSeen.current=opStatus.stockAt;
  if(!first&&sourceReady&&!syncing)void refresh();
 },[opStatus.stockAt,sourceReady,syncing]);
 useEffect(()=>{setOp('all');setPage(0)},[data.id]);
 useEffect(()=>setPage(0),[op,cls,search,view,stockFilter]);

 // Do not expand every BOM × OP combination before a manual source update.
 useEffect(()=>{
  let alive=true;setPartFlags([]);
  requestJson('/api/part-flags?id='+encodeURIComponent(data.id)).then(payload=>{if(alive)setPartFlags(Array.isArray(payload?.flags)?payload.flags:[]);}).catch(()=>{});
  return()=>{alive=false;};
 },[data.id]);
 const sapReport=useMemo(()=>sourceReady?shortageReport(data,depot==='7000'?stocks[0]:null,stocks[2],stocks[1],depot==='7001'?stocks[0]:null,true):EMPTY_REPORT,[data,stocks,sourceReady,depot]);
 // OP que o robô leu sem nenhum consumo e que não começou: não é diferença nem dado para conferir.
 const baseReport=useMemo(()=>holdUnstarted(sapReport,data,opStatus.states),[sapReport,data,opStatus.states]);
 // Peça removida sai de tudo; peça KIT continua na conferência, mas não pede ao 2000.
 const flaggedReport=useMemo(()=>applyPartFlags(baseReport,flagsMap(partFlags)),[baseReport,partFlags]);
 // Item marcado OK (ADM) ou de OP concluída: fica na lista para auditoria, mas não pede ao 2000 e conta 100% no gráfico.
 const mb51Report=useMemo(()=>applyPartFlags(baseReport,flagsMap(partFlags.filter(flag=>flag.removed))),[baseReport,partFlags]);
 const report=useMemo(()=>view==='warehouse'?markOkRows(flaggedReport,manualChecks,opStatus.states):view==='chart'?mb51Report:markOkRows(mb51Report,manualChecks,{}),[view,mb51Report,flaggedReport,manualChecks,opStatus.states]);
 const okAudit=useMemo(()=>{
  const seen=new Set<string>();let confirmed=0,manualConfirmed=0,pending=0,review=0,automatic=0;const discrepancies:Row[]=[];
  for(const row of baseReport.allRows){const key=rowKey(row);seen.add(key);const marked=!!manualChecks[key]||opStatus.states[String(row.op)]?.status==='complete';
   if(row.completion==='complete'){automatic++;if(marked)manualConfirmed++;}
   if(!marked)continue;
   if(row.completion==='complete')confirmed++;else {if(row.completion==='review')review++;else pending++;discrepancies.push(row);}
  }
  const orphan=Object.keys(manualChecks).filter(key=>manualChecks[key]&&!seen.has(key)).length;
  return {automatic,confirmed,manualConfirmed,pending,review,orphan,discrepancies};
 },[baseReport,manualChecks,opStatus.states]);
 const auditReady=sourceReady&&!syncing;
 // A cada leitura da MB51 ou OK manual: a OP fica verde se está completa e amarela se falta algo.
 const autoTried=useRef('');
 useEffect(()=>{
  const key=[data.id,data.updatedAt,Object.values(manualChecks).filter(Boolean).length].join('|');
  if(!isAdmin||!checksReady||checksSaving||!auditReady||busy||opStatus.loading||opStatus.saving||!opStatus.canEdit||!data.mb51Sources?.length||autoTried.current===key)return;
  autoTried.current=key;
  const input={rows:mb51Report.allRows,ops:data.ops||[],statuses:opStatus.states,checks:manualChecks};
  void opStatus.saveAuto(autoStatuses(input),{check:unprovenOrders(input),...sapReadAt(data)}).then(applied=>{
   const green=applied.filter(change=>change.status==='complete').length,yellow=applied.length-green;
   if(yellow)toast.info(yellow===1?'1 OP ficou amarela: falta material.':`${yellow} OPs ficaram amarelas: falta material.`);
   if(green)toast.success(green===1?'1 OP ficou verde: nada em falta.':`${green} OPs ficaram verdes: nada em falta.`);
  });
 },[data,mb51Report,manualChecks,checksReady,checksSaving,isAdmin,auditReady,busy,opStatus]);

 const showMaterialsIndex=sourceReady&&view!=='chart'&&view!=='warehouse';
 const materialRows=useMemo(()=>showMaterialsIndex?mb51MaterialRows(data,report.allRows,report.removedParts.map(part=>part.material)):[],[showMaterialsIndex,data,report]);
 async function setPartFlag(material:string,description:string,change:{kit?:boolean;removed?:boolean}){
  if(!isAdmin||flagsBusy)return;
  const code=material.trim();
  if(change.removed&&typeof window!=='undefined'&&!window.confirm(`Remover a peça ${code}${description?` (${description})`:''} desta BOM?\n\nEla sai da conferência, do WAREHOUSE, dos gráficos e do e-mail em todas as OPs. Dá para restaurar em Peças removidas.`))return;
  setFlagsBusy(code);
  try{
   const payload=await requestJson('/api/part-flags?id='+encodeURIComponent(data.id),{id:data.id,material:code,...change});
   setPartFlags(Array.isArray(payload?.flags)?payload.flags:[]);
   toast.success(change.removed===true?`Peça ${code} removida desta BOM.`:change.removed===false?`Peça ${code} restaurada.`:change.kit?`Peça ${code} marcada como KIT: não pede ao 2000.`:`Peça ${code} não é mais KIT.`);
  }catch(error){toast.error((error as Error).message);}
  finally{setFlagsBusy('');}
 }
 function rowActions(row:Row){
  if(row.mb51Only)return null;
  const marked=!!manualChecks[rowKey(row)];
  const automatic=row.completion==='complete';
  return <div className="part-actions">
   {!automatic&&(isAdmin
    ?<button type="button" className={`part-ok${marked?' is-on':''}`} aria-pressed={marked} disabled={!checksReady||checksSaving||syncing} aria-label={`${marked?'Desfazer OK manual':'Marcar OK manual'} do material ${row.material} na OP ${row.op}`} onClick={()=>void saveChecks([rowKey(row)],!marked)}>{marked?'✓ OK manual':'Marcar OK'}</button>
    :<span className={`manual-state${marked?' is-on':''}`}>{marked?'✓ OK manual':'Pendente'}</span>)}
   {isAdmin&&<button type="button" className="part-remove" disabled={!!flagsBusy||syncing} aria-label={`Remover material ${row.material} de todas as OPs desta BOM`} onClick={()=>void setPartFlag(row.material,row.description,{removed:true})}>Remover das OPs</button>}
  </div>;
 }
 const deferredSearch=useDeferredValue(search);
 const filteredSets=useMemo(()=>{
  const normalizedSearch=deferredSearch.toLowerCase();
  const matches=(r:Row)=>(op==='all'||r.op===op)&&(cls==='all'||String(r.classification||'').trim().toUpperCase()===cls)&&`${r.material||''} ${r.description||''} ${r.op||''}`.toLowerCase().includes(normalizedSearch);
  return {
   materials:materialRows.filter(row=>(op==='all'||row.op===op)&&(cls==='all'||String(row.classification||'').trim().toUpperCase()===cls)&&row.mb51Search.includes(normalizedSearch)),
   missing:report.rows.filter(matches),
   complete:report.completed.filter(matches),
   review:report.reviewRows.filter(matches),
   scrap:report.scrapRows.filter(matches)
  };
 },[report,materialRows,op,cls,deferredSearch]);
 const stockCounts=useMemo(()=>Object.fromEntries(Object.keys(stockLabels).map(key=>[key,filteredSets.missing.filter(row=>row.stockSituation===key).length])),[filteredSets.missing,depot]);
 const visibleMissing=filteredSets.missing;
 const fromWarehouse=visibleMissing.filter(r=>!r.okMark&&!r.kit&&r.transferable2000>0);
 const noWarehouse=visibleMissing.filter(r=>!r.okMark&&!r.kit&&r.uncoveredBoth>0&&r.transferable2000===0);
 const visibleComplete=filteredSets.complete;
 const visibleReview=filteredSets.review;
 const visibleScrap=filteredSets.scrap;
 const sapCounts=useMemo(()=>{
  const matches=(row:Row)=>(op==='all'||row.op===op)&&(cls==='all'||String(row.classification||'').trim().toUpperCase()===cls)&&`${row.material||''} ${row.description||''} ${row.op||''}`.toLowerCase().includes(deferredSearch.toLowerCase());
  return {pending:baseReport.rows.filter(matches).length,complete:baseReport.completed.filter(matches).length,review:baseReport.reviewRows.filter(matches).length};
 },[baseReport,op,cls,deferredSearch]);
 const localMb51=true;
 const [payment,setPayment]=useState('Todos');
 const byPayment=useMemo(()=>{
  const groups=new Map<string,Row[]>([['Todos',filteredSets.materials]]);
  if(localMb51&&view==='materials')for(const row of filteredSets.materials){
   const label=paymentLabel(row);
   if(!groups.has(label))groups.set(label,[]);
   groups.get(label)!.push(row);
  }
  return groups;
 },[filteredSets.materials,localMb51,view]);
 const filtered=view==='materials'?(localMb51?byPayment.get(payment)||[]:filteredSets.materials):view==='missing'?stockFilter==='available2000'?fromWarehouse:stockFilter==='none2000'?noWarehouse:visibleMissing.filter(row=>stockFilter==='all'||row.stockSituation===stockFilter):view==='complete'?visibleComplete:view==='review'?visibleReview:view==='scrap'?visibleScrap:[];
 const overviewRows=[...visibleMissing,...visibleComplete,...visibleReview];
 // Items already attended by MB51 need no manual OK: leaving them out avoids
 // thousands of useless shared writes when marking a whole view.
 const bulkVisibleRows=view==='overview'?overviewRows:filtered;
 const bulkRows=bulkVisibleRows.filter(row=>!row.mb51Only&&row.completion!=='complete'&&opStatus.states[String(row.op)]?.status!=='complete');
 const bulkMarkedCount=bulkRows.filter(row=>!!manualChecks[rowKey(row)]).length;
 function markAllVisible(){
  if(!isAdmin)return;
  if(checksWriting.current||checksSaving){toast.info('As marcações estão sendo salvas. Aguarde a conclusão.');return;}
  if(checksLoading||!checksReady){toast.info('Aguarde o carregamento das marcações e clique novamente.');return;}
  if(!sourceReady||syncing){toast.info(syncing?'Os dados estão sendo atualizados. Aguarde a conclusão.':'Clique em Atualizar dados para carregar os itens desta BOM.');return;}
  const toMark=bulkRows.filter(row=>!manualChecks[rowKey(row)]);
  if(!toMark.length){
   toast.info(!bulkVisibleRows.length?'Nenhum item encontrado nos filtros atuais.':bulkRows.length?'Todos os itens desta seleção já estão marcados como OK.':'Todos os itens desta seleção já estão atendidos no SAP ou pertencem a OPs concluídas.');
   return;
  }
  const label=`os ${toMark.length.toLocaleString('pt-BR')} itens ainda não atendidos desta ${view==='overview'?'visão':'lista'}`;
  if(typeof window!=='undefined'&&!window.confirm(`Marcar como OK ${label}?\n\nA marcação será compartilhada com a equipe e ficará bloqueada para usuários de consulta.`))return;
  void saveChecks(toMark.map(rowKey),true);
 }
 const allOps=useMemo(()=>[...new Set((data.ops?.length?data.ops:report.allRows.map(r=>String(r.op))).map(String))],[data.ops,report]);
 const pages=Math.max(1,Math.ceil(filtered.length/25)),current=Math.min(page,pages-1);
 const opStats=useMemo(()=>{
  const stats=new Map<string,{missing:number;complete:number;review:number}>();
  const add=(rows:Row[],field:'missing'|'complete'|'review')=>{for(const row of rows){const key=String(row.op||'');const current=stats.get(key)||{missing:0,complete:0,review:0};current[field]++;stats.set(key,current);}};
  add(report.rows,'missing');add(report.completed,'complete');add(report.reviewRows,'review');
  return stats;
 },[report]);
 const opCounts=(value:string)=>opStats.get(value)||{missing:0,complete:0,review:0};
 function selectOrder(value:string){const counts=opCounts(value);if(baseReport.unstarted.includes(value)){setOp(value);setStockFilter('all');setView('materials');return;}setOp(value);setStockFilter('all');setView(view==='materials'?'materials':counts.missing?'missing':counts.review?'review':'complete');}
 function selectChartOrder(value:string){setCls('all');setSearch('');selectOrder(value);}

 async function exportExcel(){
  const x=await import('xlsx');
  const exportRows=view==='overview'?overviewRows:filtered;
  const sheet=x.utils.json_to_sheet(exportRows.map(r=>({
   OP:r.op,SAP:r.material,Descrição:r.description,Classe:r.classification,UMB:r.unit,
   'Qtd. BOM':r.required,'Qtd. BOM original':r.originalRequired??r.required,'Quantidade corrigida':r.quantityCorrected?'Sim':'Não','Consumido MB51':r.consumed,'Diferença de consumo BOM × MB51':r.pending,'Excesso acima da BOM':r.overage?'Sim':'Não','Fonte do consumo':r.consumptionSource||'—',
   'Fonte da previsão':r.requiredSource||'BOM cadastrada','Previsto cadastrado':r.portalRequired??r.originalRequired??r.required,
   'Fonte MB51 desta OP':data.mb51SourceByOp?.[r.op]?.source||data.source,'Leitura MB51 desta OP':data.mb51SourceByOp?.[r.op]?.readAt||data.updatedAt||'',
   'Saídas 261':data.mb51Evidence?.[movementKey(r.material,r.op)]?.issued??null,'Estornos 262':data.mb51Evidence?.[movementKey(r.material,r.op)]?.reversed??null,'Registros MB51':data.mb51Evidence?.[movementKey(r.material,r.op)]?.count??0,
   'Origem do material':r.mb51Only?'Fora da BOM · MB51':'BOM',['Saldo '+depot+' (produção)']:r.sProduction,'Depósito produção':depot,'Saldo 2000 (Warehouse)':r.s2000,'Saldo 1500 (referência)':r.s1500,['Disponível '+depot]:r.available,'Disponível 2000':r.available2000,
   ['Coberto no '+depot]:r.covered,'Necessário do 2000':r.request,'Pode transferir do 2000':r.transferable2000,['Sem saldo '+depot+' + 2000']:r.uncoveredBoth,'Situação do saldo':r.mb51Only?'Fora da BOM':r.completion==='review'?'Conferir dados':stockLabels[r.stockSituation]||'Consumo atendido','Itens da BOM consolidados':r.bomLines,
   'Status manual da OP':OP_STATUS_LABELS[opStatus.states[r.op]?.status||'not_started'],'Marcação manual':manualChecks[rowKey(r)]?'Sim':'Não','KIT':r.kit?'Sim':'Não',Status:r.mb51Only?'Fora da BOM':r.completion,Orientação:r.action
  })));
  sheet['!cols']=[{wch:18},{wch:18},{wch:45},{wch:9},{wch:9},{wch:14},{wch:16},{wch:18},{wch:18},{wch:18},{wch:14},{wch:14},{wch:25},{wch:18},{wch:24},{wch:18},{wch:14},{wch:70}];
  const book=x.utils.book_new();x.utils.book_append_sheet(book,sheet,view==='materials'?'Materiais_OPs':view==='overview'?'Visao_Geral':view==='missing'?'Pendencias':view==='complete'?'Concluidos':view==='scrap'?'Scrap_Duplicidades':'Conferir');
  if(view==='materials'){
   const seen=new Set<string>();
   const documents=exportRows.flatMap(row=>{
    const key=movementKey(row.material,row.op);if(seen.has(key))return [];seen.add(key);
    return (data.mb51Evidence?.[key]?.documents||[]).map(doc=>({OP:row.op,SAP:row.material,Descrição:row.description,MIGO:doc.document,Ano:doc.year,Item:doc.item,Movimento:doc.type,'Quantidade com sinal':doc.quantity,UMB:doc.unit||row.unit,Depósito:doc.depot,Data:movementDate(doc.date)}));
   });
   const migos=x.utils.json_to_sheet(documents,{header:['OP','SAP','Descrição','MIGO','Ano','Item','Movimento','Quantidade com sinal','UMB','Depósito','Data']});
   migos['!cols']=[{wch:18},{wch:18},{wch:45},{wch:18},{wch:8},{wch:8},{wch:12},{wch:20},{wch:9},{wch:12},{wch:14}];
   x.utils.book_append_sheet(book,migos,'MIGOs_MB51');
  }
  const info=x.utils.aoa_to_sheet([
   ['Modelo',data.name],['Revisão',data.revision],['Consulta',readAt],['Origem BOM × SAP',data.source||'Não disponível'],
   ['Regra MB51','261 conta como consumo, 262 desconta estorno e outros tipos são ignorados.'],
   ['Materiais repetidos na BOM','Linhas com o mesmo SAP e unidade são somadas; o consumo MB51 correspondente entra uma vez por OP.'],
   ['Regra dos depósitos',`Primeiro ${depot}, em todas as classes. Necessário do 2000 = máximo(pendência de consumo − disponível ${depot}, 0). Transferível = mínimo(necessário do 2000, disponível 2000). Sem saldo nos dois = necessário − transferível. Cada OP consulta o mesmo saldo, sem reserva entre ordens.`],
   ['Regra do 1500',`Exibido separadamente; não substitui o saldo dos depósitos 2000 ou ${depot}.`],
   [depot,stocks[0]?.source||'Não disponível',stocks[0]?.updatedAt||'Sem data'],
   ['2000',stocks[1]?.source||'Não disponível',stocks[1]?.updatedAt||'Sem data'],
   ['1500',stocks[2]?.source||'Não disponível',stocks[2]?.updatedAt||'Sem data'],
   
   ['Combinações para conferência',report.unknown],['Visão',view]
  ]);
  x.utils.book_append_sheet(book,info,'Criterios');
  const filename=view==='materials'?'Materiais-OPs-MIGOs.xlsx':view==='overview'?'Resumo-BOM-SAP.xlsx':view==='missing'?'Pendencias-OP.xlsx':view==='complete'?'Concluidos-OP.xlsx':view==='scrap'?'Scrap-Duplicidades.xlsx':'Conferir-MB51.xlsx';
  x.writeFile(book,filename);
 }

 if(view==='warehouse')return <section className="shortages panel warehouse-screen">
  <div className="panel-head"><div><h2>{data.name} · {data.revision}</h2><p>Todas as OPs desta BOM</p></div><button disabled={busy||!sourceReady} onClick={refresh}>{busy?'Consultando…':'Atualizar depósitos'}</button></div>
  {(error||checksError)&&<div className="notice" role="alert">{[error,checksError].filter(Boolean).join(' ')}</div>}
  {!sourceReady?<div className="empty source-wait" role="status"><h3>{syncing?'Conferindo a MB51 atual…':'Atualize as fontes para montar o resumo'}</h3><p>Clique em Atualizar dados no topo. O resumo usa a MB51, os saldos e as marcações do administrador.</p></div>:<Warehouse key={data.id} rows={report.allRows} data={data} stocks={stocks} statuses={opStatus.states} checks={manualChecks} ready={!busy&&!opStatus.loading&&!opStatus.error&&checksReady&&!checksSaving&&!checksError} onSelect={selectChartOrder}/>}
 </section>;

 const tabLabel=view==='materials'?'Todos os materiais / MIGOs':view==='chart'?'Gráfico por OP':view==='overview'?'Visão geral':view==='missing'?'Diferenças BOM × SAP':view==='complete'?'Atendidos no SAP':view==='scrap'?'SCRAP / duplicidades':'Conferir dados';

 const movementNote='BOM cadastrada × MB51: material + ordem, saídas 261 menos estornos 262. Estoques e marcações manuais não alteram o consumo.';
 return <section className={`shortages panel${view==='chart'?' chart-screen':''}`}>
  <div className="panel-head"><div><h2>{tabLabel}</h2><p><b className="active-bom">{data.name} · {data.revision}</b> · {op==='all'?`Todas as ${(data.ops||[]).length} OPs desta BOM`:`OP ${op} · ${OP_STATUS_LABELS[opStatus.states[op]?.status||'not_started']}`}</p></div><div className="actions" hidden={view==='chart'}><button disabled={busy||!sourceReady} onClick={refresh}>{busy?'Consultando…':'Atualizar depósitos'}</button><button disabled={busy||!sourceReady||!overviewRows.length} onClick={exportExcel}>Exportar resumo</button>{isAdmin&&<button type="button" className="op-item-add" disabled={syncing} onClick={()=>setAddItemOpen(true)}><Plus size={16}/>Adicionar item à OP</button>}{isAdmin&&<button className="manual-bulk" type="button" aria-busy={checksLoading||checksSaving||syncing} onClick={markAllVisible} title="Marca como OK os itens pendentes da lista filtrada">{checksProgress||(bulkMarkedCount===bulkRows.length&&bulkRows.length?'Tudo marcado como OK':`Marcar tudo como OK (${bulkRows.length.toLocaleString('pt-BR')})`)}</button>}<button type="button" disabled={syncing||checksSaving||busy} onClick={()=>{setAuditOpen(true);if(onRecheck)void onRecheck();}}>Reconfirmar todos os OKs</button>{!isAdmin&&<span className="permission-note">Somente leitura</span>}</div></div>
  {auditOpen&&view!=='chart'&&<section className="notice shortage-explanation" role="status"><div className="actions"><b>Auditoria de OKs · BOM inteira (todos os filtros)</b><button type="button" onClick={()=>setAuditOpen(false)}>Fechar auditoria</button></div>{!auditReady?<p>{syncing||busy?'Atualizando fontes SAP…':'Auditoria indisponível: atualize os dados e confira a sincronização das marcações.'}</p>:<><p>Fonte: {data.source} · leitura {data.updatedAt||'não informada'}. Os resultados usam a previsão e o consumo da linha, sem considerar a marcação manual como evidência SAP.</p><p><b>{fmt(okAudit.automatic)} OKs automáticos SAP</b> · {fmt(okAudit.confirmed)} OKs manuais/OP também confirmados · <b>{fmt(okAudit.pending)} OKs manuais/OP com diferença SAP</b> · {fmt(okAudit.review)} OKs sem dados suficientes · {fmt(okAudit.orphan)} marcações sem linha ativa.</p>{okAudit.discrepancies.length>0&&<details open><summary>OKs não comprovados pelo SAP ({fmt(okAudit.discrepancies.length)})</summary><div style={{maxHeight:240,overflow:'auto'}}>{okAudit.discrepancies.slice(0,100).map((r,i)=><p key={rowKey(r)+':'+i}><button type="button" className="text-button" onClick={()=>{setCls('all');setSearch(String(r.material));setOp(String(r.op));setStockFilter('all');setView(r.completion==='review'?'review':'missing');}}>OP {r.op} · {r.material}</button> · Previsto {fmt(r.required)} · Consumo {fmt(r.consumedWithScrap)} · {r.completion==='review'?'Conferir dados':`Diferença ${fmt(r.pending)}`}</p>)}</div>{okAudit.discrepancies.length>100&&<p>Exibindo os primeiros 100 itens; os totais incluem todos. Consulte Diferenças BOM × SAP e Conferir dados para os demais.</p>}</details>}<p>Marcações manuais não são comprovantes de consumo. Selecione uma OP e use Remover OKs desta OP para limpar suas dispensas; os OKs SAP continuam verdes.</p></>}</section>}
  {view!=='chart'&&<details className="shortage-details"><summary>Fontes e critérios de cálculo</summary><div className="stock-rule-banner"><div><b>1 · Conferir consumo da OP</b><span>BOM − MB51</span></div><div><b>2 · Usar o saldo do {depot}</b><span>Se cobre, não solicitar ao 2000</span></div><div><b>3 · Conferir o restante no 2000</b><span>Mostrar quanto pode transferir e quanto falta nos dois</span></div></div><div className="shortage-sources"><span><b>BOM × SAP</b> · {data.source} · {data.updatedAt||'data não informada'}</span>{[depot,'2000','1500'].map((id,i)=><span key={id}><b>Depósito {id}</b> · {stocks[i]?.rows.length?`${stocks[i]?.source} · ${stocks[i]?.updatedAt||'data não informada'}`:'Base indisponível / não importada'}</span>)}<span>Consulta: {readAt||'—'}</span><span>Fontes pesadas: somente ao clicar em Atualizar · marcações: sincronização leve</span><span>{isAdmin?'Perfil: administrador · pode editar a BOM':'Perfil: consulta'}</span></div>{sourceReady&&<div className="notice shortage-explanation"><b>Como ler este painel:</b> {movementNote} As diferenças de consumo representam combinações Material/OP; não comprovam falta física. A diferença utiliza exclusivamente a MB51. Em todas as classes, o {depot} cobre primeiro; o 2000 é consultado somente para o restante. O 1500 fica separado. SCRAP, KOB1, ZPP009 e OKs manuais não alteram o consumo MB51. OK manual dispensa a solicitação ao 2000, mantendo a diferença SAP visível. Remover das OPs exclui a peça de todas as OPs desta BOM até ser restaurada. Nas linhas, verde = consumo atendido na MB51; azul = há saldo no {depot}, com consumo a conferir; amarelo = há saldo para transferir do 2000; vermelho = saldo insuficiente nos dois; cinza = dados a conferir. As marcações ficam salvas no servidor e aparecem para todos, mas só o administrador pode alterá-las. {report.unknown>0&&`${report.unknown} combinações material/OP precisam de conferência; veja a aba Conferir dados.`}</div>}</details>}
  {(error||checksError)&&<div className="notice" role="alert">{[error,checksError].filter(Boolean).join(' ')}</div>}
  {view!=='chart'&&<MigoOpenPanel orders={migoOpen} op={op} done={order=>opStatus.states[order]?.status==='complete'} onSelect={selectOrder}/>}
  {!sourceReady&&view!=='chart'?<div className="empty source-wait" role="status"><h3>{syncing?'Conferindo a MB51 atual…':'A conciliação MB51 ainda não foi atualizada'}</h3><p>{syncError?`${syncError} Os resultados antigos ficam ocultos até uma leitura válida.`:'Clique em Atualizar no topo para ler a MB51 e consultar os saldos dos materiais pendentes.'}</p></div>:<>

  {sourceReady&&!!data.mb51Until&&(data.mb51Covered||'')<today&&<div className="notice mb51-coverage-note" role="status"><b>{`Último lançamento destas OPs na MB51 lida: ${data.mb51Until.split('-').reverse().join('/')}.`}</b> <span>Se houve consumo no SAP depois disso, ele ainda aparece aqui como falta. Envie a MB51 de hoje em Atualizar saldos, no botão Enviar MB51 nova.</span></div>}
  {sourceReady&&baseReport.sparseMb51Orders.length>0&&<div className="notice mb51-coverage-note" role="alert"><b>MB51 possivelmente filtrada ou incompleta.</b><p>{baseReport.sparseMb51Orders.length} OP(s) de uma BOM extensa têm somente um material localizado (ou nenhum movimento válido de material) na leitura do Google Sheets. As diferenças dessas OPs ficam em Conferir dados, não em faltas confirmadas. Exporte a MB51 do SAP sem filtro de material, com o período completo da OP, e use Adicionar MB51.</p>{op!=='all'&&baseReport.sparseMb51Orders.includes(op)&&<p><b>OP {op}: não há base suficiente para confirmar o total de faltas.</b></p>}</div>}
  {sourceReady&&missingMb51Orders.length>0&&<div className="notice mb51-coverage-note"><b>{missingMb51Orders.length} OPs sem movimentos 261/262 nesta MB51.</b> {hasZppActual?'Quando o consumo está informado na ZPP009, essa fonte permite conferir a OP. A ausência na MB51 permanece indicada para auditoria.':'Essas ordens não têm cobertura comprovada e não entram como falta confirmada. Confira o período e a extração completa.'}</div>}
  {sourceReady&&baseReport.unstarted.length>0&&<div className="notice mb51-coverage-note is-info"><b>{baseReport.unstarted.length===1?'1 OP ainda não começou.':`${baseReport.unstarted.length} OPs ainda não começaram.`}</b> {baseReport.unstarted.length===1?'O robô consultou essa OP no SAP e não há nenhum consumo. Ela fica fora das diferenças até começar.':'O robô consultou essas OPs no SAP e não há nenhum consumo. Elas ficam fora das diferenças até começar.'}</div>}
  <div hidden={view==='chart'} className="shortage-view-tabs" role="tablist" aria-label="Situação BOM × SAP">
   <button role="tab" aria-selected={view==='overview'} aria-pressed={view==='overview'} onClick={()=>setView('overview')}>Visão geral</button>
   <button role="tab" aria-selected={view==='chart'} aria-pressed={view==='chart'} onClick={()=>{setOp('all');setCls('all');setSearch('');setView('chart');}}>Gráfico por OP</button>
   <button role="tab" aria-selected={view==='materials'} aria-pressed={view==='materials'} onClick={()=>setView('materials')}>Todos os materiais / MIGOs <b>{count(filteredSets.materials.length)}</b></button>
   <button role="tab" aria-selected={view==='missing'} aria-pressed={view==='missing'} onClick={()=>setView('missing')}>Diferenças BOM × SAP <b>{count(visibleMissing.length)}</b></button>
   
   <button role="tab" aria-selected={view==='complete'} aria-pressed={view==='complete'} onClick={()=>setView('complete')}>Atendidos no SAP <b>{count(visibleComplete.length)}</b></button>
   <button role="tab" aria-selected={view==='review'} aria-pressed={view==='review'} onClick={()=>setView('review')}>Conferir dados <b>{count(visibleReview.length)}</b></button>
  </div>
  {view==='chart'?<OpProgressChart rows={report.allRows} ops={allOps} revision={`${data.name} · ${data.revision}`} updatedAt={data.updatedAt} onSelect={selectChartOrder} statuses={opStatus.states} control={opStatus} sourceReady={sourceReady} actions={<GraficoEmail data={data} rows={report.allRows} ops={allOps} stocks={stocks} statuses={opStatus.states} checks={NO_CHECKS} sourceReady={sourceReady} ready={!busy&&!opStatus.loading&&!opStatus.error&&checksReady&&!checksSaving&&!checksError}/>}/>:<div className="shortage-layout">
   <nav className="op-rail" aria-label="OPs">
   <button aria-pressed={op==='all'} onClick={()=>setOp('all')}><span>Todas as OPs</span></button>
    {allOps.map(o=>{const status=opStatus.states[o]?.status||'not_started';return <div key={o} className={`op-card status-${status}`}><OpStatusButton op={o} control={opStatus}/><button className="op-select" aria-pressed={op===o} onClick={()=>selectOrder(o)}><span>OP {o}</span>{status!=='complete'&&!!migoOpen[o]?.items.length&&<small className="migo-missing">MIGO: {migoOpen[o].items.length} em falta</small>}</button></div>})}
   </nav>
   <div className="shortage-content">{op!=='all'&&<div className="selected-op-status"><OpStatusButton op={op} control={opStatus}/><b>OP {op}</b><small>{opStatus.states[op]?.status==='complete'?'Status operacional da equipe; não altera a conferência MB51.':opStatus.states[op]?.auto?`Mudou sozinha. ${opStatus.states[op].auto}.`:baseReport.unstarted.includes(op)?'Ainda não começou: nenhum consumo na MB51 lida pelo robô.':'Status manual de acompanhamento'}</small><small>MB51 nesta OP: {count(data.mb51OrderCoverage?.[op]||0)} lançamento(s) · {count(opCounts(op).complete)} atendidos · {count(opCounts(op).missing)} diferenças · {count(opCounts(op).review)} a conferir</small>{isAdmin&&<button type="button" disabled={!checksReady||checksSaving||!selectedManualKeys.length&&opStatus.states[op]?.status!=='complete'} onClick={()=>void clearSelectedOpChecks()}>Remover OKs desta OP</button>}</div>}
    <div className="filters"><label className="search"><input aria-label={view==='materials'?'Buscar material, OP, MIGO ou usuário':'Buscar material ou OP'} placeholder={view==='materials'?'SAP, descrição, OP, MIGO ou usuário':'SAP, descrição ou OP'} value={search} onChange={e=>setSearch(e.target.value)}/></label><select aria-label="Classe" value={cls} onChange={e=>setCls(e.target.value)}><option value="all">Todas as classes</option>{['A','B','C'].map(c=><option key={c} value={c}>Classe {c}</option>)}</select><span>{view==='overview'?`${count(overviewRows.length)} combinações no resumo`:`${count(filtered.length)} ${view==='missing'?'diferenças SAP':view==='complete'?'atendidos no SAP':view==='scrap'?'diagnósticos SCRAP/duplicidade':view==='materials'?'combinações material/OP':'itens para conferir'}`}</span></div>
    {report.removedParts.length>0&&<details className="removed-parts"><summary>Peças removidas desta BOM ({report.removedParts.length})</summary><ul>{report.removedParts.map(part=><li key={part.material}><b translate="no">{part.material}</b><span translate="no">{part.description||'—'}</span><small>{part.rows?`${part.rows} linha(s) fora da conferência`:'sem linhas nesta leitura'}</small>{isAdmin&&<button type="button" className="text-button" disabled={!!flagsBusy} onClick={()=>void setPartFlag(part.material,part.description,{removed:false})}>Restaurar</button>}</li>)}</ul></details>}
    {view==='missing'&&!busy&&<div className="stock-filter-tabs" role="group" aria-label="Solicitação ao Warehouse">
     <button aria-pressed={stockFilter==='available2000'} onClick={()=>setStockFilter('available2000')}>Transferência total ou parcial do 2000 <b>{count(fromWarehouse.length)}</b></button>
     <button aria-pressed={stockFilter==='none2000'} onClick={()=>setStockFilter('none2000')}>Sem saldo no 2000 para transferir <b>{count(noWarehouse.length)}</b></button>
    </div>}
    {view==='missing'&&<div className="stock-filter-tabs" role="group" aria-label="Filtrar disponibilidade nos depósitos"><button aria-pressed={stockFilter==='all'} onClick={()=>setStockFilter('all')}>Todas as diferenças <b>{count(visibleMissing.length)}</b></button>{Object.entries(stockLabels).map(([key,label])=><button className={key} key={key} aria-pressed={stockFilter===key} onClick={()=>setStockFilter(key)}>{label} <b>{count(stockCounts[key])}</b></button>)}</div>}
    {view==='materials'&&localMb51&&<div className="stock-filter-tabs" role="group" aria-label="Pagamento pela MB51">
    {['Todos','Pago','Parcial','Não pago','Conferir','Fora da BOM','Sem demanda'].map(label=>
     label==='Sem demanda'&&!byPayment.has(label)&&payment!==label?null:<button type="button" key={label} aria-pressed={payment===label} onClick={()=>{setPayment(label);setPage(0)}}>{label} <b>{count(byPayment.get(label)?.length||0)}</b></button>)}
    </div>}
    {view==='materials'?<MaterialsMb51 rows={filtered} data={data} page={page} onPageChange={setPage} rowActions={rowActions}/>:view==='overview'?<Overview depot={depot} pending={visibleMissing} complete={visibleComplete} review={visibleReview} ops={op==='all'?allOps:[op]} onSelect={selectOrder} busy={busy} statuses={opStatus.states}/>:<>
     {<>
      <TableViewport className="shortage-scroll" label="Materiais da OP"><table><thead><tr>{['Situação MB51','OP / Material','Previsto BOM','Consumido MB51','Falta consumir',`${depot} · Produção`,'2000 · Warehouse','Conferência'].map(h=><th key={h}>{h}</th>)}</tr></thead><tbody>{filtered.slice(current*25,current*25+25).map((r,i)=>{
       const sapOk=r.completion==='complete';const manual=!sapOk&&!!manualChecks[rowKey(r)];const opDone=false;const completed=sapOk||manual;
       const evidence=data.mb51Evidence?.[movementKey(r.material,r.op)];
       const explanation=r.completion==='review'?'Dados a conferir':r.completion==='complete'?'Quantidade atendida':evidence&&!evidence.issue&&evidence.net===0?'Consumo estornado':!evidence&&data.mb51Evidence?'Não localizado na MB51':'Previsto − consumo MB51';
       const rowClass=sapOk?'complete-row':manual?'manual-complete-row':completed?'complete-row':opDone?'manual-complete-row op-complete-row':r.completion==='review'||r.stockSituation==='check_stock'?'review-row':r.stockSituation==='kit'?'kit-row':r.stockSituation==='covered_7000'?'covered-pending-row':r.stockSituation==='transfer_2000'?'transfer-pending-row':'pending-row';
       return <tr className={rowClass} key={`${r.op}:${r.id}:${i}`}>
        <td className="manual-cell"><span className={`mb51-status mb51-status-${sapOk?'complete':r.completion==='review'?'review':'pending'}`}>{sapOk?'OK · MB51':r.completion==='review'?'Conferir dados':r.consumed>0?'Parcial':'Não consumido'}</span>{manual&&<small>OK manual · diferença SAP preservada</small>}{(()=>{const item=migoOpenItem(migoOpen,r.op,r.material);return item?<small className="migo-missing">MIGO: falta {item.missing==null?'conferir':fmt(item.missing)} {item.missing==null?'':item.unit}</small>:null;})()}{rowActions(r)}</td>
        <td><b>OP {r.op}</b><span className="code" translate="no">{r.material}{r.kit&&<span className="kit-badge">KIT</span>}</span><span className="description" translate="no">{r.description}</span><small>Classe {r.classification||'não informada'}{r.bomLines>1?` · ${r.bomLines} linhas BOM`:''}{r.requiredSource==='ZPP009'?' · Componente ZPP009 desta OP':Array.isArray(r.applicableOps)&&' · Inclusão manual nesta OP'}</small></td>
        <td className="num">{fmt(r.required)} <small>{r.unit}</small>{r.requiredSource==='ZPP009'&&<small>ZPP009 desta OP{r.portalRequired!==null&&r.portalRequired!==undefined&&r.portalRequired!==r.required?` · cadastro: ${fmt(r.portalRequired)}`:''}</small>}{isAdmin&&r.requiredSource!=='ZPP009'&&<button type="button" className="bom-quantity-edit" aria-label={`Editar quantidade da BOM do material ${r.material} na OP ${r.op}`} onClick={()=>setQuantityRow(r)}><Pencil size={11}/>Editar</button>}{r.quantityCorrected&&<small className="bom-quantity-corrected" title={`Quantidade original da BOM: ${fmt(r.originalRequired)} ${r.unit}`}>Corrigida</small>}</td>
        <td className="num">{fmt(r.consumedWithScrap)} <small>{r.unit}</small>{r.completionSource==='KOB1'?<><small>KOB1 · líquido</small><small>Doc. {r.kobDocs.join(', ')}</small></>:r.mb51AheadOfZpp?<><small>MB51 · lançamento mais recente</small><small>ZPP009 colada: {fmt(r.zppConsumed)}</small></>:<>{r.usesZppActual&&<small>ZPP009 · consumo atual</small>}<small>MB51: {fmt(r.consumed)}{(r.scrapAdjustment??r.scrapApplied)?` · SCRAP adicional: ${fmt(r.scrapAdjustment??r.scrapApplied)}`:''}</small>{r.sapSourceMismatch&&<small className="proof-warning">ZPP009 e MB51 divergem</small>}</>}</td>
        <td className={'num '+(r.completion==='complete'?'positive':'')}>{fmt(r.pending)} <small>{r.unit}</small><small>{explanation}</small></td>
        <td className="num stock-7000">{fmt(r.sProduction)} <small>{r.unit}</small><small>{r.okMark?'OK · não precisa':r.kit&&r.completion==='pending'?'KIT · fora do pedido':r.completion==='pending'?`Cobre: ${fmt(r.covered)}`:'Saldo livre'}</small></td>
        <td className="num stock-2000">{fmt(r.s2000)} <small>{r.unit}</small><small>{r.okMark?'Não pede ao 2000':r.kit&&r.completion==='pending'?'KIT · não pede ao 2000':r.completion==='pending'?`Pode transferir: ${fmt(r.transferable2000)}`:'Saldo livre'}</small></td>
        <td className={'shortage-action '+(completed||r.request===0?'covered':'')}><b>{sapOk?r.action:data.sapPlanning&&r.completion==='review'?r.action:manual?'Marcado como concluído pelo administrador.':opDone?'OK · OP concluída pela equipe. A diferença SAP fica registrada para auditoria; nada foi lançado no SAP.':r.kit&&r.completion==='pending'?'Peça KIT: chega pelo fluxo de kit. Confira o apontamento; não vira pedido de transferência do 2000.':r.action}</b><MovementProof row={r} data={data}/>{r.completion==='pending'&&!r.okMark&&!r.kit&&<StockProof row={r}/>}<details className="scrap-proof"><summary>Saldo 1500 e detalhe da falta</summary><p>1500: {fmt(r.s1500)} {r.unit} · saldo separado.</p><p>Necessário do 2000: <span className="stock-request">{fmt(r.request)} {r.unit}</span>. Sem saldo nos dois: <span className="stock-uncovered">{fmt(r.uncoveredBoth)} {r.unit}</span>.</p></details></td>
       </tr>;
      })}</tbody></table></TableViewport>
      {!filtered.length&&<div className="empty">{view==='missing'?(op==='all'?'Nenhuma diferença de consumo nesta seleção.':'Nenhuma diferença de consumo nesta OP e filtro.') :view==='scrap'?'Nenhum SCRAP ou duplicidade foi encontrado nos filtros atuais.':'Nenhum registro para estes filtros.'}</div>}
      <div className="table-footer"><span>{filtered.length} registros · quantidades por unidade</span><div><button disabled={current===0} onClick={()=>setPage(page-1)}>Anterior</button><span>{current+1} / {pages}</span><button disabled={current+1>=pages} onClick={()=>setPage(page+1)}>Próxima</button></div></div>
     </>}
    </>}
  </div>
 </div>}
  </>}
  {addItemOpen&&<OpItemDialog data={data} currentOp={op} onClose={()=>setAddItemOpen(false)} onSaved={onDataChanged}/>}
  {quantityRow&&<BomQuantityDialog data={data} row={quantityRow} onClose={()=>setQuantityRow(null)} onSaved={onDataChanged}/>}
 </section>;
}




