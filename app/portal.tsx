"use client";
import {readAutomatic,clearAutomaticCache} from '@/lib/automatic-worker-client';
import {readLocalMb51} from '@/lib/local-mb51-file';
import {addLocalMb51} from '@/lib/mb51-local-store';
import {readWorkbook} from '@/lib/xlsx-read';
import {AUTO_REFRESH_LABEL} from '@/lib/refresh';
import {PORTAL_VERSION} from '@/lib/version';
import {UpdateBanner} from './update-banner';
import {QuotaBanner} from './quota-banner';
import {SessionWatch} from './session-watch';
import {PcpAssistant,PcpHelpButton} from './pcp-assistant';
import {isPcpScreen} from '@/lib/pcp-assistant';
import {LanguageToggle,startLanguage} from './i18n';
import {ThemeToggle} from './theme';
import {STOCK_MODULES,stockModule} from '@/lib/stock-modules';
import Shortages, {type ViewMode} from './shortages';
import {useOpStatuses,OpStatusButton} from './op-status';
import {useAutoRound} from './auto-round';
import {lazy,Suspense,useDeferredValue,useState,useEffect,useMemo,useRef} from 'react';
import {requestJson} from '@/lib/api';
import {Factory,BusFront,Package,Search,RefreshCw,Upload,Plus,Download,Link2,ArrowUpRight,TriangleAlert,Layers3,ChevronLeft,ChevronRight,FileSpreadsheet,ShieldCheck,Trash2,Pencil,Eye,LogIn,LogOut} from 'lucide-react';
import ProductionNavigation from './production-navigation';
import {Table,TableHeader,TableHead,TableBody,TableRow,TableCell} from '@/components/ui/table';
import {Select,SelectTrigger,SelectValue,SelectContent,SelectItem} from '@/components/ui/select';
import {Dialog,DialogContent,DialogHeader,DialogTitle,DialogDescription} from '@/components/ui/dialog';
import {Toaster} from '@/components/ui/sonner';
import {toast} from 'sonner';
import {Dataset,Row,convert,normalize,validateRows} from '@/lib/materials';
import {orderReport} from '@/lib/report';
import {consumptionOf,summarizeUsage} from '@/lib/usage';
import {applyScrapConsumption,convertScrap,indexScrap} from '@/lib/scrap';
import type {SheetDiagnosis} from '@/lib/bom-import';
const fmt=(v:any)=>v===null||v===undefined?'—':Number(v).toLocaleString('pt-BR',{maximumFractionDigits:3});
const money=(v:any)=>v===null||v===undefined?'—':Number(v).toLocaleString('pt-BR',{style:'currency',currency:'BRL'});
const date=(v:string)=>v?new Date(v.length===10?v+'T12:00:00':v).toLocaleString('pt-BR'):'';
const AnaCheck=lazy(()=>import('./ana-check'));
const StockProjects=lazy(()=>import('./stock-projects'));
const ScrapForms=lazy(()=>import('./scrap-forms'));
const Dossies=lazy(()=>import('./dossie'));
const BomVin=lazy(()=>import('./bom-vin'));
const Inventory=lazy(()=>import('./inventory'));
const AccessDialog=lazy(()=>import('./access-dialog'));
const StockUpdater=lazy(()=>import('./stock-updater'));
type Session={role:'admin'|'analyst'|'viewer';via:'password'|'link'|'open'|null;mode:'open'|'closed';adminConfigured:boolean;canWriteAna?:boolean};
/** Logo WBYD: o W acompanha a cor do texto do tema; o triângulo é o vermelho da marca. */
function WbydMark(){return <span className="brand-icon wbyd-mark" aria-hidden="true"><svg viewBox="0 0 48 48" fill="none"><path d="M5 10 13 37 24 18 35 37 43 10" stroke="currentColor" strokeWidth="5.5" strokeLinecap="square" strokeLinejoin="round"/><path d="M20 7h8l-4 7z" fill="var(--w-byd)"/></svg></span>;}
/** Entrar como ADM e voltar para a mesma tela. */
function goLogin(event?:{preventDefault():void}){event?.preventDefault();location.href='/entrar?next='+encodeURIComponent(location.pathname+location.search);}
function inferBomRevision(fileName:string){
 const stem=String(fileName||'').replace(/\.[^.]+$/,'').replace(/[._-]+/g,' ');
 const explicit=[...stem.matchAll(/(?:bom|op|ord(?:em)?|revis(?:a|ã)o)\s*#?\s*(\d{3,5})/gi)].map(m=>m[1]);
 const number=explicit[0]||stem.match(/\b(\d{3,5})\b/)?.[1];
 return number?`BOM ${number}`:'BOM importada';
}
const api=requestJson;
/** Resolve ?modulo= before the first render so a direct link (ANA, 7000 × PROJETOS,
 * depósitos) does not first download the default BOM and its OP statuses. */
const SEED_BOM='consumo:bc22x-1268',BOM_STORAGE='wbyd:bom-ativa';
function initialBom(){
 try{const fromUrl=new URLSearchParams(location.search).get('bom');if(fromUrl&&/^consumo:.{1,190}$/.test(fromUrl))return fromUrl;}catch{}
 try{const saved=localStorage.getItem(BOM_STORAGE);if(saved&&/^consumo:.{1,190}$/.test(saved))return saved;}catch{}
 return SEED_BOM;
}
const bomLabel=(m:{name?:string;revision?:string;ops?:string[]})=>`${m.name||'BOM'} — ${m.revision||'sem revisão'}${m.ops?.length?` · ${m.ops.length} OP${m.ops.length===1?'':'s'}`:''}`;
const consumptionViews=['visual','overview','pending','complete','review','scrap','materials'] as const;
function initialRoute():{module:string;depot:string;view:string}{
 const fallback={module:'consumo',depot:'7000',view:'chart'};
 try{
  const params=new URLSearchParams(location.search);
  const m=params.get('modulo');
  if(m&&stockModule(m))return {...fallback,module:'saldos',depot:m};
  if(m==='grafico'||m==='warehouse')return {...fallback,view:m==='grafico'?'chart':'warehouse'};
  if(m==='consumo')return {...fallback,view:consumptionViews.find(view=>view===params.get('aba'))??'visual'};
  if(m==='saldos'||m==='ana'||m==='projetos'||m==='baixas'||m==='dossie'||m==='vin'||m==='inventario'||m==='atualizar-saldos')return {...fallback,module:m};
 }catch{}
 return fallback;
}
function Choose({label,value,onChange,items}:{label:string;value:string;onChange:(s:string)=>void;items:{value:string;label:string}[]}){return <label className="field"><span>{label}</span><Select value={value} onValueChange={onChange}><SelectTrigger aria-label={label}><SelectValue/></SelectTrigger><SelectContent>{items.map(x=><SelectItem key={x.value} value={x.value}>{x.label}</SelectItem>)}</SelectContent></Select></label>}
export default function Portal(){
 const [route]=useState(initialRoute);const [module,setModule]=useState(route.module),[depot,setDepot]=useState(route.depot),[models,setModels]=useState<Dataset[]>([]),[model,setModel]=useState(initialBom),[data,setData]=useState<Dataset|null>(null),[loading,setLoading]=useState(true),[busy,setBusy]=useState(false),[error,setError]=useState(''),[syncError,setSyncError]=useState(''),[syncing,setSyncing]=useState(false),[syncReady,setSyncReady]=useState(false),[query,setQuery]=useState(''),[op,setOp]=useState('all'),[cls,setCls]=useState('all'),[page,setPage]=useState(0),[modal,setModal]=useState(''),[pending,setPending]=useState<Dataset|null>(null),[rawBook,setRawBook]=useState<any>(null),[sheet,setSheet]=useState(''),[fileName,setFileName]=useState(''),[newName,setNewName]=useState(''),[revision,setRevision]=useState(''),[newModel,setNewModel]=useState(false),[readAt,setReadAt]=useState(''),[importWarnings,setImportWarnings]=useState<string[]>([]),[removing,setRemoving]=useState(false),[editName,setEditName]=useState(''),[editRevision,setEditRevision]=useState(''),[editOps,setEditOps]=useState(''),[importOps,setImportOps]=useState(''),[importError,setImportError]=useState(''),[importNotes,setImportNotes]=useState<string[]>([]),[sheetInfo,setSheetInfo]=useState<SheetDiagnosis[]>([]);
 const [view,setView]=useState(route.view);
 const [modelsReady,setModelsReady]=useState(false);
 const [modelsError,setModelsError]=useState(''),[modelsAttempt,setModelsAttempt]=useState(0);
 const opStatus=useOpStatuses(module==='consumo'?model:null);
 const [onlyPending,setOnlyPending]=useState(false);
 const [role,setRole]=useState<'admin'|'analyst'|'viewer'|null>(null),[session,setSession]=useState<Session|null>(null);
 const isAdmin=role==='admin';
 const canUpdateSap=isAdmin&&session?.via==='password';
 useAutoRound(canUpdateSap);
 const currentScreen=module==='saldos'?depot:module==='consumo'?(view==='chart'?'grafico':view==='warehouse'?'warehouse':'consumo'):module;
 const previousScreen=useRef(currentScreen);
 useEffect(()=>{
  if(previousScreen.current===currentScreen)return;
  previousScreen.current=currentScreen;
  const main=document.getElementById("production-main");
  if(main && main.getBoundingClientRect().top<0)main.scrollIntoView?.({block:"start"});
 },[currentScreen]);
 const [anaOrder,setAnaOrder]=useState(''),[reportOrder,setReportOrder]=useState('');
 const assistantOrder=module==='ana'?anaOrder:module==='consumo'?(view==='overview'?op:reportOrder):'';
 const [sapDepot,setSapDepot]=useState('');
 const prepareSeq=useRef(0),fileInput=useRef<HTMLInputElement>(null),active=useRef(''),dataRef=useRef<Dataset|null>(null),requestNo=useRef(0),syncNo=useRef(0),syncingId=useRef<string|null>(null),mb51Applied=useRef('');
 const id=module==='consumo'?model:module==='saldos'?depot:module;const kind=module==='saldos'?depot:module;const stock=stockModule(depot);active.current=id;dataRef.current=data;
 useEffect(()=>{startLanguage();},[]);
 useEffect(()=>{
  function restoreRoute(){
   const next=initialRoute();
   setModule(next.module);setDepot(next.depot);setView(next.view);setModel(initialBom());
  }
  window.addEventListener('popstate',restoreRoute);
  return()=>window.removeEventListener('popstate',restoreRoute);
 },[]);
 useEffect(()=>{
  let active=true;
  api('/api/data').then(list=>{
   if(!Array.isArray(list))throw new Error('A lista de BOMs está indisponível.');
   if(active){setModels(list);setModelsReady(true);}
  }).catch(error=>{if(active)setModelsError(error.message);});
  return()=>{active=false;};
 },[modelsAttempt]);
 function retryModels(){
  if(module==='consumo'&&opStatus.error)opStatus.retry();
  setModelsError('');
  setModelsAttempt(value=>value+1);
 }
 useEffect(()=>{
  api('/api/session').then(d=>{
   const next=d.role==='admin'?'admin':d.role==='analyst'?'analyst':'viewer';
   setRole(next);
   setSession({role:next,via:d.via??'password',mode:d.mode==='closed'?'closed':'open',adminConfigured:d.adminConfigured!==false,canWriteAna:d.canWriteAna===true});
  }).catch(()=>setRole(null));
 },[]);
 /** A BOM ativa fica no endereço (?bom=) e no navegador: recarregar a página
  * mantém a mesma BOM, e um link aponta exatamente para ela. */
 function chooseModel(next:string){setModel(next);try{if(next)localStorage.setItem(BOM_STORAGE,next);else localStorage.removeItem(BOM_STORAGE);}catch{}try{const u=new URL(location.href);if(next)u.searchParams.set('bom',next);else u.searchParams.delete('bom');u.searchParams.delete('anaBom');history.replaceState(null,'',u);}catch{}}
 // Uma BOM apagada (ou um link antigo) nunca fica selecionada: volta para a primeira existente.
 useEffect(()=>{if(!modelsReady)return;if(!models.length){if(model)chooseModel('');}else if(!models.some(m=>m.id===model))chooseModel(models[0].id);},[modelsReady,models,model]);
 // O gráfico inicial só precisa da lista de OPs. As linhas continuam obrigatórias
 // para atualizar a MB51, editar o cadastro, baixar cópia ou confirmar uma exclusão.
 const graph=module==='consumo'&&view==='chart';
 const summary=useMemo(()=>{
  if(module!=='consumo')return null;
  const m=models.find(item=>item.id===id);
  return m?{id:m.id,name:m.name,model:m.model,revision:m.revision,source:m.source,version:m.version,ops:m.ops,updatedAt:m.updatedAt,reviewRequired:m.reviewRequired,rows:[]}:null;
 },[module,models,id]);
 const currentData=data?.id===id?data:null;
 const [managementData,setManagementData]=useState<Dataset|null>(null);
 // Keep an opened graph mounted when navigating from an OP tile to its details.
 const previousGraph=useRef('');
 useEffect(()=>{if(graph&&summary)previousGraph.current=id;else if(previousGraph.current!==id)previousGraph.current='';},[graph,summary,id]);
 const panelData=currentData||((graph||previousGraph.current===id)?summary:null);
 async function load(target=id,forManagement=false):Promise<Dataset|null>{
  const n=++requestNo.current;mb51Applied.current='';
  setSyncReady(false);setSyncError('');setSyncing(false);setError('');setReadAt('');setLoading(true);
  try{
   const d=await api('/api/data?id='+encodeURIComponent(target));
   if(n!==requestNo.current||active.current!==target)return null;
   if(d?.id!==target||!Array.isArray(d?.rows))throw Error('A base recebida está incompleta. Tente carregar novamente.');
   if(d.id.startsWith('consumo:')){
    try{validateRows(d.rows,'consumo');}
    catch(e){if(!forManagement)throw e;setError((e as Error).message);return d;}
   }
   setData(d);dataRef.current=d;setSyncReady(!d.id.startsWith('consumo:')&&Boolean(d.rows.length));
   setOp('all');setQuery('');setCls('all');setPage(0);
   return d;
  }catch(e){
   if(n===requestNo.current){setData(null);dataRef.current=null;setSyncReady(false);setError((e as Error).message);}
   return null;
  }finally{if(n===requestNo.current)setLoading(false);}
 }
 useEffect(()=>{
  dataRef.current=null;setData(null);setManagementData(null);setLoading(false);setSyncReady(false);setSyncError('');setSyncing(false);setError('');setReadAt('');
  setOp('all');setQuery('');setCls('all');setPage(0);
  return()=>{requestNo.current++;};
 },[id,module]);
 useEffect(()=>{
  if(id&&!graph&&(module==='consumo'||module==='saldos')&&dataRef.current?.id!==id)void load(id);
 },[id,module,graph]);
 async function fullDataset(forManagement=false){
  if(!id||(module!=='consumo'&&module!=='saldos'))return null;
  return dataRef.current?.id===id?dataRef.current:await load(id,forManagement);
 }
 useEffect(()=>setPage(0),[query,cls,op,onlyPending]);
 async function sync(d:Dataset,persist:boolean){if(syncingId.current===d.id)return;syncingId.current=d.id;const epoch=requestNo.current,sequence=++syncNo.current;setSyncing(true);try{const next=await readAutomatic(d);if(active.current!==d.id||epoch!==requestNo.current||sequence!==syncNo.current)return;setData(next);setReadAt(next.updatedAt||'');setSyncError('');setSyncReady(true);setError('');}catch(e){if(active.current===d.id&&epoch===requestNo.current&&sequence===syncNo.current){setSyncError((e as Error).message);setSyncReady(false);}}finally{if(syncingId.current===d.id)syncingId.current=null;if(epoch===requestNo.current&&sequence===syncNo.current)setSyncing(false);}}
 const mb51Input=useRef<HTMLInputElement>(null);
 const localFile=module==='consumo'&&currentData?.source?.startsWith('MB51 local · ');
 async function uploadMb51(file:File){
  if(!currentData||busy||loading||syncing)return;
  const epoch=requestNo.current,sequence=++syncNo.current;
  const valid=()=>epoch===requestNo.current&&sequence===syncNo.current&&active.current===currentData.id;
  setBusy(true);
  try{
   if(file.size>50*1024*1024)throw Error('Use uma MB51 de até 50 MB.');
   const {dataset:next,movements}=await readLocalMb51(await file.arrayBuffer(),currentData,file.name);
   if(!valid())return;
   // Keep the file in this browser and join it with the connector and the
   // Google Sheets MB51: it keeps counting after a reload or Atualizar dados.
   let stored=false;
   try{await addLocalMb51(movements,file.name);stored=true;}catch{/* browser storage unavailable: use the file for this session */}
   if(stored){
    const still=()=>epoch===requestNo.current&&active.current===currentData.id;
    try{const d=await fullDataset();if(d&&still()){clearAutomaticCache();setSyncReady(false);await sync(d,false);}}
    catch{if(still()){setData(next);setReadAt(next.updatedAt||'');setSyncError('');setSyncReady(true);setError('');}}
    if(!still())return;
   }else{setData(next);setReadAt(next.updatedAt||'');setSyncError('');setSyncReady(true);setError('');}
   changeShortageView('missing');
   toast.success(stored?'MB51 somada às leituras do site (planilha e SAP). Ela continua valendo ao recarregar a página.':'MB51 conferida com a BOM ativa (somente nesta sessão).',{duration:8000});
  }catch(e){if(valid())toast.error('Arquivo não aplicado. '+(e as Error).message,{duration:9000});}
  finally{setBusy(false);}
 }
 async function refresh(){
  setBusy(true);
  try{const d=await fullDataset();if(!d||active.current!==d.id)return;clearAutomaticCache();setSyncReady(false);await sync(d,false);}
  catch(e){toast.error((e as Error).message);}finally{setBusy(false);}
 }
 // MB51 nova do robô: a BOM aberta relê sozinha, uma vez por leitura gravada, sem limpar a tela.
 const [pageVisible,setPageVisible]=useState(()=>typeof document==='undefined'||document.visibilityState!=='hidden');
 useEffect(()=>{const change=()=>setPageVisible(document.visibilityState!=='hidden');document.addEventListener('visibilitychange',change);return()=>document.removeEventListener('visibilitychange',change);},[]);
 useEffect(()=>{
  const key=id+'|'+opStatus.mb51At;
  if(module!=='consumo'||!opStatus.mb51At||!currentData||!pageVisible||busy||loading||syncing||modal||mb51Applied.current===key)return;
  mb51Applied.current=key;
  clearAutomaticCache();
  void sync(currentData,false);
 },[module,id,opStatus.mb51At,currentData,pageVisible,busy,loading,syncing,modal]);
 async function openRemove(){const d=await fullDataset(true);if(d&&active.current===d.id){setManagementData(d);setModal('remove');}}
 async function acceptOpItems(next:Dataset){
  if(active.current!==next.id)return;
  requestNo.current++;syncNo.current++;syncingId.current=null;
  clearAutomaticCache();setSyncReady(false);setSyncError('');setData(next);dataRef.current=next;
  await sync(next,false);
 }
 function updateView(next:string){
  if(next===view)return;
  setView(next);
  const url=new URL(location.href);
  const section=next==='chart'?'grafico':next==='warehouse'?'warehouse':'consumo';
  url.searchParams.set('modulo',section);
  if(section==='consumo'&&next!=='visual')url.searchParams.set('aba',next);
  else url.searchParams.delete('aba');
  history.pushState(null,'',url);
 }
 function navigate(next:string){
  if(stockModule(next)){
   setModule('saldos');setDepot(next);
  }else if(next==='grafico'||next==='consumo'||next==='warehouse'){
   setModule('consumo');setView(next==='grafico'?'chart':next==='warehouse'?'warehouse':'visual');
  }else setModule(next);
  const url=new URL(location.href);
  url.searchParams.set('modulo',next);
  url.searchParams.delete('aba');
  if(next!=='dossie')url.searchParams.delete('dossie');
  if(url.href!==location.href)history.pushState(null,'',url);
 }
 function changeShortageView(next:ViewMode){updateView(next==='overview'?'visual':next==='missing'?'pending':next);}
 const deferredQuery=useDeferredValue(query);
 const rows=useMemo(()=>{if(!data)return [];const normalizedQuery=deferredQuery.toLowerCase();return data.rows.filter(r=>{const matches=[r.material,r.description,r.item,r.model,r.reason,r.station].join(' ').toLowerCase().includes(normalizedQuery);return matches&&(cls==='all'||r.classification===cls);});},[data,deferredQuery,cls]);
 const reportMode=module==='consumo'&&op!=='all';
 const scrapRecords=useMemo(()=>reportMode?convertScrap(data?.scrap||[]):[],[reportMode,data?.scrap]);
 const scrapIndex=useMemo(()=>indexScrap(scrapRecords),[scrapRecords]);
 const report=useMemo(()=>{
  if(!reportMode||!data)return [];
  return orderReport(rows,op,data.rows).map(r=>applyScrapConsumption({...r,op},scrapRecords,scrapIndex));
 },[reportMode,rows,op,data,scrapRecords,scrapIndex]);
 const displayed=reportMode?report.filter(r=>!onlyPending||r.pending!==null&&r.pending>0):rows;
 const totalPages=Math.max(1,Math.ceil(displayed.length/25)),current=Math.min(page,totalPages-1),visible=displayed.slice(current*25,current*25+25);
 const total=useMemo(()=>rows.reduce((a,r)=>a+(r.value??0),0),[rows]);
 const missing=useMemo(()=>rows.filter(r=>r.value===null).length,[rows]);
 const classCounts=useMemo(()=>rows.reduce<Record<string,number>>((counts,r)=>{const classification=String(r.classification||'');if(classification)counts[classification]=(counts[classification]||0)+1;return counts;},{}),[rows]);
 const classCount=(c:string)=>classCounts[c]||0;
 const rank=useMemo(()=>{const m=new Map<string,number>();for(const r of rows){const key=(r.unit||'Sem unidade');m.set(key,(m.get(key)||0)+1);}return [...m].sort((a,b)=>b[1]-a[1]).slice(0,5);},[rows,module]);

 const selectedOps=op==='all'?(data?.ops||[]):[op];
 // Do not render an inactive table: hidden JSX still executes its row code.
 // The same condition controls both rendering and the usage calculations.
 const baseViewVisible=module==='saldos'||(module==='consumo'&&view==='overview');
 const visibleUsage=useMemo(()=>baseViewVisible&&module==='consumo'?visible.map(row=>consumptionOf(row,selectedOps,[],scrapRecords,scrapIndex)):[],[baseViewVisible,module,visible,selectedOps,scrapRecords,scrapIndex]);
 const usage=useMemo(()=>baseViewVisible&&module==='consumo'?summarizeUsage(rows,selectedOps,[],scrapRecords,scrapIndex):{used:0,unused:0,reversed:0,unknown:0,materials:0,units:[]},[baseViewVisible,module,rows,selectedOps,scrapRecords,scrapIndex]);
 const stockCounts=useMemo(()=>rows.reduce((counts,r)=>{if(r.quantity>0)counts.positive++;else if(r.quantity===0)counts.zero++;else if(r.quantity<0)counts.negative++;return counts;},{positive:0,zero:0,negative:0}),[rows]);
 const {positive:stockPositive,zero:stockZero,negative:stockNegative}=stockCounts;
 async function openFile(f:File){setBusy(true);try{if(f.size>25000000)throw Error('Use um arquivo com até 25 MB por importação.');const x=await import('xlsx');const wb=await readWorkbook(await f.arrayBuffer(),{cellDates:false});
  let preferred=wb.SheetNames.find(n=>normalize(n)===normalize(kind==='consumo'?'consumo':stockModule(kind)?.sheet||kind))||wb.SheetNames[0];
  if(kind==='consumo'){
   // Pick the sheet that really looks like a BOM (e.g. "BOM SAP"), not simply the first one.
   const mod=await import('@/lib/bom-import');const diagnosis=mod.diagnoseWorkbook(wb);setSheetInfo(diagnosis);preferred=mod.bestBomSheet(wb,diagnosis);
   if(newModel){setNewName(mod.inferModel(f.name)||data?.name||'BC22X');setRevision(inferBomRevision(f.name));}
  }else setSheetInfo([]);
  setRawBook(wb);setFileName(f.name);setSheet(preferred);setImportOps('');setImportError('');setImportNotes([]);setPending(null);setImportWarnings([]);setModal('import');}catch(e){toast.error((e as Error).message);}finally{setBusy(false);if(fileInput.current)fileInput.current.value='';}}
 async function prepare(){const seq=++prepareSeq.current;setPending(null);try{if(!rawBook)return;if(newModel&&(!newName.trim()||!revision.trim()))throw Error('Informe o modelo e a revisão.');
  let mapped:{rows:Row[];ops:string[]},sourceLabel=sheet,notes:string[]=[];
  if(kind==='consumo'){
   const built=(await import('@/lib/bom-import')).buildBomImport(rawBook,sheet,{model:newModel?newName.trim():data!.name,pastedOps:importOps,fileName});
   mapped={rows:built.rows,ops:built.ops};sourceLabel=built.source.replace(fileName+' · ','');notes=built.notes;
  }else{const x=await import('xlsx');mapped=convert(x.utils.sheet_to_json<Row>(rawBook.Sheets[sheet],{defval:null,raw:true}),kind);validateRows(mapped.rows,kind);}
  if(seq!==prepareSeq.current)return;const joined={name:sourceLabel};const nextId=newModel?'consumo:'+crypto.randomUUID():id,nextName=newModel?newName.trim():data!.name,nextRevision=newModel?revision.trim():data!.revision;
  // Only the new file's rows and OPs are sent: MB51/SCRAP evidence of the BOM
  // that was open never travels with (or inflates) the new registration.
  setPending({id:nextId,name:nextName,revision:nextRevision,version:newModel?'new':data!.version,rows:mapped.rows,ops:mapped.ops,source:fileName+' · '+(joined?.name||sheet),reviewRequired:kind==='consumo'});
  const warnings:string[]=[];
  if(kind==='consumo'){
   const others=models.filter(m=>m.id!==nextId);
   const same=others.find(m=>String(m.name||'').trim().toUpperCase()===nextName.toUpperCase()&&String(m.revision||'').trim().toUpperCase()===nextRevision.toUpperCase());
   if(same)warnings.push(`Já existe uma BOM ${bomLabel(same)}. Use uma revisão diferente para não confundir as duas.`);
   for(const other of others){const shared=(mapped.ops||[]).filter(op=>(other.ops||[]).includes(op));if(shared.length)warnings.push(`${shared.length} OP(s) desta planilha já estão em ${bomLabel(other)} (${shared.slice(0,3).join(', ')}${shared.length>3?'…':''}). Cada BOM tem status e marcações próprios.`);}
  }
  setImportWarnings(warnings);setImportNotes(notes);setImportError('');}catch(e){if(seq===prepareSeq.current){setImportError((e as Error).message);setImportNotes([]);}}}
 useEffect(()=>{if(modal!=='import'||!rawBook)return;const timer=setTimeout(()=>{void prepare();},350);return()=>clearTimeout(timer);},[modal,rawBook,sheet,importOps,newName,revision]);
 async function savePending(){if(!pending)return;setBusy(true);try{const d=await api('/api/data',pending);setModal('');setPending(null);setReadAt('');setSyncError('');setSyncReady(false);if(d.id.startsWith('consumo:')){setModels(await api('/api/data'));if(newModel)chooseModel(d.id);}setData(d);toast.success('Importação salva. Clique em Atualizar para ler as fontes.');}catch(e){toast.error((e as Error).message);}finally{setBusy(false);}}
 /** Cópia no mesmo formato da importação (Material, Qtd.necessária, UMB, OPs no cabeçalho). */
 async function downloadBomCopy(){const data=managementData;if(!data||active.current!==data.id||!data.id.startsWith('consumo:'))return;const x=await import('xlsx');const ops=(data.ops||[]).map(String);
  const sheet=x.utils.json_to_sheet(data.rows.filter(r=>!String(r.id||'').startsWith('fixed:')).map(r=>({Material:r.material,'Texto breve material':r.description,'ITEM BOM SAP':r.item,'CLASSIFICAÇÃO':r.classification,'Qtd.necessária':r.required,UMB:r.unit,...Object.fromEntries(ops.map(op=>[op,r.consumption?.[op]??null]))})));
  const book=x.utils.book_new();x.utils.book_append_sheet(book,sheet,'CONSUMO');x.writeFile(book,`BOM_${`${data.name}_${data.revision}`.replace(/[^a-z0-9-]+/gi,'_')}.xlsx`);}
 async function removeBom(){
  const target=managementData;if(!target||active.current!==target.id||!target.id.startsWith('consumo:')||removing)return;setRemoving(true);
  try{
   const result=await requestJson('/api/data?'+new URLSearchParams({id:target.id,version:String(target.version||'')}),undefined,30_000,'DELETE');
   setModal('');setData(null);setSyncReady(false);setReadAt('');
   const remaining=models.filter(m=>m.id!==target.id);setModels(remaining);chooseModel(remaining[0]?.id||'');
   const list:Dataset[]=await api('/api/data');setModels(list);
   toast.success(`${bomLabel(target)} apagada · ${result.statuses||0} status de OP e ${result.checks||0} marcações OK removidos.`);
  }catch(e){toast.error((e as Error).message);}finally{setRemoving(false);}
 }
 async function openEdit(){const d=await fullDataset(true);if(!d||active.current!==d.id)return;setManagementData(d);setEditName(d.name||'');setEditRevision(d.revision||'');setEditOps((d.ops||[]).join('\n'));setModal('edit');}
 async function saveEdit(){
  const target=managementData;if(!target||active.current!==target.id||removing)return;setRemoving(true);
  try{
   const ops=[...new Set(editOps.match(/\b\d{8,18}\b/g)||[])];if(!ops.length)throw Error('Informe ao menos uma OP.');const opsChanged=ops.join(',')!==(target.ops||[]).join(',');
   const saved=await api('/api/data-meta',{id:target.id,version:target.version,name:editName,revision:editRevision,ops});
   setModal('');setModels(await api('/api/data'));
   if(opsChanged){void load(target.id);toast.success(`BOM atualizada: ${(saved.ops||ops).length} OPs. Clique em Atualizar dados para ler a MB51 das OPs novas.`);}
   else{setData(current=>current&&current.id===saved.id?{...current,name:saved.name,revision:saved.revision}:current);toast.success(`BOM renomeada para ${saved.name} — ${saved.revision}.`);}
  }catch(e){toast.error((e as Error).message);}finally{setRemoving(false);}
 }
 function startImport(isNew=false){setNewModel(isNew);setNewName(isNew?(panelData?.name||'BC22X'):'');setRevision(isNew?'BOM importada':'');fileInput.current?.click();}
 async function exportRows(){const x=await import('xlsx');if(reportMode){
 const header=['SAP','Descrição','Pendência BOM × MB51','UMB','Classificação','Qtd BOM / OP','Consumido MB51','SCRAP considerado','Consumo efetivo','Status'];
 const sheet=x.utils.aoa_to_sheet([[`Conferência de apontamento • OP ${op}`],[data?.name||'',data?.revision||''],['Fonte',data?.source||'', 'Filtros',`Classe: ${cls}; busca: ${query||'todas'}; somente pendências: ${onlyPending?'sim':'não'}`],['Referência: consumo líquido exclusivamente MB51 (261 − 262), por material e ordem.'],[],header,...displayed.map(r=>[r.material,r.description,r.pending,r.unit,r.classification,r.required,r.consumed,r.scrapQuantity,r.consumedWithScrap,r.reportStatus])]);
 sheet['!cols']=[{wch:20},{wch:58},{wch:28},{wch:10},{wch:16},{wch:20},{wch:22},{wch:20},{wch:20},{wch:42}];sheet['!autofilter']={ref:`A6:J${6+displayed.length}`};
 const book=x.utils.book_new();x.utils.book_append_sheet(book,sheet,'Resumo_Warehouse');x.writeFile(book,`OP-${op}-conferencia.xlsx`);return;}
 const flattened=rows.map(r=>module==='consumo'?{Material:r.material,'Texto breve material':r.description,CLASSIFICAÇÃO:r.classification,'Qtd.necessária':r.required,UMB:r.unit,...r.consumption}:{Material:r.material,'Texto breve material':r.description,Centro:r.center,Depósito:r.depot,UMB:r.unit,'Utilização livre':r.quantity,'Val.utiliz.livre':r.value});const csv=x.utils.sheet_to_csv(x.utils.json_to_sheet(flattened),{FS:';'});const a=document.createElement('a');a.href=URL.createObjectURL(new Blob(['\ufeff'+csv],{type:'text/csv;charset=utf-8'}));a.download=`${kind}-${new Date().toISOString().slice(0,10)}.csv`;a.click();setTimeout(()=>URL.revokeObjectURL(a.href),1000);}
 useEffect(()=>{const ctx=(document as any).modelContext;if(!ctx?.registerTool)return;const controller=new AbortController();Promise.resolve(ctx.registerTool({name:'navigate_production_module',description:'Abre o gráfico por OP, BOM × OP, Warehouse, saldo 7000 × projetos (devolução ao 2000), conferência da Ana, depósitos 7000 (BC12), 7001 (BC10 / BC22), 2000, 1500, Scrap Forms (baixa de centro de custo) e o dossiê de transferências cobradas do Warehouse.',inputSchema:{type:'object',properties:{module:{type:'string',enum:['grafico','consumo','warehouse','projetos','ana',...STOCK_MODULES.map(stock=>stock.id),'baixas','dossie','vin','inventario']}},required:['module'],additionalProperties:false},annotations:{readOnlyHint:true},execute:async(input:any)=>{if(!['grafico','consumo','warehouse','projetos','ana',...STOCK_MODULES.map(stock=>stock.id),'baixas','dossie','vin','inventario'].includes(input.module))throw Error('Módulo inválido');navigate(input.module);return {module:input.module};}},{signal:controller.signal})).catch(()=>{});return()=>controller.abort();},[]);
 const title=module==='atualizar-saldos'?'Atualizar saldos':module==='consumo'?(view==='chart'?'GRÁFICO POR OP':view==='warehouse'?'RESUMO WAREHOUSE':'BOM × OP'):module==='ana'?'CHECK BOMS':module==='projetos'?'SALDO 7000 / 7001 × PROJETOS':module==='baixas'?'SCRAP FORM':module==='dossie'?'DOSSIÊ WAREHOUSE':module==='vin'?'BOM × VIN':module==='inventario'?'INVENTÁRIO':stock?.name.toUpperCase()||'ESTOQUE';
 return <div data-module={currentScreen} className={`shell${module==='ana'?' ana-mode':''}${module==='projetos'?' projects-mode':''}${module==='dossie'?' dossie-mode':''}${module==='vin'?' vin-mode':''}${module==='consumo'&&view==='chart'?' graph-mode':''}`}>
  <Toaster/>
  <UpdateBanner/>
  <ProductionNavigation value={currentScreen} onNavigate={navigate} canUpdateSap={canUpdateSap} brand={<div className="brand"><WbydMark/><strong>WBYD<span>CONTROLE DE PRODUÇÃO</span></strong></div>} tools={<div className="header-right">
   <PcpAssistant screen={isPcpScreen(currentScreen)?currentScreen:'consumo'} selectedOp={assistantOrder} canOpenSap={canUpdateSap} onNavigate={navigate}/>
   <span className="plant">BR02</span><LanguageToggle/><ThemeToggle/>
   <span className={`role-badge role-${role||'viewer'}`} title={role==='viewer'||!role?'Consulta: pode ver tudo, sem alterar':role==='analyst'?'Analista: esclarecimentos e formulários':'Administrador: pode alterar'}>{role==='admin'?'ADM':role==='analyst'?'ANALISTA':'CONSULTA'}</span>
   {isAdmin&&session?.via==='password'&&<button type="button" className="header-button" onClick={()=>setModal('access')}><ShieldCheck size={14}/>Acesso</button>}
   {(role==='viewer'||!role)&&session?.adminConfigured!==false&&<a className="header-button header-login" href="/entrar" onClick={goLogin}><LogIn size={14}/>Entrar como ADM</a>}
   {session&&session.via!=='open'&&<form action="/auth/logout" method="post"><button type="submit" className="header-button" title="Encerrar a sessão neste navegador"><LogOut size={14}/>Sair</button></form>}
  </div>}/>
  <QuotaBanner/>
  <SessionWatch role={role} onLogin={()=>goLogin()}/>
  {(role==='viewer'||!role)&&session&&<div className="readonly-bar" role="note">
   <Eye size={15} aria-hidden="true"/><span><b>Modo consulta.</b> Você vê tudo, mas não altera nada.</span>
   {!session.adminConfigured&&<span className="readonly-muted">A senha de ADM ainda não foi cadastrada no Cloudflare (Secret PORTAL_PASSWORD, mínimo de 12 caracteres).</span>}
  </div>}
  <main id="production-main" aria-label={title} tabIndex={-1}>
  <div className="heading"><div><p className="eyebrow">{module==='atualizar-saldos'?'SAP / CENTRAL DE CONSULTAS':module==='consumo'?'01 / CONTROLE DE CONSUMO':module==='ana'?'05 / CONFERÊNCIA SAP':module==='projetos'?'07 / DEVOLUÇÃO AO 2000':module==='baixas'?'06 / SCRAP E BAIXA DE CENTRO DE CUSTO':module==='dossie'?'08 / COBRANÇA AO WAREHOUSE':module==='vin'?'08 / OP × CHASSI':module==='inventario'?'09 / INVENTÁRIO 7000 · 7001':stock?.section||'ESTOQUE'}</p><h1>{title}</h1><p className="subtitle">{module==='atualizar-saldos'?'Consulte o SAP e acompanhe a atualização dos relatórios de produção.':module==='consumo'?'Acompanhe o consumo e confira as pendências por ordem de produção.':module==='ana'?'Compare o previsto na ZPP009 com o consumo da KOB1, uma OP de cada vez.':module==='projetos'?'Controle as devoluções ao Warehouse por projeto e OP, com conferência física, regularização sistêmica e divergências em apuração.':module==='baixas'?'Preencha o Formulário de SCRAP A-B e o FO.FI.C.007 (baixa em centro de custo), gere o PDF para assinatura digital e guarde o PDF final quando todos assinarem.':module==='dossie'?'Monte o dossiê das transferências feitas sem justificativa, com a prova da MB51, cobre o Warehouse com prazo e acompanhe até a devolução.':module==='vin'?'Cada OP da BOM com o chassi (VIN) do controle de produção e as datas de entrada e saída da linha.':module==='inventario'?'Curva ABC dos depósitos 7000 e 7001 por volume × valor, com os postos onde cada material fica, para contar e comparar com o saldo do SAP.':'Disponibilidade de materiais e valor do estoque.'}</p></div>{module==='saldos'&&isAdmin&&<div className="actions">{canUpdateSap&&<button type="button" className="primary stock-updater-open" onClick={()=>{setSapDepot(depot);navigate('atualizar-saldos');}}><RefreshCw size={17}/>Atualizar saldos</button>}<button className="primary" disabled={busy||loading} onClick={()=>startImport()}><Upload size={16}/>Importar Excel</button></div>}</div>
  {modelsError&&(module==='ana'||module==='vin'||module==='consumo'&&!error)&&<div className="notice danger production-bom-error" role="alert">
   <div><strong>Não foi possível carregar as BOMs.</strong> <span>{modelsError}</span></div>
   <button type="button" onClick={retryModels}>Tentar novamente</button>
  </div>}
 {error&&module!=='ana'&&module!=='projetos'&&module!=='baixas'&&module!=='dossie'&&module!=='vin'&&module!=='inventario'&&module!=='atualizar-saldos'&&<div role="alert" className="notice danger">{error}<button onClick={()=>{if(!graph||panelData)void load();retryModels();}}>Tentar novamente</button><PcpHelpButton guide="atualizacao"/></div>}
 {module==='consumo'&&opStatus.error&&<div role="alert" className="notice danger">Status das OPs: {opStatus.error}<button onClick={opStatus.retry}>Tentar status novamente</button></div>}
 <input ref={fileInput} type="file" hidden accept=".xlsx,.xls,.csv" onChange={e=>e.target.files?.[0]&&openFile(e.target.files[0])}/>
 {module!=='ana'&&module!=='projetos'&&module!=='baixas'&&module!=='dossie'&&module!=='vin'&&module!=='inventario'&&module!=='atualizar-saldos'&&<section className="context-bar">{module==='consumo'?<>{modelsReady&&!models.length?<div className="bom-empty"><b>Nenhuma BOM cadastrada</b><small>Use Cadastrar nova BOM para começar.</small></div>:<Choose label="BOM ativa" value={model} onChange={chooseModel} items={(models.length?models:[{id:model,name:'BC22X',revision:'OP1268 · 02/09/2026'}]).map(m=>({value:m.id,label:bomLabel(m)}))}/>} {view==='overview'&&<Choose label="Ordem de produção" value={op} onChange={setOp} items={[{value:'all',label:'Todas as OPs'},...(data?.ops||[]).map(o=>({value:o,label:o}))]}/> }<div className="bom-add">{isAdmin&&<button className="text-button" disabled={busy||loading} onClick={()=>startImport(true)}><Plus size={17}/>Cadastrar nova BOM</button>}{role==='admin'&&<div className="bom-manage"><button className="text-button bom-edit" disabled={busy||loading||removing||!panelData||model===SEED_BOM} title={model===SEED_BOM?'A BOM de referência do pacote não pode ser renomeada':'Corrigir o modelo ou a revisão desta BOM'} onClick={openEdit}><Pencil size={15}/>Corrigir nome/OPs</button><button className="text-button bom-remove" disabled={busy||loading||removing||!panelData} title="Apagar a BOM selecionada (cadastro errado)" onClick={openRemove}><Trash2 size={16}/>Apagar esta BOM</button></div>}<small>{modelsReady?models.length:models.length||1} BOM(s) cadastrada(s); cada uma mantém suas próprias OPs, status e marcações.</small></div></>:<><div className="depot-caption"><Package size={21}/><div><span>DEPÓSITO ATIVO</span><b>{depot}</b></div></div><div className="context-note"><Layers3 size={20}/><div><b>{data?.stockOrigin==='sap-agent'?'Saldos consultados no SAP':'Cadastro aberto de materiais'}</b><p>{data?.stockOrigin==='sap-agent'?'Última MB52 recebida do Windows conectado.':`Aba ${stock?.sheet} da planilha · clique em Atualizar dados para ler os saldos.`}</p></div></div></>}<div className="refresh">
 {module==='consumo'&&!graph&&view!=='warehouse'&&<>
  <input hidden style={{display:'none'}} ref={mb51Input} type="file" accept=".xlsx,.xls,.csv" aria-label="Arquivo MB51" onChange={e=>{const f=e.currentTarget.files?.[0];e.currentTarget.value='';if(f)void uploadMb51(f);}}/>
  <button type="button" disabled={busy||syncing||loading||!currentData} onClick={()=>mb51Input.current?.click()} title="Conferir a BOM com uma exportação completa da MB51 em Excel ou CSV"><Upload size={17}/><span>Adicionar MB51</span></button>
 </>}
 <button aria-label="Atualizar dados" disabled={busy||loading||(module==='consumo'&&!panelData)} onClick={refresh}><RefreshCw size={17} className={busy?'spin':''}/><span>{busy?'Atualizando…':'Atualizar dados'}</span></button><div><b>{localFile&&syncReady?'MB51 importada':readAt?'Fontes atualizadas agora':'Atualização somente manual'}</b><span>{readAt?date(readAt):panelData?.updatedAt?date(panelData.updatedAt):'Clique no botão para consultar'}</span></div></div></section>}
 {module==='atualizar-saldos'&&(canUpdateSap?<Suspense fallback={<div className="empty panel" role="status"><RefreshCw className="spin"/><h3>Abrindo Atualizar saldos…</h3></div>}><StockUpdater depot={sapDepot} model={model} onNavigate={navigate}/></Suspense>:role&&<p className="notice">Entre como administrador para usar as consultas SAP.</p>)}
 {module==='ana'&&<Suspense fallback={<div className="empty panel" role="status"><RefreshCw className="spin"/><h3>Abrindo CHECK BOMS…</h3></div>}><AnaCheck boms={models} bomsReady={modelsReady} bomsUnavailable={Boolean(modelsError)} bom={model} onBomChange={chooseModel} onAssistantOrder={setAnaOrder} canRobot={canUpdateSap}/></Suspense>}
 {module==='projetos'&&<Suspense fallback={<div className="empty panel" role="status"><RefreshCw className="spin"/><h3>Abrindo saldos por fábrica…</h3></div>}><StockProjects initialProject={model} initialOp={op}/></Suspense>}
 {module==='baixas'&&<Suspense fallback={<div className="empty panel" role="status"><RefreshCw className="spin"/><h3>Abrindo SCRAP FORM…</h3></div>}><ScrapForms/></Suspense>}
 {module==='dossie'&&<Suspense fallback={<div className="empty panel" role="status"><RefreshCw className="spin"/><h3>Abrindo DOSSIÊ…</h3></div>}><Dossies/></Suspense>}
 {module==='inventario'&&<Suspense fallback={<div className="empty panel" role="status"><RefreshCw className="spin"/><h3>Abrindo o inventário…</h3></div>}><Inventory/></Suspense>}
 {module==='vin'&&<Suspense fallback={<div className="empty panel" role="status"><RefreshCw className="spin"/><h3>Abrindo BOM × VIN…</h3></div>}><BomVin boms={models} bomsReady={modelsReady} bomsUnavailable={Boolean(modelsError)} bom={model} onBomChange={chooseModel}/></Suspense>}
 {localFile&&syncReady&&currentData&&<div className="notice" role="status"><FileSpreadsheet size={18}/><div><b>{currentData.source}</b><p>Comparação com a BOM cadastrada nesta sessão. Use o período completo de cada OP. Atualizar dados volta às fontes do portal.</p></div></div>}
 {syncError&&<div className="notice"><TriangleAlert size={18}/><div><b>Atualização pendente.</b> {syncError} {module==='consumo'?'Clique em Atualizar depois de corrigir a fonte.':'Confira a leitura da fonte selecionada.'} <PcpHelpButton guide={module==='saldos'?'mb52':'atualizacao'}/></div></div>}
 {module==='consumo'&&panelData?.reviewRequired&&<div className="notice"><TriangleAlert size={18}/><div><b>BOM em conferência.</b> Valide as quantidades previstas antes de solicitar o apontamento no SAP.</div></div>}
 {module==='consumo'&&view!=='chart'&&view!=='warehouse'&&<nav className="view-tabs" aria-label="Visualização do consumo"><button aria-pressed={view==='overview'} onClick={()=>updateView('overview')}>BOM × OP</button><button aria-pressed={view==='visual'} onClick={()=>updateView('visual')}>Visão geral</button><button aria-pressed={view==='pending'} onClick={()=>updateView('pending')}>Pendências por OP</button><button aria-pressed={view==='materials'} onClick={()=>updateView('materials')}>Todos os materiais / MIGOs</button></nav>}
 {module==='consumo'&&!baseViewVisible&&!panelData&&(loading||!modelsReady&&!modelsError)&&<div className="empty panel" role="status"><RefreshCw className="spin"/><h3>Carregando a BOM salva…</h3><p>A consulta à MB51 continua manual, pelo botão Atualizar.</p></div>}
 {module==='consumo'&&!baseViewVisible&&panelData&&(currentData||graph||!error)&&<Shortages key={localFile?panelData.id+':'+readAt:panelData.id} data={panelData} view={(view==='visual'?'overview':view==='pending'?'missing':view) as ViewMode} onViewChange={changeShortageView} sourceReady={!!currentData&&syncReady} syncing={syncing} syncError={syncError} opStatus={opStatus} onDataChanged={acceptOpItems} onAssistantOrder={setReportOrder} onRecheck={localFile&&syncReady?undefined:refresh}/>}
 {baseViewVisible&&<div>{module==='consumo'&&op!=='all'&&<div className="selected-op-status"><OpStatusButton op={op} control={opStatus}/><b>OP {op}</b><small>Status manual de acompanhamento</small></div>}
 <section className="stats" aria-label={module==='consumo'?'Resumo de utilização':'Resumo do estoque'}>
 <article className="stat featured"><span>{module==='consumo'?'Materiais utilizados':'Com saldo disponível'}</span><strong>{loading||!data?'—':fmt(module==='consumo'?usage.used:stockPositive)}</strong><small>{module==='consumo'?'Códigos com consumo líquido positivo':'Registros com saldo maior que zero'}</small></article>
 <article className="stat"><span>{module==='consumo'?'Sem consumo líquido':'Saldo zerado'}</span><strong>{loading||!data?'—':fmt(module==='consumo'?usage.unused:stockZero)}</strong><small>{module==='consumo'?'Consumo zero nas OPs selecionadas':'Registros sem disponibilidade'}</small></article>
 <article className="stat quantities"><span>{module==='consumo'?'Quantidade utilizada':'Valor do estoque'}</span>{module==='consumo'?<div className="unit-totals">{usage.units.length?usage.units.map(([unit,n])=><div key={unit}><b>{fmt(n)}</b><span>{unit}</span></div>):<strong>—</strong>}</div>:<strong className="money-total">{loading||!data?'—':money(total)}</strong>}<small>{module==='consumo'?'Consumo líquido por unidade · sem duplicar códigos':missing?`${missing} registros sem valor informado`:'Soma dos valores livres informados'}</small></article>
 <article className="stat"><span>{module==='consumo'?'OPs selecionadas':'Saldo negativo'}</span><strong>{loading||!data?'—':fmt(module==='consumo'?selectedOps.length:stockNegative)}</strong><small>{module==='consumo'?`${usage.unknown} sem informação completa · ${usage.reversed} com estorno líquido`:'Registros para conferência'}</small></article>
 </section>
 <div className="usage-strip"><div><span>{module==='consumo'?'UTILIZAÇÃO DOS MATERIAIS':'DISPONIBILIDADE DO ESTOQUE'}</span><b>{module==='consumo'?`${fmt(usage.used)} de ${fmt(usage.materials)} códigos com consumo`:`${fmt(stockPositive)} de ${fmt(rows.length)} registros com saldo`}</b></div><div className="usage-track" role="img" aria-label={module==='consumo'?`${usage.used} materiais com consumo em ${usage.materials}`:`${stockPositive} registros com saldo em ${rows.length}`}><i style={{width:((module==='consumo'?usage.used/Math.max(usage.materials,1):stockPositive/Math.max(rows.length,1))*100)+'%'}}/></div><p>{module==='consumo'?'Consumo líquido = saídas menos estornos. Zero não comprova ausência de movimentação.':'Saldos atuais não indicam quanto foi utilizado. Para calcular consumo, é necessário o histórico de movimentações.'}</p></div>
 <div className="workspace"><section className="panel main-panel"><div className="panel-head"><div><h2>{reportMode?`Conferência de apontamento · OP ${op}`:module==='consumo'?'Materiais da BOM':`Materiais · depósito ${depot}`}</h2><p>{data?.name}{data?.revision?' / '+data.revision:''}</p></div><button className="text-button" onClick={exportRows} disabled={!displayed.length}><Download size={16}/>{reportMode?'Exportar Excel':'Exportar seleção'}</button></div><div className="filters"><label className="search"><Search size={18}/><input aria-label="Buscar material" placeholder="Buscar código SAP ou descrição…" value={query} onChange={e=>setQuery(e.target.value)}/></label>{module!=='saldos'&&<Choose label="Classe" value={cls} onChange={setCls} items={[{value:'all',label:'Todas as classes'},...['A','B','C'].map(c=>({value:c,label:'Classe '+c}))]}/>}<span className="result-count">{fmt(displayed.length)} registros</span></div>
 {reportMode&&<div className="report-context"><div><b>Resumo para conferência</b><p>Previsto: soma das linhas da BOM para o mesmo SAP e unidade. Consumo: movimentos líquidos 261 menos 262 na OP, contado uma vez por material. A diferença é previsto menos consumo, limitada a zero. A cor da OP é uma marcação manual de acompanhamento. Unidades diferentes e dados incompletos ficam para conferência.</p></div><label><input type="checkbox" checked={onlyPending} onChange={e=>setOnlyPending(e.target.checked)}/>Somente pendências</label></div>}
 {loading?<div className="empty"><RefreshCw className="spin"/><h3>Carregando materiais…</h3></div>:!displayed.length?<div className="empty"><Package size={32}/><h3>{query||cls!=='all'||onlyPending?'Nenhum resultado para os filtros':'Nenhum material carregado'}</h3><p>{query||onlyPending?'Ajuste os filtros para visualizar outros materiais.':module==='consumo'?'Adicione uma BOM e confira se as abas MB51, 7000 (BC12), 7001 (BC10 / BC22), 2000 e 1500 estão preenchidas.':`Preencha a aba ${stock?.sheet} da planilha com Material, UM básica e Utilização livre. Depois clique em Atualizar dados.`}</p></div> :reportMode?<Table className="report-table"><TableHeader><TableRow>{['SAP','Descrição','Pendência BOM × MB51 + SCRAP','UMB','Classe','Qtd. BOM / OP','Consumido MB51','SCRAP','Consumo efetivo','Situação'].map(h=><TableHead key={h}>{h}</TableHead>)}</TableRow></TableHeader><TableBody>{visible.map((r,i)=><TableRow className={r.pending===0?'complete-row':r.pending>0?'pending-row':'review-row'} key={r.id+':'+i}><TableCell className="code">{r.material}</TableCell><TableCell className="report-description">{r.description||'Sem descrição'}</TableCell><TableCell className={'num '+(r.pending>0?'negative':'positive')}>{fmt(r.pending)}</TableCell><TableCell>{r.unit||'—'}</TableCell><TableCell>{r.classification||'—'}</TableCell><TableCell className="num">{fmt(r.required)}</TableCell><TableCell className="num">{fmt(r.consumed)}</TableCell><TableCell className="num scrap-consumed">{fmt(r.scrapQuantity)}</TableCell><TableCell className="num">{fmt(r.consumedWithScrap)}</TableCell><TableCell><span className="usage-status">{r.reportStatus}</span></TableCell></TableRow>)}</TableBody></Table>:<Table><TableHeader><TableRow><TableHead>Código SAP / descrição</TableHead>{module==='consumo'?<><TableHead>Classe</TableHead><TableHead className="num">Qtd. na BOM</TableHead><TableHead>UM</TableHead><TableHead className="num">Utilizado</TableHead><TableHead>Situação</TableHead></>:<><TableHead>Centro</TableHead><TableHead>UM</TableHead><TableHead className="num">Saldo livre</TableHead><TableHead className="num">Valor livre</TableHead></>}</TableRow></TableHeader><TableBody>{visible.map((r,i)=>{const u=visibleUsage[i];return <TableRow key={r.id+':'+i}><TableCell><b className="code">{r.material}</b><span className="description">{r.description||'Sem descrição'}</span></TableCell>{module==='consumo'?<><TableCell><span className={'class-badge class-'+r.classification}>{r.classification||'—'}</span></TableCell><TableCell className="num">{fmt(r.required)}</TableCell><TableCell>{r.unit||'—'}</TableCell><TableCell className="num consumption">{fmt(u.net)}</TableCell><TableCell><span className={'usage-status '+(u.net!>0?'used':'')}>{!u.complete?'Dados incompletos':u.net!>0?'Utilizado':u.net===0?'Sem consumo líquido':'Estorno líquido'}</span></TableCell></>:<><TableCell>{r.center||'—'}</TableCell><TableCell>{r.unit||'—'}</TableCell><TableCell className={'num '+(r.quantity<0?'negative':'')}>{fmt(r.quantity)}</TableCell><TableCell className="num">{money(r.value)}</TableCell></>}</TableRow>})}</TableBody></Table>}
 <div className="table-footer"><span>{displayed.length?`${current*25+1}–${Math.min((current+1)*25,displayed.length)} de ${fmt(displayed.length)} registros`:'0 registros'}</span><div><button aria-label="Página anterior" disabled={current===0} onClick={()=>setPage(current-1)}><ChevronLeft size={17}/></button><span>{current+1} / {totalPages}</span><button aria-label="Próxima página" disabled={current+1>=totalPages} onClick={()=>setPage(current+1)}><ChevronRight size={17}/></button></div></div></section>
 <aside><section className="panel summary"><div className="aside-icon">{module==='consumo'?<BusFront/>:<Package/>}</div><p className="eyebrow">{module==='consumo'?'MODELO SELECIONADO':'BASE SELECIONADA'}</p><h2>{module==='consumo'?data?.name:stock?.name}</h2><p>{module==='consumo'?data?.revision:'Estoque disponível informado'}</p><hr/><h3>{module==='consumo'?'Distribuição por classe':'Materiais por unidade'}</h3>{(module==='consumo'?['A','B','C'].map(c=>['Classe '+c,classCount(c)] as [string,number]):rank).map(([label,n])=><div className="bar-item" key={label}><div><span>{label}</span><b>{fmt(n)}</b></div><div className="bar-track"><i style={{width:Math.max(0,Math.min(100,n/(rows.length||1)*100))+'%'}}/></div></div>)}<hr/><div className="source"><FileSpreadsheet size={18}/><div><b>Origem dos dados</b><p>{data?.source||'Aguardando base'}</p>{data?.sheetId&&<span>{AUTO_REFRESH_LABEL}</span>}</div></div></section><div className="aside-note"><Layers3 size={18}/><p>{module==='consumo'?'Cada modelo mantém sua própria BOM e revisão. Importe uma nova revisão para preservar o histórico.':'Os códigos SAP são tratados como texto, preservando zeros à esquerda, letras e hífens.'}</p></div></aside></div>
 </div>}
 <footer><b>WBYD<span className="red-dot">.</span></b><span>{PORTAL_VERSION}</span>{module==='consumo'&&isAdmin&&<button type="button" className="footer-import" disabled={busy||loading} title="Cadastrar uma nova BOM sem substituir as anteriores" aria-label="Cadastrar nova BOM" onClick={()=>startImport(true)}><FileSpreadsheet size={13}/>Cadastrar nova BOM</button>}</footer></main>
 {modal==='access'&&<Suspense fallback={null}><AccessDialog onClose={()=>setModal('')} onChanged={mode=>setSession(current=>current&&{...current,mode})}/></Suspense>}
 <Dialog open={modal==='import'} onOpenChange={o=>!o&&setModal('')}><DialogContent className="import-dialog"><DialogHeader><DialogTitle>{newModel?'Cadastrar nova BOM / revisão':'Importar base de materiais'}</DialogTitle><DialogDescription>{newModel?'Cada arquivo será salvo como uma BOM separada. A 1339, 1268 e futuras revisões poderão ser escolhidas no campo BOM ativa, sem substituir as anteriores.':'Confira a aba e a prévia antes de salvar. A importação substitui a base desta revisão; os outros módulos são preservados.'}</DialogDescription></DialogHeader><div className="form"><p className="file-label"><FileSpreadsheet size={19}/>{fileName}</p>{newModel&&<div className="form-row"><label>Modelo<input value={newName} placeholder="Ex.: BC10X" onChange={e=>{setNewName(e.target.value);setPending(null)}}/></label><label>Revisão / referência<input value={revision} placeholder="Ex.: BOM 1339" onChange={e=>{setRevision(e.target.value);setPending(null)}}/></label></div>}<Choose label="Aba da planilha" value={sheet} onChange={v=>{setSheet(v);setPending(null)}} items={(rawBook?.SheetNames||[]).map((s:string)=>{const info=sheetInfo.find(item=>item.sheet===s);return {value:s,label:info?`${s} · ${info.summary}`:s};})}/><p className="help">{kind==='consumo'?'A aba precisa de Material, Qtd.necessária e UMB (CLASSIFICAÇÃO opcional). As OPs podem estar nas colunas, como na CONSUMO, ou ser coladas abaixo.':'Colunas: Material, Texto breve material, UMB, Utilização livre e Val.utiliz.livre.'}</p>{kind==='consumo'&&sheetInfo.some(item=>item.sheet===sheet&&!item.ops.length&&item.materials>0)&&<label className="import-ops">OPs desta BOM<textarea value={importOps} rows={4} placeholder={'19000005001\n19000005002\n…'} onChange={e=>{setImportOps(e.target.value);setPending(null)}}/><small>Esta aba não tem OPs nas colunas. Cole os números das ordens (uma por linha, ou separados por espaço/vírgula). {importOps.trim()?`${(importOps.match(/\b\d{8,18}\b/g)||[]).length} número(s) reconhecido(s).`:'Dá para incluir mais OPs depois em Corrigir nome/OPs.'}</small></label>}{importError&&<div className="import-error" role="alert"><TriangleAlert size={16}/><span>{importError}</span></div>}{pending?<div className="import-preview"><b>{fmt(pending.rows.length)} linhas prontas para importar</b><p>{pending.rows.slice(0,3).map(r=>r.material).join(' · ')}</p>{pending.ops?.length?<p>{pending.ops.length} OPs identificadas</p>:null}<p>{newModel?`Será cadastrada como ${pending.name} — ${pending.revision}, separada das anteriores.`:'A base desta revisão será substituída; as outras BOMs permanecem intactas.'}</p>{importNotes.map(text=><p key={text}>{text}</p>)}{importWarnings.map(text=><p className="import-warning" key={text}><TriangleAlert size={14}/>{text}</p>)}</div>:null}<div className="dialog-actions"><button disabled={busy} onClick={()=>void prepare()}>Conferir de novo</button><button className="primary" disabled={!pending||busy} onClick={savePending}>{busy?'Salvando…':'Confirmar importação'}</button></div></div></DialogContent></Dialog><Dialog open={modal==='edit'} onOpenChange={o=>!o&&!removing&&setModal('')}><DialogContent className="import-dialog"><DialogHeader><DialogTitle>Corrigir nome e OPs da BOM</DialogTitle><DialogDescription>Muda como a BOM aparece no seletor e quais OPs pertencem a ela. As linhas da BOM, os status e as marcações continuam iguais.</DialogDescription></DialogHeader><div className="form"><div className="form-row"><label>Modelo<input value={editName} maxLength={120} placeholder="Ex.: BC22X" onChange={e=>setEditName(e.target.value)}/></label><label>Revisão / referência<input value={editRevision} maxLength={120} placeholder="Ex.: BOM 1339" onChange={e=>setEditRevision(e.target.value)}/></label></div><label className="import-ops">OPs desta BOM<textarea value={editOps} rows={5} onChange={e=>setEditOps(e.target.value)}/><small>{(editOps.match(/\b\d{8,18}\b/g)||[]).length} OP(s). Inclua novas ordens liberadas para esta revisão; depois clique em Atualizar dados.</small></label><div className="dialog-actions"><button disabled={removing} onClick={()=>setModal('')}>Cancelar</button><button className="primary" disabled={removing||!editName.trim()} onClick={saveEdit}>{removing?'Salvando…':'Salvar'}</button></div></div></DialogContent></Dialog><Dialog open={modal==='remove'} onOpenChange={o=>!o&&!removing&&setModal('')}><DialogContent className="import-dialog remove-dialog"><DialogHeader><DialogTitle>Apagar esta BOM?</DialogTitle><DialogDescription>Use quando a BOM foi cadastrada errada. Não é possível desfazer.</DialogDescription></DialogHeader>{managementData&&<div className="form"><div className="import-preview remove-summary"><b>{bomLabel(managementData)}</b><p>{fmt(managementData.rows.length)} {managementData.rows.length===1?'linha':'linhas'} de material · {fmt(managementData.ops?.length||0)} {(managementData.ops?.length||0)===1?'OP':'OPs'} · {managementData.source||'origem não informada'}</p><p>Também apaga os <b>status das OPs</b> e as <b>marcações OK</b> desta BOM.</p><p>Não altera o SAP, as planilhas, os depósitos, as outras BOMs nem as notas da Ana.</p></div><div className="dialog-actions"><button disabled={removing} onClick={downloadBomCopy}><Download size={16}/>Baixar cópia antes</button><button disabled={removing} onClick={()=>setModal('')}>Cancelar</button><button className="danger" disabled={removing} onClick={removeBom}><Trash2 size={16}/>{removing?'Apagando…':'Apagar definitivamente'}</button></div></div>}</DialogContent></Dialog>

 </div>;
}





