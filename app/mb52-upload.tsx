import {useRef,useState} from 'react';
import {Upload} from 'lucide-react';
import {requestJson} from '@/lib/api';

type Saved={depot:string;rows:number;before:number|null};
type Answer={saved?:Saved[];readAt?:string;confirm?:string[]};
const count=(value:number)=>value.toLocaleString('pt-BR');

/** Botão "Enviar MB52 nova": cada depósito do arquivo substitui o saldo anterior em todas as abas. */
export function Mb52Upload({disabled}:{disabled:boolean}){
  const input=useRef<HTMLInputElement>(null),[busy,setBusy]=useState(false),[error,setError]=useState(''),[done,setDone]=useState<Answer|null>(null);
  async function send(file?:File){
    if(!file||busy)return;
    setBusy(true);setError('');setDone(null);
    try{
      if(file.size>20*1024*1024)throw Error('Use uma MB52 de até 20 MB.');
      const [{readBalances},{clearAutomaticCache}]=await Promise.all([import('@/lib/mb52-file'),import('@/lib/automatic-client')]);
      const data={action:'mb52-file',at:new Date(Math.min(file.lastModified||Date.now(),Date.now())).toISOString(),balances:await readBalances(await file.arrayBuffer())};
      let answer:Answer=await requestJson('/api/stock-updater',data,120_000);
      if(answer.confirm){
        if(!window.confirm(answer.confirm.join('\n')+'\n\nSubstituir mesmo assim?'))return;
        answer=await requestJson('/api/stock-updater',{...data,confirmed:true},120_000);
      }
      clearAutomaticCache();
      setDone(answer);
    }catch(e){setError((e as Error).message);}
    finally{setBusy(false);if(input.current)input.current.value='';}
  }
  return <>
    <p>Sem o robô, envie a MB52 exportada do SAP. Cada depósito do arquivo substitui o saldo anterior em todas as abas, e a planilha deixa de ser usada para ele.</p>
    <div className="sap-updater-buttons"><input ref={input} type="file" hidden accept=".xlsx,.xls,.xlsm,.csv,.txt" aria-label="Arquivo da MB52" onChange={event=>void send(event.target.files?.[0])}/>
      <button type="button" className="primary" disabled={busy||disabled} onClick={()=>input.current?.click()}><Upload size={16} aria-hidden="true"/>{busy?'Gravando…':'Enviar MB52 nova'}</button></div>
    {error&&<p className="notice danger" role="alert">{error}</p>}
    {done?.saved&&<div className="notice" role="status"><div><b>{`Saldo trocado pela MB52 de ${new Date(done.readAt!).toLocaleString('pt-BR')}`}</b>
      {done.saved.map(entry=><p key={entry.depot}>{`Depósito ${entry.depot}: ${count(entry.rows)} materiais.`}{entry.before!==null&&<> <span>{`Antes eram ${count(entry.before)}.`}</span></>}</p>)}</div></div>}
  </>;
}
