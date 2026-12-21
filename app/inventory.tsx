import {useEffect,useMemo,useRef,useState} from 'react';
import {ClipboardList,Download,MapPin,RefreshCw,Search} from 'lucide-react';
import {requestJson} from '@/lib/api';
import type {Dataset} from '@/lib/materials';
import {readAutomatic,clearAutomaticCache} from '@/lib/automatic-worker-client';
import {inventoryItems,countDifference,abcClasses,engineeringPartNumber,ABC_LIMITS,type AbcClass,type InventoryItem,type PostoSource} from '@/lib/inventory';
import type {PostoResponse} from '@/lib/posto-a-posto';
import {postoSheetRows,etiquetasPostoSources} from '@/lib/posto-sheet';
import './inventory.css';

const DEPOTS=['7000','7001'] as const;
const COUNT_KEY='wbyd:inventario:contagem';
type Counts=Record<string,{counted:number;at:string;by?:string}>;
const money=(value:number|null|undefined)=>value===null||value===undefined?'—':value.toLocaleString('pt-BR',{style:'currency',currency:'BRL'});
const qty=(value:number|null|undefined)=>value===null||value===undefined?'—':value.toLocaleString('pt-BR',{maximumFractionDigits:3});
function loadCounts():Counts{try{return JSON.parse(localStorage.getItem(COUNT_KEY)||'{}')||{};}catch{return {};}}
function clearLocalCounts(){try{localStorage.removeItem(COUNT_KEY);}catch{/* sem armazenamento */}}
const SYNC_MS=15_000;

export default function Inventory(){
 const [items,setItems]=useState<InventoryItem[]>([]);
 const [loading,setLoading]=useState(true),[step,setStep]=useState(''),[errors,setErrors]=useState<string[]>([]);
 const [readAt,setReadAt]=useState(''),[postoCount,setPostoCount]=useState(0);
 const [depot,setDepot]=useState<'todos'|'7000'|'7001'>('todos');
 const [abcFilter,setAbcFilter]=useState<''|AbcClass>('');
 const [top,setTop]=useState(50),[query,setQuery]=useState(''),[posto,setPosto]=useState('');
 const [counts,setCounts]=useState<Counts>({});
 const [canEdit,setCanEdit]=useState(false),[canClear,setCanClear]=useState(false);
 const [sync,setSync]=useState<{state:'loading'|'ok'|'saving'|'error';message?:string;at?:string}>({state:'loading'});
 const revision=useRef(''),pending=useRef(0);

 // Contagens compartilhadas: ficam no banco do site e são relidas a cada 15 s
 // (e ao voltar para a aba), para celular, PC e colegas verem o mesmo número.
 async function pullCounts(force=false){
  if(pending.current)return;
  try{
   const body=await requestJson('/api/inventory-counts'+(!force&&revision.current?'?revision='+encodeURIComponent(revision.current):''));
   setCanEdit(!!body.canEdit);setCanClear(!!body.canClear);
   if(!body.unchanged&&!pending.current){setCounts(body.counts||{});revision.current=body.revision||'';}
   setSync({state:'ok',at:new Date().toISOString()});
   return body;
  }catch(e){setSync({state:'error',message:(e as Error).message});return null;}
 }
 useEffect(()=>{
  let alive=true;
  (async()=>{
   const body=await pullCounts(true);
   // Contagens antigas, salvas só neste navegador: sobem uma vez para o banco.
   const local=loadCounts(),keys=Object.keys(local).filter(key=>!(body?.counts||{})[key]);
   if(alive&&body?.canEdit&&keys.length){
    for(const key of keys)await requestJson('/api/inventory-counts',{key,counted:local[key].counted}).catch(()=>null);
    clearLocalCounts();await pullCounts(true);
   }else if(body?.canEdit&&!keys.length)clearLocalCounts();
  })();
  const timer=setInterval(()=>{if(document.visibilityState==='visible')void pullCounts();},SYNC_MS);
  const wake=()=>{if(document.visibilityState==='visible')void pullCounts();};
  document.addEventListener('visibilitychange',wake);window.addEventListener('focus',wake);
  return ()=>{alive=false;clearInterval(timer);document.removeEventListener('visibilitychange',wake);window.removeEventListener('focus',wake);};
 },[]);
 const run=useRef(0);

 async function load(fresh=false){
  const n=++run.current;
  setLoading(true);setErrors([]);
  const problems:string[]=[];
  try{
   if(fresh)clearAutomaticCache();
   setStep('Lendo o saldo dos depósitos 7000 e 7001…');
   const stock=(await Promise.all(DEPOTS.map(async id=>{
    try{const base:Dataset=await requestJson('/api/data?id='+id);const data=await readAutomatic(base);return {depot:id,rows:data.rows,readAt:data.updatedAt||''};}
    catch(e){problems.push(`Depósito ${id}: ${(e as Error).message}`);return null;}
   }))).filter(Boolean) as {depot:string;rows:any[];readAt:string}[];
   if(n!==run.current)return;
   setStep('Lendo o Posto a Posto das BOMs…');
   const boms:{id:string;name:string;revision:string}[]=await requestJson('/api/data').then(list=>Array.isArray(list)?list:[],()=>[]);
   const plans:{id:string;name:string;revision:string}[]=await requestJson('/api/plan-boms').then(body=>Array.isArray(body?.plans)?body.plans:[],()=>[]);
   const sources=(await Promise.all([...boms.filter(bom=>bom.id?.startsWith('consumo:')),...plans].map(async project=>{
    try{const body:PostoResponse=await requestJson('/api/posto-a-posto?id='+encodeURIComponent(project.id));return body.layout?.rows?.length?{project:[project.name,project.revision].filter(Boolean).join(' · '),rows:body.layout.rows}:null;}
    catch{return null;}
   }))).filter(Boolean) as PostoSource[];
   try{
    const fromLabels=etiquetasPostoSources(await requestJson('/api/etiquetas-postos'));
    if(fromLabels.length)sources.unshift(...fromLabels);
    else problems.push('O site de etiquetas não tem listas de Posto a Posto importadas.');
   }catch(e){problems.push('Site de etiquetas: '+(e as Error).message);}
   try{
    const sheet:{values:unknown[][]}=await requestJson('/api/posto-sheet');
    const rows=postoSheetRows(sheet.values||[]);
    if(rows.length)sources.unshift({project:'Planilha POSTO A POSTO',rows});
    else problems.push('A aba POSTO A POSTO da planilha está vazia.');
   }catch(e){problems.push('Planilha POSTO A POSTO: '+(e as Error).message);}
   if(n!==run.current)return;
   if(!stock.length)throw Error(problems.join(' ')||'Nenhum depósito pôde ser lido.');
   setItems(inventoryItems(stock,sources));
   setPostoCount(sources.length);
   setReadAt(stock.map(entry=>entry.readAt).filter(Boolean).sort().at(-1)||new Date().toISOString());
   setErrors(problems);
  }catch(e){if(n===run.current)setErrors([(e as Error).message,...problems.filter(p=>p!==(e as Error).message)]);}
  finally{if(n===run.current){setLoading(false);setStep('');}}
 }
 useEffect(()=>{void load();},[]);

 const postos=useMemo(()=>[...new Set(items.flatMap(item=>item.places.map(place=>String(place.posto))))].sort((a,b)=>a.localeCompare(b,'pt-BR',{numeric:true})),[items]);
 // Curva ABC sobre os depósitos escolhidos (antes de posto/busca), por volume × valor.
 const inDepot=useMemo(()=>items.filter(item=>depot==='todos'||item.depot===depot),[items,depot]);
 const abc=useMemo(()=>abcClasses(inDepot),[inDepot]);
 const abcSummary=useMemo(()=>{
  const out={A:{count:0,value:0},B:{count:0,value:0},C:{count:0,value:0}} as Record<AbcClass,{count:number;value:number}>;
  for(const item of inDepot){const c=abc.get(item.key)||'C';out[c].count++;out[c].value+=item.value;}
  return out;
 },[inDepot,abc]);
 const shown=useMemo(()=>{
  const words=query.trim().toLowerCase().split(/\s+/).filter(Boolean);
  const list=inDepot.filter(item=>(!abcFilter||abc.get(item.key)===abcFilter)
   &&(!posto||(posto==='sem'?!item.places.length:item.places.some(place=>place.posto===posto)))
   &&words.every(word=>`${item.material} ${engineeringPartNumber(item.description)} ${item.description} ${item.places.map(p=>p.label).join(' ')}`.toLowerCase().includes(word)));
  return top?list.slice(0,top):list;
 },[inDepot,abc,abcFilter,top,query,posto]);
 const totals=useMemo(()=>{
  let value=0,counted=0,diff=0;
  for(const item of shown){value+=item.value;const entry=counts[item.key];if(entry){counted++;diff+=countDifference(item,entry.counted)?.value||0;}}
  return {value,counted,diff};
 },[shown,counts]);

 function setCount(item:InventoryItem,raw:string){
  if(!canEdit)return;
  const text=raw.trim(),parsed=text===''?null:Number(text.replace(/\./g,'').replace(',','.'));
  const counted=parsed===null||!Number.isFinite(parsed)||parsed<0?null:parsed;
  if((counts[item.key]?.counted??null)===counted)return;
  setCounts(current=>{const next={...current};if(counted===null)delete next[item.key];else next[item.key]={counted,at:new Date().toISOString(),by:'você'};return next;});
  pending.current++;setSync({state:'saving'});
  requestJson('/api/inventory-counts',{key:item.key,counted})
   .then(body=>{pending.current--;if(!pending.current){setCounts(body.counts||{});revision.current=body.revision||'';}setSync({state:'ok',at:new Date().toISOString()});})
   .catch(e=>{pending.current--;setSync({state:'error',message:'A contagem de '+item.material+' não foi salva: '+(e as Error).message});void pullCounts(true);});
 }
 async function clearCounts(){
  if(!window.confirm('Apagar TODAS as contagens do inventário para todos os usuários?'))return;
  try{const body=await requestJson('/api/inventory-counts',undefined,30_000,'DELETE');setCounts(body.counts||{});revision.current=body.revision||'';}
  catch(e){setSync({state:'error',message:(e as Error).message});}
 }

 async function exportExcel(){
  const x=await import('xlsx');
  const rows=shown.map((item,index)=>{
   const entry=counts[item.key],diff=entry?countDifference(item,entry.counted):null;
   return {'#':index+1,Classe:abc.get(item.key)||'C',Depósito:item.depot,Material:item.material,'PN engenharia':engineeringPartNumber(item.description),Descrição:item.description,UM:item.unit,'Saldo SAP':item.quantity,'Valor unitário (R$)':item.unitValue===null?null:Math.round(item.unitValue*100)/100,'Valor total (R$)':Math.round(item.value*100)/100,
    Postos:item.places.map(place=>`${place.label} (${place.project})`).join(' | ')||'Sem posto cadastrado',
    'Contado':entry?.counted??null,'Diferença (qtd)':diff?.quantity??null,'Diferença (R$)':diff?.value??null,'Contado em':entry?new Date(entry.at).toLocaleString('pt-BR'):''};
  });
  const book=x.utils.book_new(),sheet=x.utils.json_to_sheet(rows);
  sheet['!cols']=[{wch:4},{wch:7},{wch:9},{wch:14},{wch:40},{wch:6},{wch:11},{wch:14},{wch:14},{wch:60},{wch:9},{wch:13},{wch:13},{wch:18}];
  x.utils.book_append_sheet(book,sheet,'Inventario');
  x.writeFile(book,`Inventario_7000_7001_${new Date().toISOString().slice(0,10)}.xlsx`);
 }

 return <section className="inventory panel" aria-busy={loading}>
  <div className="inventory-head">
   <div>
    <h2><ClipboardList size={20} aria-hidden="true"/>Inventário em curva ABC · volume × valor</h2>
    <p>Saldo livre do SAP nos depósitos 7000 e 7001 em curva ABC por volume × valor (quantidade × valor unitário): um item barato com muito volume também sobe, com os postos de cada material pelo Posto a Posto das BOMs.{readAt&&<> Saldo lido em {new Date(readAt).toLocaleString('pt-BR')}.</>} {postoCount?`${postoCount} fonte(s) de Posto a Posto lida(s) (etiquetas + planilha + BOMs).`:''}</p>
   </div>
   <div className="inventory-actions">
    <button type="button" className="primary" disabled={loading} onClick={()=>void load(true)}><RefreshCw size={16} className={loading?'spin':''}/>{loading?step||'Lendo…':'Atualizar saldos'}</button>
    <button type="button" disabled={loading||!shown.length} onClick={()=>void exportExcel()}><Download size={16}/>Exportar Excel</button>
   </div>
  </div>
  {errors.map(message=><p key={message} className="notice danger" role="alert">{message}</p>)}
  {sync.state==='error'&&sync.message&&<p className="notice danger" role="alert">{sync.message}</p>}
  <div className="inventory-filters">
   <label className="search"><Search size={15} aria-hidden="true"/><input value={query} onChange={e=>setQuery(e.target.value)} placeholder="Material, PN engenharia, descrição ou posto" aria-label="Buscar no inventário"/></label>
   <select value={depot} onChange={e=>setDepot(e.target.value as any)} aria-label="Depósito"><option value="todos">7000 + 7001</option><option value="7000">Só 7000</option><option value="7001">Só 7001</option></select>
   <select value={posto} onChange={e=>setPosto(e.target.value)} aria-label="Posto"><option value="">Todos os postos</option>{postos.map(p=><option key={p} value={p}>{p}</option>)}<option value="sem">Sem posto cadastrado</option></select>
   <select value={abcFilter} onChange={e=>setAbcFilter(e.target.value as any)} aria-label="Classe ABC"><option value="">Classes A, B e C</option><option value="A">Só classe A</option><option value="B">Só classe B</option><option value="C">Só classe C</option></select>
   <select value={top} onChange={e=>setTop(Number(e.target.value))} aria-label="Quantidade de materiais">{[20,50,100,200,500].map(n=><option key={n} value={n}>Top {n}</option>)}<option value={0}>Todos</option></select>
  </div>
  <div className="inventory-abc" aria-label="Curva ABC">
   {(['A','B','C'] as AbcClass[]).map(c=><button type="button" key={c} className={'abc-card abc-'+c.toLowerCase()+(abcFilter===c?' is-active':'')} aria-pressed={abcFilter===c} onClick={()=>setAbcFilter(abcFilter===c?'':c)}>
    <b>Classe {c}</b>
    <span>{abcSummary[c].count} {abcSummary[c].count===1?'item':'itens'} · {money(abcSummary[c].value)}</span>
    <small>{c==='A'?`até ${ABC_LIMITS.A*100}% do valor`:c==='B'?`de ${ABC_LIMITS.A*100}% a ${ABC_LIMITS.B*100}% do valor`:`últimos ${Math.round((1-ABC_LIMITS.B)*100)}% do valor`}</small>
   </button>)}
  </div>
  <div className="inventory-totals">
   <span><b>{shown.length}</b> materiais</span>
   <span>Valor na lista <b>{money(totals.value)}</b></span>
   <span>Contados <b>{totals.counted}/{shown.length}</b></span>
   <span className={totals.diff<0?'is-neg':totals.diff>0?'is-pos':''}>Diferença contada <b>{money(totals.diff)}</b></span>
   {canClear&&Object.keys(counts).length>0&&<button type="button" className="link" onClick={()=>void clearCounts()}>Limpar contagens</button>}
   <span className={'inventory-sync is-'+sync.state} role="status">{sync.state==='loading'?'Carregando contagens…':sync.state==='saving'?'Salvando contagem…':sync.state==='error'?'Contagens sem sincronizar':`Contagens compartilhadas · atualizado ${sync.at?new Date(sync.at).toLocaleTimeString('pt-BR',{hour:'2-digit',minute:'2-digit',second:'2-digit'}):''}`}</span>
  </div>
  <div className="inventory-scroll">
   <table>
    <thead><tr><th>#</th><th>Classe</th><th>Material</th><th>Dep.</th><th className="num">Saldo SAP</th><th className="num">Valor unit.</th><th className="num">Valor total</th><th>Postos</th><th className="num">Contado</th><th className="num">Diferença</th></tr></thead>
    <tbody>
     {shown.map((item,index)=>{
      const entry=counts[item.key],diff=entry?countDifference(item,entry.counted):null;
      return <tr key={item.key} className={diff?diff.quantity===0?'is-ok':'is-diff':''}>
       <td className="rank">{index+1}</td>
       <td><span className={'abc-badge abc-'+(abc.get(item.key)||'C').toLowerCase()}>{abc.get(item.key)||'C'}</span></td>
       <td><b className="code">{item.material}</b>{engineeringPartNumber(item.description)&&<span className="eng-pn">PN eng. {engineeringPartNumber(item.description)}</span>}<small>{item.description}</small></td>
       <td><span className="depot">{item.depot}</span></td>
       <td className="num">{qty(item.quantity)} <small>{item.unit}</small></td>
       <td className="num">{money(item.unitValue)}</td>
       <td className="num"><b>{money(item.value)}</b></td>
       <td className="places">{item.places.length?item.places.map(place=><span key={place.label+place.project} title={place.project}><MapPin size={12} aria-hidden="true"/>{place.label}</span>):<em>Sem posto cadastrado</em>}</td>
       <td className="num"><input key={item.key+':'+(entry?.counted??'')} inputMode="decimal" disabled={!canEdit} title={entry?`Contado por ${entry.by||'—'} em ${new Date(entry.at).toLocaleString('pt-BR')}`:canEdit?'Digite a quantidade contada':'Entre com a senha para anotar contagens'} aria-label={`Quantidade contada de ${item.material} no ${item.depot}`} defaultValue={entry?String(entry.counted).replace('.',','):''} onBlur={e=>setCount(item,e.target.value)} onKeyDown={e=>{if(e.key==='Enter')(e.target as HTMLInputElement).blur();}}/></td>
       <td className="num">{diff?<><b>{diff.quantity>0?'+':''}{qty(diff.quantity)}</b><small>{money(diff.value)}</small></>:'—'}</td>
      </tr>;
     })}
     {!loading&&!shown.length&&<tr><td colSpan={10} className="empty">Nenhum material com saldo e valor para esses filtros.</td></tr>}
    </tbody>
   </table>
  </div>
  <p className="inventory-note">As contagens ficam salvas no site e aparecem para todos (celular, PC e colegas) em até 15 segundos. {canEdit?'':'Para anotar contagens, entre com a senha.'}</p>
 </section>;
}
