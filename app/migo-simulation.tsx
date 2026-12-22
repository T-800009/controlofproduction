import {useEffect,useState} from 'react';
import {requestJson} from '@/lib/api';
import type {MigoResult,UpdaterStatus} from '@/lib/stock-updater';

const ENDPOINT='/api/stock-updater';
type Simulation={id:string;createdAt:string;results:MigoResult[]}|null;
const when=(value:string)=>new Date(value).toLocaleString('pt-BR');
const STATE_LABEL:Record<string,string>={ok:'Com saldo · seria consumido',deficit:'Sem saldo suficiente',error:'Erro no Verificar',unknown:'Sem confirmação'};

/** MIGO automática em modo SIMULAÇÃO: o robô vai até o Verificar e nunca registra. */
export default function MigoSimulation({status,busy,change,connected}:{status:UpdaterStatus|null;busy:boolean;change:(data:Record<string,unknown>)=>Promise<void>;connected:boolean}){
  const [simulation,setSimulation]=useState<Simulation>(null),[error,setError]=useState('');
  const lastJob=status?.reports?.MIGO?.updatedAt||'';
  useEffect(()=>{let alive=true;
    requestJson(ENDPOINT+'?report=MIGO').then((body:{simulation:Simulation})=>{if(alive)setSimulation(body.simulation);},(e:Error)=>{if(alive)setError(e.message);});
    return ()=>{alive=false;};
  },[lastJob]);
  const enabled=!!status?.migo?.enabled,ready=!!status?.migoReady;
  const totals=simulation?.results.reduce((sum,result)=>{for(const line of result.lines)sum[line.state]=(sum[line.state]||0)+1;return sum;},{} as Record<string,number>)||{};
  return <section className="sap-updater-panel sap-updater-setup migo-sim" aria-label="MIGO automática (simulação)">
    <h2>MIGO automática · modo simulação</h2>
    <p>O robô abre a <b>MIGO</b> (saída 261 para ordem) de cada OP em <b>Aguardando Warehouse</b> no BOM × OP: <b>BC12 pelo depósito 7000</b> e <b>BC10 pelo 7001</b>. Ele marca OK, clica em <b>Verificar</b> e passa para a próxima OP na mesma tela, <b>sem registrar</b>. No fim, atualiza a MB51 e os depósitos. Nada é lançado no SAP neste modo.</p>
    <div className="sap-updater-buttons">
      <button type="button" disabled={busy||!connected||!ready} onClick={()=>void change({action:'migo-schedule',enabled:!enabled})}>{enabled?'Pausar simulação a cada 1 hora':'Simular a cada 1 hora'}</button>
      <button type="button" disabled={busy||!connected||!ready||!!status?.job&&['queued','running','saving'].includes(status.job.status)} onClick={()=>void change({action:'start',depot:'MIGO'})}>Simular agora</button>
    </div>
    <p role="status">{!connected?'Aguardando conexão do Windows.':!ready?'Baixe o conector Windows atual para simular a MIGO.':enabled?`Ativo a cada 1 hora · próxima a partir de ${when(status!.migo!.nextAt)}.`:'Simulação automática pausada.'}
      {status?.migo?.lastQueuedAt&&` Última rodada agendada em ${when(status.migo.lastQueuedAt)}.`}</p>
    {error&&<p className="notice danger" role="alert">{error}</p>}
    {simulation&&<>
      <p className="migo-sim-summary">Última simulação em <b>{when(simulation.createdAt)}</b>: {simulation.results.length} OPs · <span className="ok">{totals.ok||0} com saldo</span> · <span className="deficit">{totals.deficit||0} sem saldo</span>{totals.error?<> · <span className="deficit">{totals.error} com erro</span></>:null}{totals.unknown?<> · {totals.unknown} sem confirmação</>:null}</p>
      {simulation.results.map(result=><details key={result.op} className={'migo-sim-op is-'+result.status}>
        <summary><b>OP {result.op}</b> · {result.bom} · depósito {result.depot} · {result.status==='checked'?`${result.lines.length} linhas verificadas`:result.status==='empty'?'sem itens em aberto na MIGO':'erro'}</summary>
        {result.message&&<p className="migo-sim-message">{result.message}</p>}
        {result.lines.length>0&&<table><thead><tr><th>#</th><th>Material</th><th className="num">Qtd. proposta</th><th>Situação</th></tr></thead>
          <tbody>{result.lines.map(line=><tr key={line.line} className={'is-'+line.state}><td>{line.line}</td><td><b>{line.material||'—'}</b> <small>{line.description}</small></td><td className="num">{line.proposed??'—'} {line.unit}</td><td>{STATE_LABEL[line.state]}</td></tr>)}</tbody></table>}
      </details>)}
    </>}
    {!simulation&&!error&&<p>Nenhuma simulação ainda.</p>}
  </section>;
}
