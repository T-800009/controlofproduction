import {lazy,Suspense,useDeferredValue,useEffect,useMemo,useRef,useState,type Ref} from 'react';
import {ArrowLeft,ArrowRight,Check,ChevronDown,ClipboardList,Download,FileSpreadsheet,Info,Mail,MessageSquare,RefreshCw,Search,TriangleAlert,X} from 'lucide-react';
import {readBomAnaCheck} from '@/lib/ana-bom-client';
import {anaUploadedCheck} from '@/lib/ana-upload';
import {KOB1_CUT_PREFIX} from '@/lib/kob1-limit';
import type {Dataset} from '@/lib/materials';
import type {AnaCoverage,AnaRecord} from '@/lib/ana-check';
import {anaAuxiliaryOutcome,anaReviewCounts,anaReviewDefaultFilter,anaReviewDescription,anaReviewMatches,anaReviewOrders,anaReviewOutcome,anaReviewQuantities,anaReviewRows,type AnaReviewFilter,type AnaReviewOrder} from '@/lib/ana-review';
import AnaUpload from './ana-upload';
import AnaMaterialMigos from './ana-material-migos';
import AnaKob1Proof from './ana-kob1-proof';
import AnaPartSearch from './ana-part-search';
import AnaExtra from './ana-extra';
import {PcpHelpButton} from './pcp-assistant';
import TableViewport from '@/components/table-viewport';
import './ana-independent.css';

const AnaNotes=lazy(()=>import('./ana-notes'));
const AnaEmail=lazy(()=>import('./ana-email'));
const fmt=(n:number|null|undefined)=>n==null?'—':n.toLocaleString('pt-BR',{maximumFractionDigits:9});
const signed=(n:number|null)=>n===null?'—':(n>0?'+':'')+fmt(n);
const orderPageSize=8,materialPageSize=30;
const orderFilters=[
 {value:'all',label:'Todas as OPs'},
 {value:'difference',label:'Com divergência'},
 {value:'review',label:'Dados a revisar'},
 {value:'complete',label:'Sem divergência'},
] as const;
const materialFilters=[
 {value:'all',label:'Todos os materiais'},
 {value:'pending',label:'Pendências'},
 {value:'extra',label:'Consumo extra'},
 {value:'scrap',label:'Scrap Process'},
 {value:'review',label:'Revisar dados'},
 {value:'complete',label:'Sem diferenças'},
] as const;
const coverageLabel:Record<AnaCoverage,string>={
 both:'KOB1 + ZPP009',
 missing_kob:'OP sem materiais na KOB1',
 missing_zpp:'OP sem materiais na ZPP009',
 missing_both:'OP sem materiais na KOB1 e ZPP009',
};
type Result=Awaited<ReturnType<typeof readBomAnaCheck>>;
type Source={kind:'sheets'|'files';label:string};
type OrderFilter=(typeof orderFilters)[number]['value'];
type Detail={op:string;material:string;row:AnaRecord|null};

function orderStatus(order:AnaReviewOrder):Exclude<OrderFilter,'all'>{
 if(order.pending+order.extra>0)return 'difference';
 return order.review>0?'review':'complete';
}
function matchesOrderFilter(order:AnaReviewOrder,filter:OrderFilter){
 return filter==='all'||(filter==='review'?order.review>0:orderStatus(order)===filter);
}

function SearchField({inputRef,label,placeholder,value,onChange}:{
 inputRef?:Ref<HTMLInputElement>;label:string;placeholder:string;value:string;onChange:(value:string)=>void;
}){
 return <div className="ana-review-search">
  <Search size={17} aria-hidden="true"/>
  <input ref={inputRef} aria-label={label} placeholder={placeholder} value={value} onChange={event=>onChange(event.target.value)}/>
  {value&&<button type="button" className="ana-search-clear" aria-label="Limpar busca" onClick={()=>onChange('')}><X size={15}/></button>}
 </div>;
}

function Pagination({page,pages,count,size,onPage}:{page:number;pages:number;count:number;size:number;onPage:(page:number)=>void}){
 if(pages===1)return null;
 return <div className="ana-review-pagination">
  <span>{fmt(page*size+1)}–{fmt(Math.min((page+1)*size,count))} de {fmt(count)}</span>
  <div>
   <button type="button" disabled={page===0} onClick={()=>onPage(page-1)} aria-label="Página anterior"><ArrowLeft size={15}/></button>
   <span>{page+1} / {pages}</span>
   <button type="button" disabled={page+1>=pages} onClick={()=>onPage(page+1)} aria-label="Próxima página"><ArrowRight size={15}/></button>
  </div>
 </div>;
}

function Outcome({row}:{row:AnaRecord}){
 const outcome=anaReviewOutcome(row);
 const label=outcome.group==='neutral'||(outcome.group==='review'&&row.status!=='incomplete')?outcome.label:row.statusLabel;
 return <span className={`ana-outcome is-${outcome.group}`}><i aria-hidden="true"/>{label}</span>;
}

function MaterialDetail({detail,orders,rows,mb51ReadAt,onChange,onClose}:{
 detail:Detail;orders:string[];rows:AnaRecord[];mb51ReadAt:string;onChange:(detail:Detail)=>void;onClose:()=>void;
}){
 const dialog=useRef<HTMLDialogElement>(null);
 const row=detail.row,quantities=row?anaReviewQuantities(row):null,auxiliary=row?anaAuxiliaryOutcome(row):null;
 const scrap=row?.portal?.scrapProcess;
 const targets=useMemo(()=>{
  if(!detail.material)return [];
  const group=row?anaReviewOutcome(row).group:null;
  return rows.filter(item=>item.material===detail.material&&item.op!==detail.op).map(item=>{
   const outcome=anaReviewOutcome(item);
   return {op:item.op,label:signed(anaReviewQuantities(item).difference)+' · '+outcome.label,same:outcome.group===group};
  });
 },[detail.material,detail.op,row,rows]);
 useEffect(()=>{
  const element=dialog.current;
  if(element&&!element.open)element.showModal();
  return()=>{element?.close();};
 },[]);
 return <dialog ref={dialog} className="ana-review-dialog" aria-labelledby="ana-material-title" onCancel={event=>{event.preventDefault();onClose();}}>
  <header>
   <div><p className="eyebrow">OP {detail.op}</p><h2 id="ana-material-title">{detail.material||'Observações da OP'}</h2></div>
   <button type="button" autoFocus onClick={onClose} aria-label="Fechar detalhes"><X size={20}/></button>
  </header>
  <div className="ana-review-dialog-body">
   {row&&quantities&&<>
    <h3 translate="no">{anaReviewDescription(row)}</h3>
    <Outcome row={row}/><p>{anaReviewOutcome(row).detail}</p>
    <dl className="ana-detail-quantities">
     {row.portal&&<><div><dt>Previsto · BOM × OP</dt><dd>{fmt(row.portal.required)}</dd></div><div><dt>Consumido · MB51</dt><dd>{fmt(row.portal.consumed)}</dd></div></>}
     <div><dt>Previsto · ZPP009</dt><dd>{fmt(quantities.planned)}</dd></div>
     <div><dt>Consumido · KOB1</dt><dd>{fmt(scrap?row.actual:quantities.consumed)}</dd></div>
     {scrap&&<>
      <div><dt>Scrap Process · depósito 1500</dt><dd>{fmt(scrap.quantity)}</dd></div>
      <div><dt>Consumo de produção</dt><dd>{fmt(quantities.consumed)}</dd></div>
     </>}
     <div><dt>Diferença</dt><dd>{signed(quantities.difference)}</dd></div>
    </dl>
    {scrap&&<p className="ana-review-muted">Referências do Scrap Process <b translate="no">{scrap.documents.join(' · ')}</b></p>}
    {row.unit&&<p className="ana-review-muted">Unidade <b translate="no">{row.unit}</b></p>}
    <AnaKob1Proof row={row}/>
    <AnaMaterialMigos key={row.id} row={row} readAt={mb51ReadAt}/>
    {auxiliary&&<aside className="ana-detail-auxiliary" aria-label="Conferência auxiliar BOM e MB51"><b>Conferência auxiliar · BOM / MB51</b><p>{auxiliary.label}</p><p className="ana-review-muted">{auxiliary.detail}</p></aside>}
    <details className="ana-detail-origin">
     <summary>Ver cálculo e descrição original</summary>
     {quantities.difference!==null&&<p>{fmt(quantities.consumed)} − {fmt(quantities.planned)} = {signed(quantities.difference)}</p>}
     <p><b>Descrição do arquivo</b> <span translate="no">{row.description||'—'}</span></p>
     <p><b>Cobertura</b> {coverageLabel[row.coverage]}</p>
     <p><b>Linha do material na KOB1</b> {row.actualSeen?'Encontrada':'Não encontrada'}</p>
     <p><b>Linha do material na ZPP009</b> {row.bomSeen?'Encontrada':'Não encontrada'}</p>
     {row.portal&&<><p><b>ZPP009 − BOM cadastrada</b> {signed(row.portal.zppDifference)}</p><p><b>KOB1 − MB51</b> {signed(row.portal.kobDifference)}</p>{row.portal.issues.map(issue=><p key={issue}>{issue}</p>)}</>}
     {row.issues.map(issue=><p key={issue}>{issue}</p>)}
    </details>
   </>}
   <Suspense fallback={<p role="status">Abrindo observações…</p>}>
    <AnaNotes op={detail.op} material={detail.material} orders={orders} targets={targets}
     onOrder={op=>onChange({op,material:'',row:null})} onClearMaterial={()=>onChange({op:detail.op,material:'',row:null})}/>
   </Suspense>
  </div>
 </dialog>;
}

export default function AnaCheck({boms,bomsReady,bomsUnavailable,bom,onBomChange,onAssistantOrder,canRobot=false}:{boms:Dataset[];bomsReady:boolean;bomsUnavailable?:boolean;bom:string;onBomChange:(id:string)=>void;onAssistantOrder?:(order:string)=>void;/** ADM com senha: vê e comanda o estorno de consumo extra. */canRobot?:boolean}){
 const [result,setResult]=useState<Result|null>(null);
 const [source,setSource]=useState<Source|null>(null);
 const [busy,setBusy]=useState(false),[error,setError]=useState(''),[uploadOpen,setUploadOpen]=useState(false);
 const [order,setOrder]=useState(''),[orderQuery,setOrderQuery]=useState('');
 useEffect(()=>{onAssistantOrder?.(order);return ()=>onAssistantOrder?.('');},[order,onAssistantOrder]);
 const [orderFilter,setOrderFilter]=useState<OrderFilter>('all'),[orderPage,setOrderPage]=useState(0);
 const [query,setQuery]=useState(''),[filter,setFilter]=useState<AnaReviewFilter>('all'),[page,setPage]=useState(0);
 const [partQuery,setPartQuery]=useState(''),partPanel=useRef<HTMLDivElement>(null);
 const scrapView=filter==='scrap';
 const [detail,setDetail]=useState<Detail|null>(null),[emailOpen,setEmailOpen]=useState(false);
 const running=useRef(false),request=useRef(0),activeBom=useRef(bom),orderSearchRef=useRef<HTMLInputElement>(null),materialHeading=useRef<HTMLHeadingElement>(null);
 activeBom.current=bom;
 useEffect(()=>{
  request.current++;running.current=false;setBusy(false);
  setResult(null);setSource(null);setError('');setUploadOpen(false);
  setOrder('');setOrderQuery('');setOrderFilter('all');setOrderPage(0);
  setDetail(null);setEmailOpen(false);setPartQuery('');
  return()=>{request.current++;};
 },[bom]);
 const search=useDeferredValue(query),opSearch=useDeferredValue(orderQuery);
 const orders=useMemo(()=>anaReviewOrders(result?.rows||[]),[result]);
 const coverageByOrder=useMemo(()=>new Map(result?.orderCoverage.map(item=>[item.op,item])),[result]);
 const rowsByOrder=useMemo(()=>{
  const index=new Map<string,AnaRecord[]>();
  for(const row of result?.rows||[]){
   const rows=index.get(row.op);
   if(rows)rows.push(row);
   else index.set(row.op,[row]);
  }
  return index;
 },[result]);
 const matchingOrders=useMemo(()=>{
  const term=opSearch.trim();
  return term?orders.filter(item=>rowsByOrder.get(item.op)?.some(row=>anaReviewMatches(row,term))):orders;
 },[orders,rowsByOrder,opSearch]);
 const orderCounts=useMemo(()=>Object.fromEntries(orderFilters.map(({value})=>[value,matchingOrders.filter(item=>matchesOrderFilter(item,value)).length])),[matchingOrders]);
 const availableOrders=useMemo(()=>matchingOrders.filter(item=>matchesOrderFilter(item,orderFilter)),[matchingOrders,orderFilter]);
 const orderPages=Math.max(1,Math.ceil(availableOrders.length/orderPageSize));
 const currentOrderPage=Math.min(orderPage,orderPages-1);
 const visibleOrders=availableOrders.slice(currentOrderPage*orderPageSize,(currentOrderPage+1)*orderPageSize);
 const orderCoverage=coverageByOrder.get(order);
 const orderRows=rowsByOrder.get(order);
 const scoped=useMemo(()=>(orderRows||[]).filter(row=>anaReviewMatches(row,search)),[orderRows,search]);
 const counts=useMemo(()=>anaReviewCounts(scoped),[scoped]);
 const filtered=useMemo(()=>anaReviewRows(scoped,filter,'',true),[scoped,filter]);
 const pages=Math.max(1,Math.ceil(filtered.length/materialPageSize)),current=Math.min(page,pages-1);
 const visible=filtered.slice(current*materialPageSize,(current+1)*materialPageSize);
 const mb51UnitWarning=result?.warnings.find(warning=>warning.startsWith('A MB51 lida não informa UM básica'));
 const kobCutWarning=result?.warnings.find(warning=>warning.startsWith(KOB1_CUT_PREFIX));
 const sourceWarnings=result?.warnings.filter(warning=>warning!==mb51UnitWarning&&warning!==kobCutWarning&&!warning.startsWith('Conferência independente'))||[];
 const emailRows=useMemo(()=>{
  if(orderRows)return anaReviewRows(orderRows,filter,query,true);
  const allowed=new Set(orders.filter(item=>matchesOrderFilter(item,orderFilter)).map(item=>item.op));
  return (result?.rows||[]).filter(row=>allowed.has(row.op)&&anaReviewMatches(row,orderQuery));
 },[orderRows,filter,query,orders,orderFilter,result,orderQuery]);
 const emailStatus=orderRows?({all:'all',pending:'shortage',extra:'excess',scrap:'scrap',review:'review',complete:'complete',neutral:'all'} as const)[filter]:'all';
 const emailFlag=orderRows?'all':orderFilter==='complete'?'balanced':orderFilter==='review'?'review':'all';
 const emailQuery=orderRows?query:orderQuery;
 const emailLabel=(orderRows?`OP ${order} · ${materialFilters.find(item=>item.value===filter)?.label||''}`:orderFilters.find(item=>item.value===orderFilter)?.label||'Todas as OPs')+(emailQuery.trim()?` · busca “${emailQuery.trim()}”`:'');

 function accept(next:Result,nextSource:Source){
  setResult(next);setSource(nextSource);setError('');setUploadOpen(false);
  setOrder(current=>next.orders.includes(current)?current:'');
  setOrderPage(0);setPage(0);setDetail(null);setEmailOpen(false);
 }
 async function refresh(){
  if(running.current||!bom)return;
  const n=++request.current,target=bom;
  running.current=true;setBusy(true);setError('');
  try{const next=await readBomAnaCheck(target);if(n===request.current&&activeBom.current===target)accept(next,{kind:'sheets',label:'BOM × OP · MB51 · KOB1 · ZPP009'});}
  catch(e){if(n===request.current)setError((e as Error).message);}
  finally{if(n===request.current){running.current=false;setBusy(false);}}
 }
 async function compare(kob:Parameters<typeof anaUploadedCheck>[0],zpp:Parameters<typeof anaUploadedCheck>[1],label:string){
  if(running.current||!bom)return;
  const n=++request.current,target=bom;running.current=true;setBusy(true);setError('');
  try{const next=await readBomAnaCheck(target,{kob,zpp});if(n===request.current&&activeBom.current===target)accept(next,{kind:'files',label});}
  catch(e){if(n===request.current)setError((e as Error).message);}
  finally{if(n===request.current){running.current=false;setBusy(false);}}
 }
 function chooseOrder(op:string){
  const term=orderQuery.trim();
  const initialQuery=op.toLowerCase().includes(term.toLowerCase())?'':term;
  const nextCounts=anaReviewCounts(rowsByOrder.get(op)||[]);
  setOrder(op);setQuery(initialQuery);setPage(0);setDetail(null);
  setFilter(initialQuery?'all':anaReviewDefaultFilter(nextCounts));
  requestAnimationFrame(()=>materialHeading.current?.focus());
 }
 function chooseFilter(next:AnaReviewFilter){setFilter(next);setPage(0);}
 async function exportRows(summary=false){
  if(!result)return;
  try{
   const x=await import('xlsx'),book=x.utils.book_new();
   if(summary){
    const sheet=x.utils.json_to_sheet(availableOrders.map(item=>({
     BOM:`${result.bomScope.name} · ${result.bomScope.revision}`,OP:item.op,Materiais:item.total,Pendências:item.pending,'Consumo extra':item.extra,
     Conferidos:item.complete,'Dados para conferir':item.review,'Sem previsão e sem consumo':item.neutral,
     'Cobertura da OP':coverageLabel[coverageByOrder.get(item.op)?.coverage||'both'],
    })));
    sheet['!cols']=[{wch:30},{wch:18},{wch:12},{wch:14},{wch:16},{wch:13},{wch:23},{wch:29},{wch:34}];
    sheet['!autofilter']={ref:sheet['!ref']!};
    x.utils.book_append_sheet(book,sheet,'Resumo por OP');
   }else{
    const sheet=x.utils.json_to_sheet(filtered.map(row=>{
     const {planned,consumed,difference}=anaReviewQuantities(row);
     const scrap=row.portal?.scrapProcess;
     return {
      BOM:`${result.bomScope.name} · ${result.bomScope.revision}`,OP:row.op,Material:row.material,Descrição:anaReviewDescription(row),
      'Na BOM cadastrada':row.portal?.inBom?'Sim':'Não','Previsto BOM × OP':row.portal?.required??null,'Consumido MB51':row.portal?.consumed??null,'Unidade MB51 confirmada':row.portal?.mb51UnitConfirmed?'Sim':'Não',
      'Previsto ZPP009':planned,'Consumido KOB1':scrap?row.actual:consumed,'Diferença KOB1 - ZPP009':scrap?scrap.originalDifference:difference,
      'ZPP009 - BOM cadastrada':row.portal?.zppDifference??null,'KOB1 - MB51':row.portal?.kobDifference??null,
      Unidade:row.unit,Situação:row.statusLabel,Resultado:anaReviewOutcome(row).label,
      'Cobertura da OP':coverageLabel[row.coverage],'Descrição original':row.description,'Avisos':anaReviewOutcome(row).detail,
      'Aviso auxiliar BOM / MB51':anaAuxiliaryOutcome(row)?.label||'','Detalhe auxiliar BOM / MB51':anaAuxiliaryOutcome(row)?.detail||'',
      'Leitura KOB1':result.sourceReadAt.KOB1,'Leitura ZPP009':result.sourceReadAt.ZPP009,'Leitura MB51':result.sourceReadAt.MB51,
      'Linhas KOB1 lidas':row.kobEvidence?.sourceRows??null,'Cópias KOB1 ignoradas':row.kobEvidence?.duplicates??0,
      'Linhas KOB1 consideradas':row.kobEvidence?.postings.map(posting=>posting.sourceRow).join(', ')||'',
      'Documentos KOB1':row.kobEvidence?.postings.map(posting=>posting.document).filter(Boolean).join(' · ')||'',
      'Scrap Process (1500)':scrap?.quantity??null,'Consumo de produção':consumed,'Diferença de produção':difference,
      'Referências do Scrap Process':scrap?.documents.join(' · ')||'',
     };
    }));
    sheet['!cols']=[30,18,19,55,20,20,20,25,20,20,27,27,20,12,30,30,34,55,80,30,80,27,27,27,20,23,28,35,22,22,22,36].map(wch=>({wch}));
    sheet['!autofilter']={ref:sheet['!ref']!};
    x.utils.book_append_sheet(book,sheet,scrapView?'Scrap Process':'Materiais da OP');
   }
   x.writeFile(book,summary?'CHECK_BOMS_Resumo_OPs.xlsx':`CHECK_BOMS_${scrapView?'Scrap_Process_':''}OP_${order}.xlsx`);
  }catch(e){setError((e as Error).message);}
 }

 return <div className="ana-independent ana-review">
  <section className="ana-review-source" aria-label="Fontes da conferência">
   <div className="ana-source-title">
     <h1>Check BOMs</h1>
     <p>Materiais e OPs do BOM × OP conferidos com MB51, KOB1 e ZPP009</p>
   </div>
   <div className="ana-source-controls">
    <div className="ana-source-actions">
     <button type="button" className="primary" disabled={busy||!bomsReady||!bom} onClick={()=>void refresh()}>
      <RefreshCw size={16} className={busy?'spin':''}/>{busy?'Atualizando…':source?.kind==='sheets'?'Atualizar pelo Sheets':'Consultar Sheets'}
     </button>
     <button type="button" aria-expanded={uploadOpen} aria-controls="ana-upload-area" disabled={busy||!bomsReady||!bom} onClick={()=>setUploadOpen(!uploadOpen)}>
      <FileSpreadsheet size={16}/>Enviar arquivos<ChevronDown size={14}/>
     </button>
     <button type="button" className="ana-email-button" disabled={busy||!result?.rows.length} onClick={()=>setEmailOpen(true)} title="Preparar e-mail com as divergências e os esclarecimentos"><Mail size={16}/>E-mail</button>
    </div>
    {source&&result?.readAt&&<p className="ana-source-meta" title={source.label}>
     {source.kind==='sheets'?'Google Sheets':'Arquivos SAP'} <span aria-hidden="true">·</span> <time dateTime={result.readAt}>{new Date(result.readAt).toLocaleString('pt-BR')}</time>
    </p>}
   </div>
  </section>
  <section className="panel ana-bom-scope" aria-label="BOM da conferência">
   <div className="ana-scope-row">
    <div className="ana-scope-picker">
     <label>BOM da conferência<select aria-label="BOM do CHECK BOMS" value={boms.length?bom:''} disabled={!bomsReady||!boms.length} onChange={event=>onBomChange(event.target.value)}>
      {!boms.length&&<option value="">{bomsUnavailable?'BOMs indisponíveis':bomsReady?'Nenhuma BOM cadastrada':'Carregando BOMs…'}</option>}
      {boms.map(item=><option key={item.id} value={item.id}>{item.name} · {item.revision} · {item.ops?.length||0} OPs</option>)}
     </select></label>
     {!result&&<p>Usa o cadastro e o consumo SAP da mesma BOM selecionada no BOM × OP.</p>}
    </div>
    {result&&<div className="ana-bom-coverage" role="status">
     <span>OPs cadastradas <b>{result.bomScope.orders}</b></span>
     <span>KOB1 <b>{result.bomScope.kobOrders}/{result.bomScope.orders}</b></span>
     <span>ZPP009 <b>{result.bomScope.zppOrders}/{result.bomScope.orders}</b></span>
     <span>MB51 <b>{result.bomScope.mb51Orders}/{result.bomScope.orders}</b></span>
    </div>}
   </div>
   {result&&<details className="ana-source-dates"><summary>Fontes e datas de leitura</summary>
    <p>Usa o cadastro e o consumo SAP da mesma BOM selecionada no BOM × OP.</p>
    <p>BOM cadastrada: {result.bomScope.updatedAt?new Date(result.bomScope.updatedAt).toLocaleString('pt-BR'):'sem data confirmada'}</p>
    {Object.entries(result.sourceReadAt).map(([name,time])=><p key={name}>{name}: {time?new Date(time).toLocaleString('pt-BR'):'não disponível'}</p>)}
    <p>Data de leitura indica quando o portal consultou a fonte. Confira no SAP o período e a completude do export.</p>
    <p>{result.bomScope.excludedOrders} OPs das extrações estão fora desta BOM. {result.bomScope.outsideBom} pares OP/material estão fora do cadastro e continuam visíveis para conferência.</p>
   </details>}
  </section>
  {canRobot&&<AnaExtra boms={boms} bom={bom}/>}
  <div id="ana-upload-area" hidden={!uploadOpen}><AnaUpload key={bom} busy={busy} onCompare={compare}/></div>
  {error&&<div className="ana-review-warning" role="alert">
   <TriangleAlert size={18}/><div><b>Não foi possível concluir a operação.</b><p>{error}</p>{result&&<small>A última conferência continua disponível.</small>}<div><PcpHelpButton guide="base-incompleta"/></div></div>
  </div>}
  {!result?<section className="panel ana-review-start">
   <FileSpreadsheet size={28} aria-hidden="true"/>
   <h2>{busy?'Lendo as fontes…':'Carregue as fontes para começar'}</h2>
   <p>Escolha a BOM e consulte as fontes atualizadas. Todas as OPs cadastradas aparecem, inclusive as que precisam de uma extração completa.</p>
  </section>:<>
   {sourceWarnings.length>0&&<details className="ana-review-warning ana-source-warnings">
    <summary><TriangleAlert size={16}/>Avisos da leitura <b>{fmt(sourceWarnings.length)}</b></summary>
    <ul>{sourceWarnings.map(warning=><li key={warning}>{warning}</li>)}</ul>
   </details>}
   {kobCutWarning&&<div className="ana-review-warning" role="note"><TriangleAlert size={18}/><p>{kobCutWarning}</p></div>}
   {mb51UnitWarning&&<div className="ana-review-warning" role="note"><TriangleAlert size={18}/><p>{mb51UnitWarning}</p></div>}
   <div ref={partPanel}><AnaPartSearch rows={result.rows} orders={result.orders} bomLabel={`${result.bomScope.name} · ${result.bomScope.revision}`} query={partQuery} onQuery={setPartQuery}
    onOpen={row=>setDetail({op:row.op,material:row.material,row})} onError={setError}/></div>
   <div className={`ana-check-grid${orderRows?' has-selection':''}`}>
    <aside className="panel ana-review-orders" aria-labelledby="ana-orders-title">
     <header className="ana-orders-heading">
      <div><h2 id="ana-orders-title">Ordens de produção</h2><p>{`${fmt(orders.length)} OPs da BOM selecionada`}</p></div>
      <button type="button" className="ana-icon-button" disabled={!availableOrders.length||busy} onClick={()=>void exportRows(true)} title="Exportar resumo das OPs" aria-label="Exportar resumo das OPs"><Download size={17}/></button>
     </header>
     <SearchField inputRef={orderSearchRef} label="Buscar OP ou material" placeholder="OP, código ou descrição" value={orderQuery} onChange={value=>{
      setOrderQuery(value);setOrderPage(0);
      if(!orderQuery.trim()&&value.trim())setOrderFilter('all');
     }}/>
     <select className="ana-order-filter" aria-label="Filtrar situação das OPs" value={orderFilter} onChange={event=>{
      setOrderFilter(event.target.value as OrderFilter);setOrderPage(0);
     }}>
      {orderFilters.map(item=><option key={item.value} value={item.value}>{item.label} · {fmt(orderCounts[item.value])}</option>)}
     </select>
     <p className="ana-op-count" role="status">{`${fmt(availableOrders.length)} OPs na lista`}</p>
     {visibleOrders.length?<div className="ana-op-list">
      {visibleOrders.map(item=>{
       const status=orderStatus(item),coverage=coverageByOrder.get(item.op)?.coverage;
       const label=coverage&&coverage!=='both'?'Base incompleta':orderFilters.find(entry=>entry.value===status)?.label;
       return <button type="button" className="ana-op-card" key={item.op} aria-pressed={order===item.op} onClick={()=>chooseOrder(item.op)}>
        <span className="ana-op-identity">
         <b translate="no">{item.op}</b>
         <span className={`ana-op-status is-${status}`}><i aria-hidden="true"/>{label}</span>
        </span>
        <span className="ana-op-meta">{`${fmt(item.total)} materiais`}{item.attention>0&&<> <span aria-hidden="true">·</span> {`${fmt(item.attention)} para conferir`}</>}</span>
        <ArrowRight className="ana-op-arrow" size={15} aria-hidden="true"/>
       </button>;
      })}
     </div>:<div className="ana-review-empty"><Search size={24}/><h3>Nenhuma OP encontrada</h3><p>Ajuste a busca ou a situação selecionada.</p></div>}
     <Pagination page={currentOrderPage} pages={orderPages} count={availableOrders.length} size={orderPageSize} onPage={setOrderPage}/>
    </aside>
    {!orderRows?<section className="panel ana-review-start ana-review-select">
     <ClipboardList size={30} aria-hidden="true"/><h2>Selecione uma OP</h2>
     <p>Busque pelo número da ordem, pelos últimos dígitos do código SAP ou pela descrição do material.</p>
    </section>:<section className="panel ana-review-materials" aria-labelledby="ana-op-title">
     <button type="button" className="ana-back-orders" onClick={()=>{
      setOrder('');setDetail(null);
      requestAnimationFrame(()=>orderSearchRef.current?.focus());
     }}><ArrowLeft size={16}/>Voltar às OPs</button>
     <header className="ana-review-section-head">
      <div>
       <span className="ana-step">Conferência de materiais</span>
       <h2 ref={materialHeading} id="ana-op-title" tabIndex={-1}>OP <span translate="no">{order}</span></h2>
       <p>{`${fmt(orderRows.length)} materiais`} <span aria-hidden="true">·</span> {orderCoverage?.coverage==='both'?'OP nas duas fontes':'Base incompleta'}</p>
      </div>
      <div className="ana-material-actions">
       <button type="button" className="ana-quiet-button" onClick={()=>setDetail({op:order,material:'',row:null})}><MessageSquare size={15}/>Observações</button>
       <button type="button" className="ana-quiet-button ana-email-button" disabled={busy||!orderRows.length} onClick={()=>setEmailOpen(true)}><Mail size={16}/>E-mail da OP</button>
       <button type="button" className="ana-quiet-button" disabled={!filtered.length||busy} onClick={()=>void exportRows()}><Download size={16}/>Exportar Excel</button>
      </div>
     </header>
     {orderCoverage&&orderCoverage.coverage!=='both'&&<div className="ana-review-warning">
      <TriangleAlert size={18}/><div><b>{coverageLabel[orderCoverage.coverage]}</b><p>Confira o período e o escopo da extração SAP. A diferença fica em branco até a OP constar nas duas fontes.</p><PcpHelpButton guide="base-incompleta"/></div>
     </div>}
     <SearchField label="Buscar material na OP" placeholder="Código SAP ou descrição" value={query} onChange={value=>{
      setQuery(value);setPage(0);
      if(!scrapView&&!query.trim()&&value.trim())setFilter('all');
     }}/>
     <div className="ana-review-tabs" role="group" aria-label="Situação dos materiais">
      {materialFilters.map(item=><button type="button" key={item.value} className={`is-${item.value}`} aria-pressed={filter===item.value} onClick={()=>chooseFilter(item.value)}>
       {item.label}<b>{fmt(item.value==='all'?scoped.length:counts[item.value])}</b>
      </button>)}
     </div>
     <p className="ana-review-table-caption" role="status">{`${fmt(filtered.length)} materiais neste filtro`}
      {filtered.length===1&&<button type="button" className="ana-quiet-button ana-part-jump" onClick={()=>{setPartQuery(filtered[0].material);partPanel.current?.scrollIntoView?.({behavior:'smooth',block:'start'});}}>Ver {filtered[0].material} em todas as OPs</button>}</p>
     {visible.length?<>
      <TableViewport label="Materiais da OP">
       <table className="ana-material-table" role="table">
        <colgroup><col className="ana-col-material"/><col className="ana-col-quantity"/><col className="ana-col-quantity"/><col className="ana-col-quantity"/><col className="ana-col-quantity"/><col className="ana-col-quantity"/><col className="ana-col-outcome"/></colgroup>
        <thead role="rowgroup"><tr role="row">
         <th scope="col" role="columnheader">Material</th>
         {scrapView?<>
          <th scope="col" role="columnheader" className="num">KOB1<small>Total líquido</small></th>
          <th scope="col" role="columnheader" className="num">Scrap Process<small>Depósito 1500</small></th>
         </>:<>
          <th scope="col" role="columnheader" className="num">BOM × OP<small>Previsto cadastrado</small></th>
          <th scope="col" role="columnheader" className="num">MB51<small>261 − 262</small></th>
         </>}
         <th scope="col" role="columnheader" className="num">Previsto<small>ZPP009 · BOM QTY</small></th>
         <th scope="col" role="columnheader" className="num">Consumido<small>KOB1 · produção</small></th>
         <th scope="col" role="columnheader" className="num">Diferença<small>Produção − ZPP009</small></th>
         <th scope="col" role="columnheader">Situação</th>
        </tr></thead>
        <tbody role="rowgroup">{visible.map(row=>{
         const {planned,consumed,difference}=anaReviewQuantities(row);
         const scrap=row.portal?.scrapProcess;
         return <tr role="row" key={row.id}>
          <td role="cell" className="ana-material-cell">
           <b className="ana-material-code" translate="no">{row.material}</b>
           <span className="ana-material-name" translate="no">{anaReviewDescription(row)}</span>
           {row.portal&&!row.portal.inBom&&<small>Fora da BOM cadastrada</small>}
           {scrapView&&scrap&&<small>Documentos MIGO <span translate="no">{scrap.documents.join(' · ')}</span></small>}
          </td>
          {scrapView?<>
           <td role="cell" className="num"><span className="ana-mobile-label" aria-hidden="true">KOB1</span><b>{fmt(row.actual)}</b></td>
           <td role="cell" className="num"><span className="ana-mobile-label" aria-hidden="true">Scrap Process</span><b>{fmt(scrap?.quantity)}</b></td>
          </>:<>
           <td role="cell" className="num"><span className="ana-mobile-label" aria-hidden="true">BOM × OP</span><b>{fmt(row.portal?.required)}</b>{row.portal?.unit&&<small translate="no">{row.portal.unit}</small>}</td>
           <td role="cell" className="num"><span className="ana-mobile-label" aria-hidden="true">MB51</span><b>{fmt(row.portal?.consumed)}</b>{row.portal?.consumed!==null&&(row.portal?.mb51UnitConfirmed?<small translate="no">{row.portal?.unit||row.unit}</small>:<small>UM não informada</small>)}</td>
          </>}
          <td role="cell" className="num"><span className="ana-mobile-label" aria-hidden="true">Previsto</span><b>{fmt(planned)}</b>{row.unit&&planned!==null&&<small translate="no">{row.unit}</small>}{planned!==null&&!row.bomSeen&&<small>Sem linha na ZPP009</small>}</td>
          <td role="cell" className="num"><span className="ana-mobile-label" aria-hidden="true">Consumido</span><b>{fmt(consumed)}</b>{row.unit&&consumed!==null&&<small translate="no">{row.unit}</small>}{consumed!==null&&!row.actualSeen&&<small>Sem linha na KOB1</small>}
           {!scrapView&&scrap&&<small>Scrap Process <span translate="no">{fmt(scrap.quantity)}</span></small>}
          </td>
          <td role="cell" className="num ana-difference"><span className="ana-mobile-label" aria-hidden="true">Diferença</span><b>{signed(difference)}</b></td>
          <td role="cell" className="ana-material-status">
           <div><Outcome row={row}/>
            <button type="button" className="ana-icon-button" title="Detalhes e esclarecimentos" aria-label={`Detalhes do material ${row.material}`} onClick={()=>setDetail({op:row.op,material:row.material,row})}><ArrowRight size={16}/></button>
           </div>
          </td>
         </tr>;
        })}</tbody>
       </table>
      </TableViewport>
      <Pagination page={current} pages={pages} count={filtered.length} size={materialPageSize} onPage={setPage}/>
     </>:<div className="ana-review-empty"><Check size={24}/><h3>Nenhum material neste filtro</h3><p>Escolha outra situação ou ajuste a busca.</p></div>}
    </section>}
   </div>
   <details className="ana-review-method panel">
    <summary><Info size={16}/>Como o Check da Ana compara as fontes</summary>
    <div>
     <p>O consumo de produção é o líquido da KOB1 menos o Scrap Process confirmado. O Check BOMs cruza a referência do documento, o ano, a OP, o material e as quantidades, considerando o sinal dos estornos. A diferença compara esse consumo com o previsto na ZPP009.</p>
     <p>Cópias idênticas de um lançamento KOB1 identificado por documento e contexto são contadas uma única vez. Documentos, itens ou valores diferentes continuam separados. As linhas consideradas e ignoradas aparecem no detalhe do material.</p>
     <p>A lista usa as OPs e os materiais da BOM cadastrada. O consumo MB51 segue a mesma leitura do BOM × OP, com <b>261 − 262</b>. ZPP009 − BOM cadastrada e KOB1 − MB51 aparecem nos detalhes e no Excel.</p>
     <p>Diferença negativa indica consumo abaixo do previsto. Diferença positiva indica consumo extra, inclusive material sem previsão na BOM. Zero indica que as quantidades conferem.</p>
     <p>Quando uma OP inteira está ausente de uma das fontes, a base fica incompleta. Unidades incompatíveis, quantidades inválidas e saldo líquido negativo entram em Revisar dados.</p>
    </div>
   </details>
  </>}
  {emailOpen&&result&&<Suspense fallback={<p role="status">Preparando o e-mail…</p>}>
   <AnaEmail filtered={emailRows} all={result.rows} filter={{order:orderRows?order:'all',flag:emailFlag,status:!orderRows&&orderFilter==='difference'?'divergent':emailStatus,query:emailQuery}}
    filterLabel={emailLabel} scopeOrders={orderRows?1:new Set(emailRows.map(row=>row.op)).size} readAt={result.readAt}
    bom={{id:result.bomScope.id,label:`${result.bomScope.name} · ${result.bomScope.revision}`}} onClose={()=>setEmailOpen(false)}/>
  </Suspense>}
  {detail&&result&&<MaterialDetail detail={detail} rows={result.rows} orders={result.orders} mb51ReadAt={result.sourceReadAt.MB51} onChange={setDetail} onClose={()=>setDetail(null)}/>}
 </div>;
}
