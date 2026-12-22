import {useEffect,useState} from 'react';
import {requestJson} from '@/lib/api';
import type {Co11nResult,UpdaterStatus} from '@/lib/stock-updater';

const ENDPOINT='/api/stock-updater';
type Suggestion={op:string;vin:string;exit:string;bom:string};
const when=(value:string)=>new Date(value).toLocaleString('pt-BR');
const LABEL:Record<Co11nResult['status'],string>={ready:'Conferida, pronta para registrar',posted:'Apontada',review:'Precisa de você, nada foi gravado',error:'Erro, nada foi gravado',uncertain:'Sem confirmação do SAP'};

/** Apontamento do ônibus: digita a OP na CO11N, confere e só então registra. */
export default function Co11nPanel({status,busy,change,connected}:{status:UpdaterStatus|null;busy:boolean;change:(data:Record<string,unknown>)=>Promise<void>;connected:boolean}){
  const [op,setOp]=useState(''),[log,setLog]=useState<Co11nResult[]>([]),[orders,setOrders]=useState<Suggestion[]>([]),[error,setError]=useState('');
  const lastJob=status?.reports?.CO11N?.updatedAt||'',lineAt=status?.line?.at||'';
  useEffect(()=>{let alive=true;
    requestJson(ENDPOINT+'?report=CO11N').then((body:{log?:Co11nResult[];orders?:Suggestion[]})=>{if(alive){setLog(body.log||[]);setOrders(body.orders||[]);setError('');}},(e:Error)=>{if(alive)setError(e.message);});
    return ()=>{alive=false;};
  },[lastJob,lineAt]);
  const running=!!status?.job&&['queued','running','saving'].includes(status.job.status),ready=!!status?.co11nReady,hold=status?.migoHold;
  const valid=/^\d{8,16}$/.test(op),result=log.find(entry=>entry.op===op),posted=log.some(entry=>entry.op===op&&entry.status==='posted');
  const checked=result?.status==='ready'&&Date.now()-Date.parse(result.createdAt)<24*3600_000;
  const blocked=busy||running||!connected||!ready||!valid||posted;
  function post(){
    if(!window.confirm(`Registrar na CO11N o apontamento da OP ${op}?\n\nIsso grava no SAP de verdade. Para desfazer, só estornando a confirmação.`))return;
    void change({action:'start',depot:'CO11N',op,post:true});
  }
  return <section className="sap-updater-panel sap-updater-setup co11n" aria-label="Apontamento na CO11N">
    <h2>Apontamento na CO11N</h2>
    <p>Coloque a OP do ônibus e clique em <b>Conferir</b>: o robô abre a <b>CO11N</b>, digita a OP, dá Enter e mostra o que o SAP propôs, sem gravar. Estando certo, <b>Registrar</b> grava o apontamento.</p>
    <div className="sap-updater-buttons">
      <label>OP <input inputMode="numeric" autoComplete="off" value={op} placeholder="Número da OP" onChange={e=>setOp(e.target.value.replace(/\D/g,'').slice(0,16))}/></label>
      <button type="button" className="primary" disabled={blocked} onClick={()=>void change({action:'start',depot:'CO11N',op})}>Conferir</button>
      <button type="button" className="migo-post" disabled={blocked||!checked||!!hold} onClick={post}>Registrar</button>
    </div>
    {orders.length>0&&<div className="co11n-suggestions"><p>Já saíram da linha e o robô ainda não apontou:</p>
      <div>{orders.slice(0,8).map(order=><button key={order.op} type="button" aria-pressed={order.op===op} onClick={()=>setOp(order.op)}><b>{order.op}</b><small>{order.bom.split(' ')[0]} · chassi {order.vin.slice(-6)}</small></button>)}</div></div>}
    <p role="status">{!connected?'Aguardando conexão do Windows.':!ready?'Baixe o conector Windows atual para usar a CO11N.':hold?'Há um registro sem confirmação. Confira no SAP e libere em Consumo na MIGO.':posted?'Esta OP já foi apontada pelo robô.':valid&&!checked?'Confira a OP para liberar o registro.':''}</p>
    {error&&<p className="notice danger" role="alert">{error}</p>}
    {result&&<div className={'migo-sim-op co11n-result is-'+result.status}>
      <p><b>OP {result.op}</b> · {LABEL[result.status]} · {when(result.createdAt)}</p>
      {result.message&&<p className="migo-sim-message">{result.message}</p>}
      {result.fields.length>0&&<details open={result.status!=='posted'}><summary>O que o SAP mostrou na tela</summary><dl>{result.fields.map((field,i)=><div key={i}><dt>{field.label||field.name}</dt><dd>{field.value}</dd></div>)}</dl></details>}
    </div>}
    {log.length>0&&<details className="co11n-log"><summary>Últimas OPs</summary>{log.map(entry=><p key={entry.id}><b>{entry.op}</b> · {entry.bom} · {LABEL[entry.status]} · {when(entry.createdAt)}</p>)}</details>}
  </section>;
}
