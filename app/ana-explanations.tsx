import {useEffect,useMemo,useRef,useState} from 'react';
import type {AnaRecord} from '@/lib/ana-check';
import {anaNoteKey,cleanExplanation,prepareExplanations,type AnaNote} from '@/lib/ana-notes';
import {readEmailNotes,reviseEmailNotes} from '@/lib/ana-notes-client';

export function useEmailExplanations(rows:AnaRecord[]){
 const scope=useMemo(()=>JSON.stringify([...new Set(rows.map(row=>anaNoteKey(row.op,row.material)))].sort()),[rows]);
 const [notes,setNotes]=useState<AnaNote[]>([]),[revisions,setRevisions]=useState<Record<string,string>>({});
 const [loading,setLoading]=useState(true),[progress,setProgress]=useState(''),[error,setError]=useState(''),[warning,setWarning]=useState(''),[retry,setRetry]=useState(0);
 const cache=useRef(new Map<string,string>());
 useEffect(()=>{
  const controller=new AbortController();let alive=true;
  const timer=setTimeout(()=>controller.abort(),120_000);
  setLoading(true);setNotes([]);setRevisions({});setError('');setWarning('');setProgress('Carregando esclarecimentos salvos…');
  void (async()=>{
   try{
    const pairs=new Set<string>(JSON.parse(scope)),ops=[...new Set([...pairs].map(key=>(JSON.parse(key) as string[])[0]))];
    const allNotes=await readEmailNotes(ops,controller.signal);
    if(!alive)return;
    const relevant=allNotes.filter(note=>!note.material||pairs.has(anaNoteKey(note.op,note.material)));
    setNotes(relevant);
    const unique=[...new Map(relevant.map(note=>[note.text,note])).values()];
    const pending=unique.filter(note=>!cache.current.has(note.text));
    const byId:Record<string,string>={};
    for(const note of relevant)if(cache.current.has(note.text))byId[note.id]=cache.current.get(note.text)!;
    setRevisions({...byId});
    let done=0;
    while(done<pending.length){
     const batch:AnaNote[]=[];let size=0;
     for(const note of pending.slice(done)){if(batch.length===8||size+note.text.length>16000)break;batch.push(note);size+=note.text.length;}
     setProgress(`Revisando a redação: ${done} de ${pending.length} textos…`);
     try{
      const result=await reviseEmailNotes(batch.map(note=>note.id),controller.signal);
      if(!alive)return;
      for(const note of batch){
       const revised=result.revisions[note.id];
       if(!result.unchanged?.includes(note.id))cache.current.set(note.text,revised);
       for(const copy of relevant.filter(copy=>copy.text===note.text))byId[copy.id]=revised;
      }
      if(result.unchanged?.length)setWarning('Alguns textos foram mantidos porque a revisão alteraria códigos ou quantidades. Confira a redação abaixo.');
      setRevisions({...byId});
     }catch(e){if(!alive)return;setWarning((e as Error).message+' Os esclarecimentos carregados podem ser revisados abaixo.');break;}
     done+=batch.length;
    }
   }catch(e){if(alive)setError(controller.signal.aborted?'A leitura dos esclarecimentos demorou demais. Tente novamente.':(e as Error).message);}
   finally{clearTimeout(timer);if(alive){setLoading(false);setProgress('');}}
  })();
  return()=>{alive=false;clearTimeout(timer);controller.abort();};
 },[scope,retry]);
 const explanations=useMemo(()=>prepareExplanations(notes,revisions),[notes,revisions]);
 const groups=useMemo(()=>{const grouped=new Map<string,AnaNote[]>();for(const note of notes){const key=JSON.stringify([note.text,anaNoteKey('',note.material)]),group=grouped.get(key)||[];group.push(note);grouped.set(key,group);}return [...grouped.values()];},[notes]);
 return {explanations,groups,loading,progress,error,warning,reload:()=>setRetry(value=>value+1),edit:(ids:string[],text:string)=>setRevisions(current=>({...current,...Object.fromEntries(ids.map(id=>[id,text]))}))};
}

export default function EmailExplanations({state}:{state:ReturnType<typeof useEmailExplanations>}){
 return <section className="ana-email-explanations" aria-label="Esclarecimentos do CHECK BOMS">
  <div className="ana-email-explanations-head"><div><b>Esclarecimentos e justificativas</b><p>As observações salvas são vinculadas à OP e ao material e incluídas ao lado de cada divergência.</p></div><button type="button" disabled={state.loading} onClick={state.reload}>Atualizar esclarecimentos</button></div>
  {state.loading?<p role="status">{state.progress}</p>:state.error?<p className="scrap-message error" role="alert">{state.error} <button type="button" onClick={state.reload}>Tentar novamente</button></p>:<>
   <p className="ana-email-explanations-status">{state.explanations.length} observação(ões) carregada(s). A revisão vale para este e-mail; o histórico mantém o texto original.</p>
   {state.warning&&<p role="status" className="ana-email-revision-warning">{state.warning}</p>}
   {state.explanations.some(note=>!note.text.trim())&&<p role="alert">Preencha o esclarecimento ou use o texto original antes de gerar o e-mail.</p>}
   {state.groups.length>0?<details className="ana-email-revision-review"><summary>Revisar os esclarecimentos antes do envio ({state.groups.length})</summary><div className="ana-email-revision-list">
    {state.groups.map(group=>{const note=group[0],current=state.explanations.find(value=>value.id===note.id)!;return <article key={note.id}>
     <b>{note.material?`Material ${note.material}`:'Observação geral da OP'}</b><small translate="no">{[...new Set(group.map(copy=>copy.op))].join(' · ')}</small>
     <p><span>Texto original</span><br/><span translate="no">{note.text}</span></p>
     <label htmlFor={'ana-revision-'+note.id}>Texto que irá no e-mail</label><textarea id={'ana-revision-'+note.id} value={current.text} maxLength={6000} rows={3} onChange={event=>state.edit(group.map(copy=>copy.id),event.target.value)}/>
     <button type="button" onClick={()=>state.edit(group.map(copy=>copy.id),cleanExplanation(note.text))}>Usar texto original</button>
    </article>;})}
   </div></details>:<p>Não há esclarecimentos salvos para os itens deste recorte. O e-mail indicará os itens sem justificativa.</p>}
  </>}
 </section>;
}
