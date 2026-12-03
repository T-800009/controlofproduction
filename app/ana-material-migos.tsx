import {useState} from 'react';
import {Copy,FileSearch} from 'lucide-react';
import type {AnaRecord} from '@/lib/ana-check';
import {movementDate} from '@/lib/mb51-evidence';
import './ana-material-migos.css';

const fmt=(n:number|null|undefined)=>n==null?'—':n.toLocaleString('pt-BR',{maximumFractionDigits:9});
const signed=(n:number)=>`${n>0?'+':''}${fmt(n)}`;
const date=(value:string)=>value?movementDate(value).replace(/^(\d{4})-(\d{2})-(\d{2})(?:T.*)?$/,'$3/$2/$1'):'Data não informada';

export default function AnaMaterialMigos({row,readAt}:{row:AnaRecord;readAt:string}){
 const [limit,setLimit]=useState(10),[notice,setNotice]=useState('');
 const portal=row.portal,evidence=portal?.mb51Evidence;
 const documents=evidence?.documents||[];
 const incomplete=documents.some(doc=>!doc.document||!doc.year||!doc.item);
 const ambiguous=portal?.issues.some(issue=>issue.includes('colidem na chave MB51'));
 async function copy(document:string){
  try{await navigator.clipboard.writeText(document);setNotice('Documento copiado para consultar no SAP.');}
  catch{setNotice('Não foi possível copiar. Selecione o número do documento.');}
 }
 return <section className="ana-material-migos" aria-label="Documentos MIGO do material">
  <header><div><h4><FileSearch size={16} aria-hidden="true"/>Documentos MIGO</h4><p>MB51 · OP <span translate="no">{row.op}</span></p></div><span className="ana-material-migos-count">Lançamentos: {fmt(documents.length)}</span></header>
  {!readAt?<p className="ana-migos-message">MB51 indisponível nesta conferência. Atualize as fontes para consultar os documentos.</p>
   :ambiguous?<p className="ana-migos-message">Código do material ambíguo na MB51. Confira o material original antes de consultar os documentos.</p>
   :!documents.length?<p className="ana-migos-message">Nenhum documento 261/262 deste material nesta OP na MB51 consultada. Confira o período da extração.</p>
   :<>
    <dl className="ana-migos-totals">
     <div><dt>Consumo 261</dt><dd>{evidence?.issue?'—':fmt(evidence?.issued)}</dd></div>
     <div><dt>Estorno 262</dt><dd>{evidence?.issue?'—':fmt(evidence?.reversed)}</dd></div>
     <div><dt>Líquido MB51</dt><dd>{evidence?.issue?'—':fmt(evidence?.net)}</dd></div>
    </dl>
    {portal?.kobDifference!=null&&portal.kobDifference!==0&&<p className="ana-migos-message">KOB1 − MB51: <b>{signed(portal.kobDifference)} <span translate="no">{portal.unit}</span></b>. Confira o período das extrações e os documentos no SAP.</p>}
    {!portal?.mb51UnitConfirmed&&<p className="ana-migos-message">Unidade MB51 não confirmada. Confira as quantidades e unidades no SAP.</p>}
    {evidence?.issue&&<p className="ana-migos-message">{evidence.issue}</p>}
    {incomplete&&<p className="ana-migos-message">Alguns lançamentos não informam documento, ano ou item. Inclua essas colunas no export MB51.</p>}
    <ol className="ana-material-migos-list">
     {documents.slice(0,limit).map((doc,index)=><li key={index}>
      <div className="ana-migos-doc-heading"><span>{doc.type==='261'?'Consumo 261':'Estorno 262'}</span><strong>{fmt(doc.quantity)} <small translate="no">{doc.unit||'UM não informada'}</small></strong></div>
      <div className="ana-migos-doc-number"><span>Documento <b translate="no">{doc.document||'não informado'}</b>{doc.year&&<span translate="no"> / {doc.year}</span>}</span>
       {doc.document&&<button type="button" onClick={()=>copy(doc.document)} aria-label={`Copiar MIGO ${doc.document}`} title="Copiar número do documento"><Copy size={14} aria-hidden="true"/></button>}
      </div>
      <p>Item <span translate="no">{doc.item||'—'}</span> · <span translate="no">{date(doc.date)}</span> · Depósito <span translate="no">{doc.depot||'—'}</span></p>
     </li>)}
    </ol>
    {documents.length>limit&&<button type="button" className="ana-migos-more" onClick={()=>setLimit(value=>value+10)}>Ver mais lançamentos</button>}
    {evidence?.net===0&&!evidence.issue&&<p className="ana-migos-message">Os consumos e estornos desta extração se anulam.</p>}
    {!!evidence?.duplicates&&<p className="ana-migos-footnote">{fmt(evidence.duplicates)} cópias idênticas ignoradas na soma.</p>}
   </>}
  {readAt&&<p className="ana-migos-footnote">MB51 consultada: <span translate="no">{new Date(readAt).toLocaleString('pt-BR')}</span></p>}
  <p className="ana-migos-footnote">Confira no SAP pelo número do documento e pelo ano.</p>
  {notice&&<p className="ana-migos-message" role="status">{notice}</p>}
 </section>;
}
