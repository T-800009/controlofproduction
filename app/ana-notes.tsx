import {useEffect,useRef,useState} from 'react';
import {MessageSquare,Send,RefreshCw} from 'lucide-react';
import {noteQuota} from '@/lib/api';

type Note={seq:number;id:string;op:string;material:string;text:string;author_role:string;created_at:string};
type NoteResponse={notes:Note[];note:Note;revision:number;canWrite:boolean;nextBefore:number|null;unchanged?:boolean;replicated?:number;error?:string};
/** OP que pode receber a mesma observação: label = diferença e situação do material nela; same = mesma situação desta OP. */
export type ReplicaTarget={op:string;label:string;same:boolean};
/** replicas: OPs marcadas para receber a mesma observação; replicaIds: um id por OP, para tentar de novo sem duplicar. */
type Draft={text:string;id:string;saving:boolean;error:string;replicas:string[];replicaIds:Record<string,string>};
const emptyDraft:Draft={text:'',id:'',saving:false,error:'',replicas:[],replicaIds:{}};
type Context={op:string;material:string};
type Props=Context&{orders:string[];targets?:ReplicaTarget[];onOrder:(op:string)=>void;onClearMaterial:()=>void};
const opKey=(op:string)=>/^\d+$/.test(op)?op.padStart(30,'0'):'~'+op;
const byOp=(a:string,b:string)=>opKey(a)<opKey(b)?-1:opKey(a)>opKey(b)?1:0;
async function request(url:string,init?:RequestInit){
 const response=await fetch(url,{signal:AbortSignal.timeout(12000),...init});
 let data:NoteResponse;try{data=await response.json() as NoteResponse;}catch{throw Error('Não foi possível ler as observações. Confira se a nova versão foi publicada por completo.');}
 if(!response.ok){noteQuota((data as {code?:string}).code);throw Error(data.error||'Não foi possível salvar. Tente novamente.');}
 return data;
}

function NoteThread({op,material,draft,updateDraft,targets}:{op:string;material:string;draft:Draft;updateDraft:(update:(draft:Draft)=>Draft)=>void;targets:ReplicaTarget[]}){
 const [notes,setNotes]=useState<Note[]>([]),[canWrite,setCanWrite]=useState(false),[error,setError]=useState(''),[loading,setLoading]=useState(true),[notice,setNotice]=useState(''),[before,setBefore]=useState<number|null>(null);
 const revision=useRef(-1),mounted=useRef(true),reading=useRef(false),cursorLoading=useRef(false);
 const url='/api/ana-notes?'+new URLSearchParams({op,material});
 async function read(force=false){
  if(reading.current||!mounted.current)return;
  reading.current=true;
  try{
   const data=await request(url+(!force&&revision.current>=0?'&revision='+revision.current:''));
   if(!mounted.current)return;
   setCanWrite(data.canWrite===true);setError('');
   if(!data.unchanged&&data.revision>=revision.current){
    revision.current=data.revision;
    setNotes(current=>[...new Map([...current,...data.notes].map((note:Note)=>[note.id,note])).values()].sort((a,b)=>b.seq-a.seq));
    setBefore(current=>current===null?data.nextBefore:Math.min(current,data.nextBefore??current));
   }
  }catch(e){if(mounted.current)setError((e as Error).message);}
  finally{reading.current=false;if(mounted.current)setLoading(false);}
 }
 useEffect(()=>{
  mounted.current=true;void read(true);
  const check=()=>{if(document.visibilityState!=='hidden')void read();};
  const timer=setInterval(check,15000);document.addEventListener('visibilitychange',check);
  return()=>{mounted.current=false;clearInterval(timer);document.removeEventListener('visibilitychange',check);};
 },[url]);
 async function save(){
  if(!draft.text.trim()||draft.saving||!canWrite)return;
  const id=draft.id||crypto.randomUUID(),text=draft.text;
  // Cada OP da réplica guarda o seu id: se a gravação cair, tentar de novo não duplica.
  const valid=new Set(targets.map(target=>target.op));
  const replicas=draft.replicas.filter(value=>valid.has(value));
  const replicaIds=Object.fromEntries(replicas.map(value=>[value,draft.replicaIds[value]||crypto.randomUUID()]));
  updateDraft(current=>({...current,id,replicaIds,saving:true,error:''}));setNotice('');
  try{
   const data=await request('/api/ana-notes',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({id,op,material,text,...(replicas.length?{replicate:replicas.map(value=>({op:value,id:replicaIds[value]}))}:{})})});
   updateDraft(()=>({...emptyDraft}));
   if(mounted.current){
    revision.current=Math.max(revision.current,data.note.seq);
    setNotes(current=>[data.note,...current.filter(note=>note.id!==data.note.id)]);
    setNotice(replicas.length?`Observação salva nesta OP e replicada em ${replicas.length===1?'1 OP':`${replicas.length.toLocaleString('pt-BR')} OPs`}.`:'Observação salva e compartilhada.');setError('');
   }
  }catch(e){updateDraft(current=>({...current,saving:false,error:(e as Error).message}));}
 }
 async function older(){
  if(!before||cursorLoading.current)return;cursorLoading.current=true;
  try{const data=await request(url+'&before='+before);if(mounted.current){setNotes(current=>[...new Map([...current,...data.notes].map((note:Note)=>[note.id,note])).values()].sort((a,b)=>b.seq-a.seq));setBefore(data.nextBefore);}}
  catch(e){if(mounted.current)setError((e as Error).message);}finally{cursorLoading.current=false;}
 }
 return <>
  {canWrite?<form onSubmit={event=>{event.preventDefault();void save();}}>
   <label htmlFor="ana-note-text">O que precisa ficar registrado?</label>
   <textarea id="ana-note-text" maxLength={4000} rows={5} placeholder="Ex.: Apontamento conferido. Aguardando correção do saldo…" value={draft.text} disabled={draft.saving} onChange={event=>{const text=event.target.value;updateDraft(current=>({...current,text,id:'',replicaIds:{},error:''}));setNotice('');}}/>
   <div className="ana-note-counter"><span>{draft.text.length} / 4.000</span><span>Incluído no CHECK BOMS após salvar</span></div>
   {targets.length>0&&<Replicate op={op} material={material} targets={targets} selected={draft.replicas} disabled={draft.saving} onChange={replicas=>updateDraft(current=>({...current,replicas,error:''}))}/>}
   <button className="primary" disabled={!draft.text.trim()||draft.saving} type="submit"><Send size={14}/>{draft.saving?'Salvando…':'Salvar observação'}</button>
  </form>:!loading&&<p className="ana-note-readonly">Seu acesso é de consulta. Analistas e o administrador podem registrar esclarecimentos.</p>}
  {(error||draft.error)&&<p role="alert" className="ana-note-error">{draft.error||error} <button onClick={()=>void read(true)} type="button">Tentar ler novamente</button></p>}
  {notice&&<p role="status" className="ana-note-saved">{notice}</p>}
  <div className="ana-note-history-title"><h4>Histórico compartilhado</h4><button type="button" aria-label="Atualizar observações" onClick={()=>void read(true)}><RefreshCw size={14}/></button></div>
  <p className="ana-note-poll">Atualização das notas a cada 15 s, enquanto esta aba está visível.</p>
  <div className="ana-note-list" aria-live="polite">
   {loading?<p>Lendo observações…</p>:!notes.length&&!error?<p>Nenhuma observação registrada para {material?'este material nesta OP':'esta OP'}.</p>:null}
   {notes.map(note=><article key={note.id}><div><b>{note.author_role==='analyst'?'Analista':'Administrador'}</b><time dateTime={note.created_at}>{new Date(note.created_at).toLocaleString('pt-BR',{dateStyle:'short',timeStyle:'short'})}</time></div><span>{note.material?'Material '+note.material:'Observação geral da OP'}</span><p translate="no">{note.text}</p></article>)}
  </div>
  {before&&<button type="button" className="ana-older-notes" onClick={()=>void older()}>Ver observações anteriores</button>}
 </>;
}

/** Replicar a observação em outras OPs: "Até a OP" marca o intervalo; dá para tirar ou pôr cada OP. */
function Replicate({op,material,targets,selected,disabled,onChange}:{op:string;material:string;targets:ReplicaTarget[];selected:string[];disabled:boolean;onChange:(ops:string[])=>void}){
 const ordered=[...targets].sort((a,b)=>byOp(a.op,b.op));
 const chosen=new Set(selected.filter(value=>ordered.some(target=>target.op===value)));
 const same=ordered.filter(target=>target.same);
 const set=(ops:string[])=>onChange(ordered.map(target=>target.op).filter(value=>ops.includes(value)));
 function until(last:string){
  if(!last)return;
  // De depois desta OP até a escolhida (ou da escolhida até antes desta, se ela vier antes).
  const after=byOp(last,op)>0;
  set(ordered.map(target=>target.op).filter(value=>after?byOp(value,op)>0&&byOp(value,last)<=0:byOp(value,last)>=0&&byOp(value,op)<0));
 }
 return <details className="ana-replicate" open={chosen.size>0||undefined}>
  <summary>Replicar em outras OPs <b>{chosen.size?`${chosen.size} selecionada(s)`:material?`${ordered.length} com este material`:`${ordered.length} na conferência`}</b></summary>
  <div className="ana-replicate-tools">
   <label>Até a OP<select aria-label="Replicar até a OP" value="" disabled={disabled} onChange={event=>until(event.target.value)}><option value="">Escolha…</option>{ordered.map(target=><option key={target.op} value={target.op}>OP {target.op}</option>)}</select></label>
   {same.length>0&&<button type="button" disabled={disabled} onClick={()=>set(same.map(target=>target.op))}>Mesma situação ({same.length})</button>}
   <button type="button" disabled={disabled} onClick={()=>set(ordered.map(target=>target.op))}>Todas</button>
   <button type="button" disabled={disabled||!chosen.size} onClick={()=>set([])}>Nenhuma</button>
  </div>
  <ul className="ana-replicate-list">{ordered.map(target=><li key={target.op}><label><input type="checkbox" checked={chosen.has(target.op)} disabled={disabled} onChange={event=>set(event.target.checked?[...chosen,target.op]:[...chosen].filter(value=>value!==target.op))}/><b translate="no">OP {target.op}</b>{target.label&&<small>{target.label}</small>}</label></li>)}</ul>
  <p className="ana-replicate-note">{chosen.size?`A observação vai para esta OP e para mais ${chosen.size===1?'1 OP':`${chosen.size} OPs`}.`:'Marque as OPs que têm o mesmo problema; a observação vai igual para cada uma.'}</p>
 </details>;
}

export default function AnaNotes({op,material,orders,targets=[],onOrder,onClearMaterial}:Props){
 const [drafts,setDrafts]=useState<Record<string,Draft>>({});
 const key=JSON.stringify([op,material]);
 return <aside className="ana-notes panel" aria-label="Esclarecimentos da conferência"><div className="ana-notes-heading"><MessageSquare size={18}/><div><p className="eyebrow">ACOMPANHAMENTO</p><h3>Esclarecimentos da conferência</h3></div></div>
  <label className="ana-note-order">Ordem de produção<select aria-label="OP das observações" value={op} onChange={event=>onOrder(event.target.value)}><option value="all">Selecione uma OP</option>{orders.map(value=><option key={value} value={value}>OP {value}</option>)}</select></label>
  {op==='all'?<div className="ana-note-placeholder"><MessageSquare size={26}/><p>Clique em uma ordem no gráfico ou selecione acima para escrever ao lado da conferência.</p></div>:<>
   <div className="ana-note-context"><b>{material?'Material '+material:'Anotação geral da OP'}</b>{material&&<button onClick={onClearMaterial}>Ver toda a OP</button>}</div>
   <NoteThread key={key} op={op} material={material} targets={targets} draft={drafts[key]||emptyDraft} updateDraft={update=>setDrafts(current=>({...current,[key]:update(current[key]||emptyDraft)}))}/>
  </>}
 </aside>;
}

