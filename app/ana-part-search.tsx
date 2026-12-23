import {useDeferredValue,useEffect,useMemo,useRef,useState} from 'react';
import {ArrowRight,Download,PackageSearch,Search,X} from 'lucide-react';
import type {AnaRecord} from '@/lib/ana-check';
import {anaParts,findParts,partCounts,partOrders,partSheet,PART_STATE_LABEL,type PartState} from '@/lib/ana-part';
import TableViewport from '@/components/table-viewport';
import './ana-part-search.css';

const fmt=(value:number|null)=>value===null?'—':value.toLocaleString('pt-BR',{maximumFractionDigits:3});
const STATES:PartState[]=['yes','partial','no','review','absent'];
const SUGGESTIONS=8;

/** Um part number em todas as OPs da BOM: foi consumido, sim ou não. */
export default function AnaPartSearch({rows,orders,bomLabel,query,onQuery,onOpen,onError}:{rows:readonly AnaRecord[];orders:readonly string[];bomLabel:string;query:string;onQuery:(value:string)=>void;onOpen:(row:AnaRecord)=>void;onError:(message:string)=>void}){
 const [filter,setFilter]=useState<PartState|'all'>('all'),input=useRef<HTMLInputElement>(null),search=useDeferredValue(query);
 const parts=useMemo(()=>anaParts(rows),[rows]),found=useMemo(()=>findParts(parts,search),[parts,search]);
 const part=found.length===1?found[0]:null;
 const list=useMemo(()=>part?partOrders(part,orders):[],[part,orders]),counts=useMemo(()=>partCounts(list),[list]);
 useEffect(()=>setFilter('all'),[part?.material]);
 const shown=filter==='all'?list:list.filter(order=>order.state===filter),expected=list.length-counts.absent,typed=search.trim();
 async function exportRows(){
  if(!part)return;
  try{
   const x=await import('xlsx'),book=x.utils.book_new(),sheet=x.utils.json_to_sheet(partSheet(part,shown,bomLabel));
   sheet['!cols']=[30,16,42,16,13,18,16,13,10,16,17,8,34,52].map(wch=>({wch}));sheet['!autofilter']={ref:sheet['!ref']!};
   x.utils.book_append_sheet(book,sheet,'Material nas OPs');x.writeFile(book,`CHECK_BOMS_Material_${part.material.replace(/[^\w-]+/g,'_')}.xlsx`);
  }catch(error){onError((error as Error).message);}
 }
 return <section className="panel ana-part" aria-label="Part number nas OPs">
  <div className="ana-part-head">
   <div><h2><PackageSearch size={18} aria-hidden="true"/>Part number nas OPs</h2><p>Digite um código e veja em quais OPs desta BOM ele foi consumido.</p></div>
   <div className="ana-review-search ana-part-search"><Search size={17} aria-hidden="true"/>
    <input ref={input} aria-label="Buscar part number nas OPs" placeholder="Ex.: 10000001-00 ou descrição" value={query} onChange={event=>onQuery(event.target.value)}/>
    {query&&<button type="button" className="ana-search-clear" aria-label="Limpar part number" onClick={()=>{onQuery('');input.current?.focus();}}><X size={15}/></button>}
   </div>
  </div>
  {typed.length>0&&!part&&<div className="ana-part-options" role="status">
   {compactLength(typed)<3?<p>Digite pelo menos 3 caracteres.</p>:!found.length?<p>Nenhum material desta BOM corresponde a “{typed}”.</p>:<>
    <p>{found.length} materiais encontrados. Escolha um:</p>
    <div>{found.slice(0,SUGGESTIONS).map(item=><button type="button" key={item.material} onClick={()=>onQuery(item.material)}><b translate="no">{item.material}</b><small translate="no">{item.description}</small></button>)}</div>
    {found.length>SUGGESTIONS&&<p className="ana-review-muted">Mais {found.length-SUGGESTIONS}. Digite mais caracteres para reduzir a lista.</p>}</>}
  </div>}
  {part&&<div className="ana-part-result">
   <div className="ana-part-title">
    <div><h3><span translate="no">{part.material}</span> <small translate="no">{part.description}</small></h3>
     <p role="status">Consumido em <b>{counts.yes} de {expected}</b> OPs{counts.partial?`, parcial em ${counts.partial}`:''}{counts.no?`, sem consumo em ${counts.no}`:''}{counts.review?`, ${counts.review} para conferir`:''}.</p></div>
    <button type="button" className="ana-quiet-button" disabled={!shown.length} onClick={()=>void exportRows()}><Download size={16}/>Exportar Excel</button>
   </div>
   <div className="ana-review-tabs" role="group" aria-label="Consumido nas OPs">
    <button type="button" aria-pressed={filter==='all'} onClick={()=>setFilter('all')}>Todas<b>{list.length}</b></button>
    {STATES.filter(state=>counts[state]).map(state=><button type="button" key={state} aria-pressed={filter===state} onClick={()=>setFilter(state)}>{PART_STATE_LABEL[state]}<b>{counts[state]}</b></button>)}
   </div>
   <TableViewport className="ana-part-viewport" label={`Consumo de ${part.material} por OP`}>
    <table className="ana-part-table">
     <thead><tr><th scope="col">OP</th><th scope="col">Consumido?</th><th scope="col" className="num">Previsto<small>BOM × OP</small></th><th scope="col" className="num">Consumido<small>MB51, sem SCRAP</small></th><th scope="col" className="num">Falta</th><th scope="col" className="num">KOB1</th><th scope="col">Observação</th><th scope="col"><span className="sr-only">Detalhes</span></th></tr></thead>
     <tbody>{shown.map(order=><tr key={order.op} className={`is-${order.state}`}>
      <th scope="row" translate="no">{order.op}</th>
      <td><span className={`ana-part-answer is-${order.state}`}>{PART_STATE_LABEL[order.state]}</span></td>
      <td className="num">{fmt(order.required)}</td><td className="num"><b>{fmt(order.used)}</b></td><td className="num">{order.missing?fmt(order.missing):'—'}</td><td className="num">{fmt(order.kob1)}</td>
      <td className="ana-part-note">{order.note}</td>
      <td>{order.row&&<button type="button" className="ana-icon-button" title="Ver documentos e detalhes" aria-label={`Detalhes de ${part.material} na OP ${order.op}`} onClick={()=>onOpen(order.row!)}><ArrowRight size={16}/></button>}</td>
     </tr>)}</tbody>
    </table>
   </TableViewport>
  </div>}
 </section>;
}
const compactLength=(value:string)=>value.replace(/[-.\s]/g,'').length;
