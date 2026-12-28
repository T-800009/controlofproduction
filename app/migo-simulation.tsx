import {useEffect,useState} from 'react';
import {requestJson} from '@/lib/api';
import LineFollow from './line-follow';
import type {MigoOrder,MigoResult,MigoScope,UpdaterStatus} from '@/lib/stock-updater';

const ENDPOINT='/api/stock-updater';
type Round={id:string;createdAt:string;post?:boolean;results:MigoResult[]}|null;
const when=(value:string)=>new Date(value).toLocaleString('pt-BR');
const RESULT_LABEL:Record<MigoResult['status'],string>={posted:'registrada',checked:'conferida, nada registrado',empty:'sem itens em aberto na MIGO',error:'erro, nada registrado',uncertain:'SEM CONFIRMAÇÃO do SAP'};
function lineLabel(state:string,posted:boolean){
  if(state==='ok')return posted?'Consumido':'Com saldo';
  if(state==='partial')return posted?'Consumido em parte':'Saldo só para uma parte';
  if(state==='deficit')return 'Sem saldo';
  if(state==='held')return 'Estornado, não consome de novo';
  return state==='error'?'Erro nesta linha':'Sem confirmação';
}

const SCOPES:{value:MigoScope;label:string;help:string}[]=[
  {value:'yellow',label:'Só amarelas',help:'As OPs que você marcou como Aguardando Warehouse.'},
  {value:'line',label:'Normal · BOM × VIN',help:'As amarelas e todas as OPs até o último chassi que entrou na linha.'},
  ...([10,20,30] as const).map(value=>({value,label:String(value),help:`As próximas ${value} OPs abertas por rodada, divididas entre BC12 e BC10: primeiro as amarelas e as da linha, depois pelo número da OP, mesmo que ainda não tenham começado.`})),
  {value:'all',label:'Todas',help:'Todas as OPs abertas de BC12 e BC10, mesmo as que ainda não começaram. As amarelas e as da linha vão primeiro.'},
];
const ops=(count:number)=>count===1?'1 OP':`${count} OPs`;
/** Consumo automático na MIGO: simular ou registrar as OPs de BC12 e BC10. */
export default function MigoSimulation({status,busy,change,connected}:{status:UpdaterStatus|null;busy:boolean;change:(data:Record<string,unknown>)=>Promise<void>;connected:boolean}){
  const [round,setRound]=useState<Round>(null),[orders,setOrders]=useState<MigoOrder[]>([]),[held,setHeld]=useState<MigoOrder[]>([]),[picked,setPicked]=useState(''),[error,setError]=useState(''),[reload,setReload]=useState(0),[totals,setTotals]=useState({open:0,idle:0});
  const lastJob=status?.reports?.MIGO?.updatedAt||'';
  useEffect(()=>{let alive=true;
    requestJson(ENDPOINT+'?report=MIGO').then((body:{simulation:Round;orders?:MigoOrder[];held?:MigoOrder[];open?:number;idle?:number})=>{if(alive){setTotals({open:body.open||0,idle:body.idle||0});setRound(body.simulation);setOrders(body.orders||[]);setHeld(body.held||[]);setError('');}},(e:Error)=>{if(alive)setError(e.message);});
    return ()=>{alive=false;};
  },[lastJob,reload,status?.migoScope]);
  const auto=status?.migo?.enabled?(status.migo.post?'post':'sim'):'off',ready=!!status?.migoReady,proven=!!status?.migoProvenAt,hold=status?.migoHold;
  const running=!!status?.job&&['queued','running','saving'].includes(status.job.status);
  const reopened=held.filter(order=>order.reopened).length,waitingLine=held.length-reopened;
  const blocked=busy||!connected||!ready,choices=[...orders,...held],op=choices.some(order=>order.op===picked)?picked:choices[0]?.op||'';
  const chosen=choices.find(order=>order.op===op);
  const scope=status?.migoScope||'yellow',current=SCOPES.find(item=>item.value===scope)!,unstarted=orders.filter(order=>order.extra).length;
  const models=[...new Set(orders.map(order=>order.depot))].sort().map(depot=>`${orders.filter(order=>order.depot===depot).length} ${depot==='7000'?'BC12':'BC10'}`).join(' e ');
  function postOne(){
    if(!chosen||!window.confirm(`Registrar no SAP o consumo (261) da OP ${chosen.op}, depósito ${chosen.depot}?\n\nIsso baixa o estoque de verdade. Para desfazer, só com estorno (262).`))return;
    void change({action:'start',depot:'MIGO',post:true,op:chosen.op});
  }
  function postAll(){
    if(!window.confirm(`Registrar no SAP o consumo (261) de ${ops(orders.length)}?${unstarted?`\n\n${ops(unstarted)} ${unstarted===1?'está':'estão'} fora da linha e sem marca amarela.`:''}\n\nIsso baixa o estoque de verdade.`))return;
    void change({action:'start',depot:'MIGO',post:true});
  }
  function autoPost(){
    if(auto!=='post'&&!window.confirm(`Registrar sozinho no SAP a cada 1 hora? Em cada rodada: ${current.help}\n\nIsso baixa o estoque sem ninguém confirmar cada OP.`))return;
    void change({action:'migo-schedule',enabled:auto!=='post',post:true});
  }
  async function choose(next:MigoScope){
    if(next===scope)return;
    const wide=next!=='yellow'&&next!=='line',which=next==='all'?'todas as OPs abertas de BC12 e BC10':`até ${next} OPs abertas de BC12 e BC10 em cada rodada`;
    if(auto==='post'&&wide&&!window.confirm(`O registro automático está ligado. A partir da próxima rodada, o robô vai registrar no SAP ${which}, mesmo as que ainda não começaram.\n\nIsso baixa o estoque de verdade, sem ninguém confirmar cada OP. Continuar?`))return;
    await change({action:'migo-scope',scope:next});setReload(value=>value+1);
  }
  const count=(state:string)=>round?.results.reduce((sum,result)=>sum+result.lines.filter(line=>line.state===state).length,0)||0;
  const posted=round?.results.filter(result=>result.status==='posted').length||0;
  return <section className="sap-updater-panel sap-updater-setup migo-sim" aria-label="Consumo na MIGO">
    <h2>Consumo na MIGO</h2>
    <p>O robô abre a <b>MIGO</b> uma vez (saída 261 para ordem) e passa por cada OP da fila: <b>BC12 pelo 7000</b> e <b>BC10 pelo 7001</b>. Preenche o <b>Recebedor</b> com o número da OP, consome o que está verde e desmarca o vermelho. No fim, a OP fica amarela no BOM × OP se faltou algo, ou verde se não faltou nada, e o robô atualiza a MB51 e os depósitos.</p>
    {hold&&<div className="notice danger" role="alert"><p><b>Registro sem confirmação em {when(hold.at)}.</b> {hold.message} Confira essa OP no SAP. Até você liberar, o robô não registra mais nada.</p>
      <button type="button" disabled={busy||running} onClick={()=>void change({action:'migo-release'})}>Já conferi no SAP, liberar</button></div>}
    {!!status?.drops?.length&&<div className="notice migo-drops" role="status">
      <p><b>A conexão com o SAP caiu {status.drops.length===1?'1 vez':`${status.drops.length} vezes`} nas últimas 24 horas.</b> Quem corta é o servidor do SAP ou a rede, não a MIGO. Se for sempre no mesmo passo, mostre esta lista para a TI.</p>
      <ul>{status.drops.slice(0,8).map(drop=><li key={drop.at+drop.op}>{`${when(drop.at)} · OP ${drop.op} · ${drop.step}${drop.uncertain?' · confira na MB51':' · nada registrado'}`}</li>)}</ul>
    </div>}
    <div className="migo-scope" role="group" aria-label="Quais OPs consumir">
      <h3>Quais OPs consumir</h3>
      <div className="migo-scope-options">{SCOPES.map(item=><button type="button" key={item.value} aria-pressed={item.value===scope} disabled={busy||!status} onClick={()=>void choose(item.value)}>{item.label}</button>)}</div>
      <p>{current.help}</p>
      <p role="status"><b>Próxima rodada: {orders.length?ops(orders.length):'nenhuma OP'}</b>{models&&` (${models})`} de {totals.open} abertas.{totals.idle>0&&` ${ops(totals.idle)} ${totals.idle===1?'espera':'esperam'} material: só falta peça sem saldo, então a vez passa para a próxima.`}</p>
    </div>
    <LineFollow status={status} onChanged={()=>setReload(value=>value+1)}/>
    <div className="sap-updater-buttons">
      <button type="button" disabled={blocked||running||!orders.length} onClick={()=>void change({action:'start',depot:'MIGO'})}>Simular {ops(orders.length)}</button>
      <button type="button" className="migo-post" disabled={blocked||running||!orders.length||!!hold} onClick={postAll}>Registrar {ops(orders.length)}</button>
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
    {reopened>0&&<p>{reopened===1?'1 OP estava Concluída e voltou para amarela: falta material. O robô não lança nela sozinho. Para liberar, marque a OP como Aguardando Warehouse no BOM × OP.':`${reopened} OPs estavam Concluídas e voltaram para amarelas: falta material. O robô não lança nelas sozinho. Para liberar, marque cada OP como Aguardando Warehouse no BOM × OP.`}</p>}
    {waitingLine>0&&<p>{waitingLine===1?'1 OP ficou':`${waitingLine} OPs ficaram`} em Aguardando Warehouse só pela marcação do robô e {waitingLine===1?'não é lançada':'não são lançadas'} no SAP sozinha{waitingLine===1?'':'s'}. Para entrar no automático, marque a OP à mão no BOM × OP ou escolha 10, 20, 30 ou Todas.</p>}
    <p>Registrar faz uma OP atrás da outra. Se o SAP não confirmar uma, o robô para nela.{!proven&&' “Registrar a cada 1 hora” é liberado depois do primeiro documento confirmado.'}</p>
    <p role="status">{!connected?'Aguardando conexão do Windows.':!ready?'Baixe o conector Windows atual para usar a MIGO.':auto==='off'?'Automático desligado.':`${auto==='post'?'Registrando':'Simulando'} a cada 1 hora · próxima a partir de ${when(status!.migo!.nextAt)}.`}
      {status?.migo?.lastQueuedAt&&` Última rodada automática em ${when(status.migo.lastQueuedAt)}.`}</p>
    {error&&<p className="notice danger" role="alert">{error}</p>}
    {round&&<>
      <p className="migo-sim-summary">{round.post?'Último registro':'Última simulação'} em <b>{when(round.createdAt)}</b>: {round.results.length} OPs{round.post?` · ${posted} registradas`:' · nada registrado'} · <span className="ok">{count('ok')} com saldo</span> · <span className="deficit">{count('partial')} em parte · {count('deficit')} sem saldo</span></p>
      {round.results.map(result=><details key={result.op} className={'migo-sim-op is-'+result.status}>
        <summary><b>OP {result.op}</b> · {result.bom} · depósito {result.depot} · {RESULT_LABEL[result.status]}{result.document?` · documento ${result.document}`:''}</summary>
        {result.message&&<p className="migo-sim-message">{result.message}</p>}
        {result.cut&&result.lines.length>0&&<p className="migo-sim-message">{`O robô não chegou ao fim da lista desta OP (parou na linha ${result.lines.length}). Baixe o conector Windows atual.`}</p>}
        {result.lines.length>0&&<table><thead><tr><th>#</th><th>Material</th><th className="num">Pedido</th><th className="num">{result.status==='posted'?'Consumido':'Daria para consumir'}</th><th>Situação</th></tr></thead>
          <tbody>{result.lines.map(line=><tr key={line.line} className={'is-'+line.state}><td>{line.line}</td><td><b>{line.material||'—'}</b> <small>{line.description}</small></td><td className="num">{line.proposed??'—'} {line.unit}</td><td className="num">{['ok','partial','deficit'].includes(line.state)?line.consumed??'—':'—'}</td><td title={line.message||undefined}>{lineLabel(line.state,result.status==='posted')}</td></tr>)}</tbody></table>}
      </details>)}
    </>}
    {!round&&!error&&<p>Nenhuma rodada ainda.</p>}
  </section>;
}
