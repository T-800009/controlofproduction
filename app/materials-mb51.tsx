import {paymentLabel} from '@/lib/local-mb51';
import {useState} from 'react';
import TableViewport from '@/components/table-viewport';
import type {Dataset,Row} from '@/lib/materials';
import {movementDate,movementKey,type MovementEvidence} from '@/lib/mb51-evidence';

const fmt=(value:number|null|undefined)=>value===null||value===undefined?'—':value.toLocaleString('pt-BR',{maximumFractionDigits:3});

function PostingUsers({evidence}:{evidence:MovementEvidence|undefined}){
 const documents=evidence?.documents||[];
 if(!documents.length)return <span className="mb51-no-migo">Sem lançamento</span>;
 const users=[...new Set(documents.map(doc=>doc.user?.trim()).filter(Boolean))];
 return <div className="mb51-users">{users.map(user=><b key={user} translate="no">{user}</b>)}{documents.some(doc=>!doc.user?.trim())&&<small>Usuário não informado na MB51</small>}</div>;
}

function MigoDocuments({evidence}:{evidence:MovementEvidence|undefined}){
 const [open,setOpen]=useState(false);
 if(!evidence?.documents.length)return <span className="mb51-no-migo">Sem lançamento 261/262</span>;
 const first=evidence.documents.find(doc=>doc.document);
 return <details className="mb51-migos" onToggle={event=>setOpen(event.currentTarget.open)}>
  <summary><b>{first?<>MIGO <span translate="no">{first.document}</span></>:'Documento não informado'}</b><small>{evidence.documents.length} lançamento(s) · ver documentos</small></summary>
  {open&&<div className="mb51-migo-list"><table aria-label="Documentos MIGO da MB51"><thead><tr><th>Documento / ano / item</th><th>Movimento</th><th className="num">Quantidade</th><th>Depósito</th><th>Data</th><th>Usuário SAP</th></tr></thead><tbody>
   {evidence.documents.map((doc,index)=><tr key={index}><td><b translate="no">{doc.document||'—'}</b><small translate="no">{doc.year||'—'} / {doc.item||'—'}</small></td><td>{doc.type==='261'?'Saída 261':'Estorno 262'}</td><td className="num">{fmt(doc.quantity)} <span translate="no">{doc.unit||''}</span></td><td translate="no">{doc.depot||'—'}</td><td translate="no">{movementDate(doc.date)||'—'}</td><td translate="no">{doc.user||'Não informado'}</td></tr>)}
  </tbody></table></div>}
  {evidence.duplicates>0&&<p>{evidence.duplicates} cópia(s) ignorada(s).</p>}
 </details>;
}

export default function MaterialsMb51({rows,data,page,onPageChange}:{rows:Row[];data:Dataset;page:number;onPageChange:(page:number)=>void}){
 const pages=Math.max(1,Math.ceil(rows.length/25)),current=Math.min(page,pages-1);
 const hasZppActual=!!data.sapPlanning?.actualInputPairs;
 return <section className="mb51-materials" aria-label="Todos os materiais, OPs e MIGOs">
  <p className="mb51-materials-note">Todos os materiais da BOM, independentemente da situação, e os materiais fora da BOM encontrados nas suas OPs. Os documentos MIGO vêm da MB51: consumo 261 menos estorno 262. O usuário SAP é o responsável pelo lançamento registrado na MB51. {hasZppActual&&'Confira a fonte do consumo usado em cada linha. A KOB1 complementa OPs zeradas na ZPP009 quando o material não aparece na MB51.'}</p>
  <TableViewport className="mb51-materials-scroll" label="Materiais, OPs e MIGOs da MB51"><table><thead><tr><th>OP</th><th>Material / descrição</th><th>Classe</th><th>UMB</th><th className="num">{data.sapPlanning?'Previsto SAP · ZPP009':'Previsto BOM'}</th><th className="num">Saídas 261</th><th className="num">Estornos 262</th><th className="num">Líquido MB51</th>{hasZppActual&&<th className="num">Consumo usado · fonte</th>}<th className="num">Diferença BOM × SAP</th><th>{data.source?.startsWith('MB51 local · ')?'Pagamento MB51':'Situação'}</th><th>Usuário SAP</th><th>MIGOs da MB51</th></tr></thead><tbody>
   {rows.slice(current*25,current*25+25).map(row=>{
    const evidence=data.mb51Evidence?.[movementKey(row.material,row.op)];
    const state=row.mb51Only?'outside':row.completion==='complete'?'complete':row.completion==='review'?'review':'pending';
    const label=data.source?.startsWith('MB51 local · ')?paymentLabel(row):row.mb51Only?'Fora da BOM':row.completion==='complete'?'Atendido no SAP':row.completion==='review'?'Conferir dados':'Diferença de consumo';
    return <tr key={JSON.stringify([row.op,row.id,row.material,row.unit])} className={`mb51-material-row mb51-state-${state}`} data-material={row.material} data-op={row.op}>
     <td className="code" translate="no">{row.op}</td><td className="mb51-material-name"><b className="code" translate="no">{row.material}</b><span translate="no">{row.description||'—'}</span>{row.requiredSource==='ZPP009'?<small>Componente ZPP009 desta OP</small>:Array.isArray(row.applicableOps)&&<small>Incluído manualmente nesta OP</small>}</td><td translate="no">{row.classification||'—'}</td><td translate="no">{row.unit||'—'}</td>
     <td className="num">{fmt(row.required)}</td><td className="num">{evidence?fmt(evidence.issued):'—'}</td><td className="num">{evidence?fmt(evidence.reversed):'—'}</td><td className="num mb51-net">{evidence?.issue?'—':fmt(evidence?.net??row.consumed)}</td>{hasZppActual&&<td className="num">{fmt(row.consumedWithScrap)}<small>{row.completionSource==='KOB1'?'KOB1 · '+row.kobDocs.join(', '):row.completionSource==='ZPP009'?'ZPP009':'MB51'}</small></td>}<td className="num">{fmt(row.pending)}{row.scrapAdjustment>0&&<small>Inclui SCRAP conciliado</small>}</td>
     <td><span className={`mb51-status mb51-status-${state}`}>{label}</span>{row.okMark&&<small>{row.okMark==='op'?'OP concluída pela equipe':'OK pelo administrador'}</small>}{row.mb51AheadOfZpp?<small>ZPP009 colada antes da MB51</small>:row.sapSourceMismatch&&<small className="mb51-issue">ZPP009 e MB51 divergem</small>}{(evidence?.issue||(state==='review'&&row.action))&&<small className="mb51-issue">{evidence?.issue||row.action}</small>}</td><td className="mb51-user-cell"><PostingUsers evidence={evidence}/></td><td className="mb51-documents"><MigoDocuments evidence={evidence}/></td>
    </tr>;
   })}
  </tbody></table></TableViewport>
  {!rows.length&&<div className="empty">Nenhum material ou MIGO encontrado nos filtros atuais.</div>}
  <div className="table-footer"><span>{rows.length.toLocaleString('pt-BR')} combinações material/OP</span><div><button disabled={current===0} onClick={()=>onPageChange(current-1)}>Anterior</button><span>{current+1} / {pages}</span><button disabled={current+1>=pages} onClick={()=>onPageChange(current+1)}>Próxima</button></div></div>
 </section>;
}

