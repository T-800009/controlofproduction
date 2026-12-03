import type {AnaRecord} from '@/lib/ana-check';
import {movementDate} from '@/lib/mb51-evidence';
import './ana-kob1-proof.css';
const fmt=(n:number|null)=>n===null?'—':n.toLocaleString('pt-BR',{maximumFractionDigits:9});
function date(value:unknown){
 if(typeof value==='number')return new Date(Date.UTC(1899,11,30)+Math.floor(value)*86400000).toLocaleDateString('pt-BR',{timeZone:'UTC'});
 return movementDate(String(value??'')).replace(/^(\d{4})-(\d{2})-(\d{2})(?:T.*)?$/,'$3/$2/$1')||'—';
}
export default function AnaKob1Proof({row}:{row:AnaRecord}){
 const audit=row.kobEvidence;if(!audit)return null;
 return <aside className="ana-kob1-proof" aria-label="Soma auditada da KOB1">
  {audit.duplicates>0&&<div className="ana-kob1-copy-note"><b>Duplicidade na KOB1 corrigida</b><p>O mesmo lançamento apareceu repetido na extração. Cada cópia idêntica foi contada uma única vez.</p></div>}
  <details><summary>Ver linhas e soma da KOB1</summary>
   <p>Linhas lidas: <b>{audit.sourceRows}</b> · Cópias ignoradas: <b>{audit.duplicates}</b> · Lançamentos considerados: <b>{audit.postings.length}</b></p>
   <p>Consumo líquido KOB1: <b>{fmt(row.actual)}</b></p>
   <ul>{audit.postings.map(posting=><li key={posting.sourceRow}>
    <b>Linha {posting.sourceRow} · Quantidade {fmt(posting.quantity)}</b>
    <p>Documento KOB1: <span translate="no">{posting.document||'—'}{posting.year?' / '+posting.year:''}</span> · Item: <span translate="no">{posting.item||'—'}</span></p>
    <p>Documento de referência: <b translate="no">{posting.reference||'—'}</b> · <span translate="no">{date(posting.date)}</span></p>
    {posting.duplicateRows.length>0&&<p className="ana-kob1-ignored">Cópias ignoradas nas linhas: <span translate="no">{posting.duplicateRows.join(', ')}</span></p>}
   </li>)}</ul>
   <p>Documentos e itens distintos continuam somados. Sem identificação suficiente, as linhas são mantidas para conferência.</p>
  </details>
 </aside>;
}
