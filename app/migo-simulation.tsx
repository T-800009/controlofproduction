import {useEffect,useState} from 'react';
import {requestJson} from '@/lib/api';
import LineFollow from './line-follow';
import type {MigoOrder,MigoResult,UpdaterStatus} from '@/lib/stock-updater';

const ENDPOINT='/api/stock-updater';
type Round={id:string;createdAt:string;post?:boolean;results:MigoResult[]}|null;
const when=(value:string)=>new Date(value).toLocaleString('pt-BR');
const RESULT_LABEL:Record<MigoResult['status'],string>={posted:'registrada',checked:'conferida, nada registrado',empty:'sem itens em aberto na MIGO',error:'erro, nada registrado',uncertain:'SEM CONFIRMAÇÃO do SAP'};
function lineLabel(state:string,posted:boolean){
  if(state==='ok')return posted?'Consumido':'Com saldo';
  if(state==='partial')return posted?'Consumido em parte':'Saldo só para uma parte';
  if(state==='deficit')return 'Sem saldo';
  return state==='error'?'Erro nesta linha':'Sem confirmação';
}

/** Consumo automático na MIGO: simular ou registrar as OPs "Aguardando Warehouse". */
export default function MigoSimulation({status,busy,change,connected}:{status:UpdaterStatus|null;busy:boolean;change:(data:Record<string,unknown>)=>Promise<void>;connected:boolean}){
  const [round,setRound]=useState<Round>(null),[orders,setOrders]=useState<MigoOrder[]>([]),[held,setHeld]=useState<MigoOrder[]>([]),[picked,setPicked]=useState(''),[error,setError]=useState(''),[reload,setReload]=useState(0);
  const lastJob=status?.reports?.MIGO?.updatedAt||'';
  useEffect(()=>{let alive=true;
    requestJson(ENDPOINT+'?report=MIGO').then((body:{simulation:Round;orders?:MigoOrder[];held?:MigoOrder[]})=>{if(alive){setRound(body.simulation);setOrders(body.orders||[]);setHeld(body.held||[]);setError('');}},(e:Error)=>{if(alive)setError(e.message);});
    return ()=>{alive=false;};
  },[lastJob,reload]);
  const auto=status?.migo?.enabled?(status.migo.post?'post':'sim'):'off',ready=!!status?.migoReady,proven=!!status?.migoProvenAt,hold=status?.migoHold;
  const running=!!status?.job&&['queued','running','saving'].includes(status.job.status);
  const blocked=busy||!connected||!ready,choices=[...orders,...held],op=choices.some(order=>order.op===picked)?picked:choices[0]?.op||'';
  const chosen=choices.find(order=>order.op===op);
  function postOne(){
    if(!chosen||!window.confirm(`Registrar no SAP o consumo (261) da OP ${chosen.op}, depósito ${chosen.depot}?\n\nIsso baixa o estoque de verdade. Para desfazer, só com estorno (262).`))return;
    void change({action:'start',depot:'MIGO',post:true,op:chosen.op});
  }
  function postAll(){
    if(!window.confirm(`Registrar no SAP o consumo (261) de ${orders.length} OPs?\n\nIsso baixa o estoque de verdade.`))return;
    void change({action:'start',depot:'MIGO',post:true});
  }
  function autoPost(){
    if(auto!=='post'&&!window.confirm(`Registrar sozinho no SAP a cada 1 hora todas as OPs da fila${status?.line?.enabled?' (amarelas e as que estão na linha)':' (amarelas)'}?\n\nIsso baixa o estoque sem ninguém confirmar cada OP.`))return;
    void change({action:'migo-schedule',enabled:auto!=='post',post:true});
  }
  const count=(state:string)=>round?.results.reduce((sum,result)=>sum+result.lines.filter(line=>line.state===state).length,0)||0;
  const posted=round?.results.filter(result=>result.status==='posted').length||0;
  return <section className="sap-updater-panel sap-updater-setup migo-sim" aria-label="Consumo na MIGO">
    <h2>Consumo na MIGO</h2>
    <p>O robô abre a <b>MIGO</b> uma vez (saída 261 para ordem) e passa por cada OP em <b>Aguardando Warehouse</b> no BOM × OP: <b>BC12 pelo 7000</b> e <b>BC10 pelo 7001</b>. Preenche o <b>Recebedor</b> com o número da OP, consome o que está verde e desmarca o vermelho. No fim, a OP fica amarela no BOM × OP se faltou algo, ou verde se não faltou nada, e o robô atualiza a MB51 e os depósitos.</p>
    {hold&&<div className="notice danger" role="alert"><p><b>Registro sem confirmação em {when(hold.at)}.</b> {hold.message} Confira essa OP no SAP. Até você liberar, o robô não registra mais nada.</p>
      <button type="button" disabled={busy||running} onClick={()=>void change({action:'migo-release'})}>Já conferi no SAP, liberar</button></div>}
    <LineFollow status={status} busy={busy} change={change} onChanged={()=>setReload(value=>value+1)}/>
    <div className="sap-updater-buttons">
      <button type="button" disabled={blocked||running||!orders.length} onClick={()=>void change({action:'start',depot:'MIGO'})}>Simular todas ({orders.length})</button>
      <button type="button" className="migo-post" disabled={blocked||running||!orders.length||!!hold} onClick={postAll}>Registrar todas ({orders.length})</button>
      <button type="button" className="migo-post" disabled={busy||auto!=='post'&&(blocked||!proven||!!hold)} onClick={autoPost}>{auto==='post'?'Pausar registro automático':'Registrar a cada 1 hora'}</button>
      {auto==='sim'&&<button type="button" disabled={busy} onClick={()=>void change({action:'migo-schedule',enabled:false})}>Pausar simulação de 1 hora</button>}
    </div>
    <div className="sap-updater-buttons">
      <label>OP <select value={op} onChange={e=>setPicked(e.target.value)} disabled={!choices.length}>
        {choices.length?choices.map(order=><option key={order.op} value={order.op}>{order.op} · {order.bom} · {order.depot}{order.line?order.forecast?' · linha, prevista':' · linha':''}</option>):<option value="">Nenhuma OP aguardando</option>}
      </select></label>
      <button type="button" disabled={blocked||running||!op} onClick={()=>void change({action:'start',depot:'MIGO',op})}>Simular esta OP</button>
      <button type="button" className="migo-post" disabled={blocked||running||!op||!!hold} onClick={postOne}>Registrar esta OP</button>
    </div>
    {held.length>0&&<p>{held.length===1?'1 OP ficou':`${held.length} OPs ficaram`} em Aguardando Warehouse só pela marcação do robô e {held.length===1?'não é lançada':'não são lançadas'} no SAP sozinha{held.length===1?'':'s'}. Para entrar no automático, marque a OP à mão no BOM × OP ou ligue “seguir a linha”. Aqui em cima você registra uma por vez.</p>}
    <p>“Registrar todas” faz uma OP atrás da outra. Se o SAP não confirmar uma, o robô para nela.{!proven&&' “A cada 1 hora” é liberado depois do primeiro documento confirmado.'}</p>
    <p role="status">{!connected?'Aguardando conexão do Windows.':!ready?'Baixe o conector Windows atual para usar a MIGO.':auto==='off'?'Automático desligado.':`${auto==='post'?'Registrando':'Simulando'} a cada 1 hora · próxima a partir de ${when(status!.migo!.nextAt)}.`}
      {status?.migo?.lastQueuedAt&&` Última rodada automática em ${when(status.migo.lastQueuedAt)}.`}</p>
    {error&&<p className="notice danger" role="alert">{error}</p>}
    {round&&<>
      <p className="migo-sim-summary">{round.post?'Último registro':'Última simulação'} em <b>{when(round.createdAt)}</b>: {round.results.length} OPs{round.post?` · ${posted} registradas`:' · nada registrado'} · <span className="ok">{count('ok')} com saldo</span> · <span className="deficit">{count('partial')} em parte · {count('deficit')} sem saldo</span></p>
      {round.results.map(result=><details key={result.op} className={'migo-sim-op is-'+result.status}>
        <summary><b>OP {result.op}</b> · {result.bom} · depósito {result.depot} · {RESULT_LABEL[result.status]}{result.document?` · documento ${result.document}`:''}</summary>
        {result.message&&<p className="migo-sim-message">{result.message}</p>}
        {result.lines.length>0&&<table><thead><tr><th>#</th><th>Material</th><th className="num">Pedido</th><th className="num">{result.status==='posted'?'Consumido':'Daria para consumir'}</th><th>Situação</th></tr></thead>
          <tbody>{result.lines.map(line=><tr key={line.line} className={'is-'+line.state}><td>{line.line}</td><td><b>{line.material||'—'}</b> <small>{line.description}</small></td><td className="num">{line.proposed??'—'} {line.unit}</td><td className="num">{['ok','partial','deficit'].includes(line.state)?line.consumed??'—':'—'}</td><td title={line.message||undefined}>{lineLabel(line.state,result.status==='posted')}</td></tr>)}</tbody></table>}
      </details>)}
    </>}
    {!round&&!error&&<p>Nenhuma rodada ainda.</p>}
  </section>;
}
