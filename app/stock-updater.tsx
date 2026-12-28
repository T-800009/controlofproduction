import {useEffect,useRef,useState} from 'react';
import {Activity,ArrowUpRight,Boxes,CheckCircle2,Copy,Download,FileSpreadsheet,ListChecks,Monitor,RefreshCw,Upload} from 'lucide-react';
import {requestJson} from '@/lib/api';
import MigoSimulation from './migo-simulation';
import BomEmail from './bom-email';
import Co11nPanel from './co11n-panel';
import {readChassisLabelOrders} from '@/lib/automatic-client';
import {clearAutomaticCache} from '@/lib/automatic-worker-client';
import {readWorkbook} from '@/lib/xlsx-read';
import {activeStockJob,cooisOrders,STOCK_SCHEDULE_HOURS,UPDATER_DEPOTS,type SapReport,type StockJob,type StockScheduleHours,type UpdaterStatus} from '@/lib/stock-updater';
import type {Dataset,Row} from '@/lib/materials';
import {PcpHelpButton} from './pcp-assistant';
import './stock-updater.css';

const ENDPOINT='/api/stock-updater';
const REPORTS=['MB51',...UPDATER_DEPOTS] as const;
const DEPOT_NAMES={7000:'Produção BC12',7001:'Produção BC10 / BC22',2000:'Warehouse',1500:'Conferência'};
const formatNumber=(value:number)=>value.toLocaleString('pt-BR');
const formatDate=(value:string)=>new Date(value).toLocaleString('pt-BR');
/** O que o fim da rodada mudou na situação das OPs. */
function OrderStatusRound({status}:{status:UpdaterStatus|null}){
  const last=status?.statusRound;
  return <section className="sap-updater-panel" aria-label="Situação das OPs">
    <h2>Situação das OPs</h2>
    <p>No fim de cada rodada, o portal muda a situação no BOM × OP pelos dados: <b>Não iniciada → Aguardando Warehouse</b> quando o chassi entra na linha ou a MB51 já tem consumo, e <b>→ Concluída</b> quando a MB51 mostra todos os materiais da BOM consumidos. Se você mudar uma OP à mão, ele respeita.</p>
    <p role="status">{!last?'Nenhuma rodada ainda. Precisa de uma aba do portal aberta com a senha de ADM.':`Última rodada em ${formatDate(last.at)}: ${last.waiting+last.complete?`${last.waiting} em Aguardando Warehouse e ${last.complete} em Concluída.`:'nenhuma OP mudou.'}`}</p>
    {!!last?.failed.length&&<p className="notice danger" role="alert">BOM não lida nesta rodada: {last.failed.join('; ')}</p>}
  </section>;
}
const reportLabel=(report:SapReport)=>report==='SAP'?'Conexão SAP':report==='MB51'?'Consumo · MB51':report==='MIGO'?'Consumo · MIGO':report==='EMAIL'?'E-mail do BOM × OP':report==='CO11N'?'Apontamento · CO11N':report==='INBOX'?'Consumo extra · e-mails':report==='ESTORNO'?'Consumo extra · estorno':`Depósito ${report} · MB52`;

type Props={depot:string;model:string;onNavigate:(module:string)=>void};

async function ordersFromFile(file:File){
  if(file.size>40*1024*1024)throw Error('O arquivo COOIS ultrapassa 40 MB.');
  const [book,xlsx]=await Promise.all([readWorkbook(await file.arrayBuffer()),import('xlsx')]);
  const preferred=book.SheetNames.find(name=>name.trim().toUpperCase()==='COOIS');
  const sheets=preferred?[preferred]:book.SheetNames;
  for(const sheet of sheets){
    const matrix=xlsx.utils.sheet_to_json<unknown[]>(book.Sheets[sheet],{header:1,raw:true,defval:null});
    try{return cooisOrders(matrix);}catch(error){
      if(sheets.length===1||(error as Error).message!=='Não encontrei a coluna Ordem na COOIS.')throw error;
    }
  }
  throw Error('Não encontrei a coluna Ordem na COOIS.');
}

async function downloadReport(report:typeof REPORTS[number]){
  const snapshot:Dataset=await requestJson(ENDPOINT+'?report='+encodeURIComponent(report));
  const rows:Row[]=report==='MB51'?snapshot.rows:snapshot.rows.map(row=>({
    Material:row.material,'Texto breve material':row.description,Centro:row.center,
    Depósito:row.depot,'UM básica':row.unit,'Utilização livre':row.quantity,'Val.utiliz.livre':row.value,
  }));
  const xlsx=await import('xlsx');
  const book=xlsx.utils.book_new();
  xlsx.utils.book_append_sheet(book,xlsx.utils.json_to_sheet(rows),report);
  xlsx.writeFile(book,`SAP-${report}-${(snapshot.updatedAt||new Date().toISOString()).slice(0,10)}.xlsx`);
}

export default function StockUpdater({depot,model,onNavigate}:Props){
  const [status,setStatus]=useState<UpdaterStatus|null>(null);
  const [busy,setBusy]=useState(false),[error,setError]=useState('');
  const [scheduleHours,setScheduleHours]=useState<StockScheduleHours|null>(null);
  const selectedHours=scheduleHours??status?.schedule?.hours??2;
  const [view,setView]=useState<'consultas'|'arquivos'|'atividade'>('consultas');
  const [setup,setSetup]=useState(false),[code,setCode]=useState(''),[expires,setExpires]=useState(''),[copied,setCopied]=useState(false);
  const pending=useRef(false),revision=useRef(0),fileInput=useRef<HTMLInputElement>(null),agentExpiry=useRef<string|null>(null);
  const active=activeStockJob(status?.job);
  const activity=status?.activity||[];
  const latest=activity.find(job=>job.status==='complete'&&job.depot!=='SAP'&&job.depot!=='EMAIL'&&job.depot!=='CO11N'&&job.depot!=='INBOX'&&job.depot!=='ESTORNO');
  const connected=!!status?.connected,fullConnector=connected&&(status?.protocol||1)>=2;
  const canRun=connected&&!active&&!busy;
  const canReadMb51=canRun&&fullConnector&&!!status?.coois?.count;

  useEffect(()=>{
    let alive=true,inFlight=false;
    async function poll(){
      if(inFlight||pending.current)return;
      const epoch=revision.current;
      inFlight=true;
      try{
        const next:UpdaterStatus=await requestJson(ENDPOINT);
        if(!alive||epoch!==revision.current)return;
        setStatus(next);
        if(next.connected&&next.agentExpiresAt!==agentExpiry.current){setCode('');setCopied(false);}
        agentExpiry.current=next.agentExpiresAt;
      }catch(error){
        if(alive&&epoch===revision.current)setError((error as Error).message);
      }finally{inFlight=false;}
    }
    void poll();
    const timer=setInterval(()=>void poll(),4000);
    return()=>{alive=false;clearInterval(timer);};
  },[]);

  useEffect(()=>{if(latest)clearAutomaticCache();},[latest?.id]);

  async function work(task:()=>Promise<void>){
    if(pending.current)return;
    pending.current=true;
    revision.current++;
    setBusy(true);
    setError('');
    try{await task();}catch(error){setError((error as Error).message);}
    finally{pending.current=false;setBusy(false);}
  }
  function change(data:unknown){
    return work(async()=>setStatus(await requestJson(ENDPOINT,data)));
  }
  function saveOrders(name:string,load:()=>Promise<string[]>){
    return work(async()=>setStatus(await requestJson(ENDPOINT,{action:'coois',name,orders:await load()})));
  }
  function loadCoois(){
    return saveOrders('COOIS da planilha',async()=>{
      const {rows}=await readChassisLabelOrders(model);
      const headers=Object.keys(rows[0]||{});
      return cooisOrders([headers,...rows.map(row=>headers.map(header=>row[header]))]);
    });
  }
  function pair(){
    return work(async()=>{
      const next=await requestJson(ENDPOINT,{action:'pair-code'});
      setCode(next.code);setExpires(next.expiresAt);setCopied(false);
    });
  }
  function start(report:SapReport){
    return change({action:'start',depot:report});
  }
  function completed(report:SapReport){
    return status?.reports?.[report]||activity.find(job=>job.status==='complete'&&job.depot===report);
  }

  return <div className="sap-updater">
    <div className="sap-updater-summary">
      <section className="sap-updater-panel sap-updater-status">
        <Monitor size={20}/>
        <div><h2>Conexão SAP</h2><strong>{connected?'Windows conectado':'Windows desconectado'}</strong>
        <p>{connected?'O computador está pronto para receber as consultas.':'Conecte o computador em que você usa o SAP.'}</p></div>
        <button type="button" aria-expanded={setup} onClick={()=>setSetup(!setup)}>{setup?'Fechar conexão':connected?'Gerenciar':'Conectar Windows'}</button>
      </section>
      <section className="sap-updater-panel sap-updater-status">
        <ListChecks size={20}/>
        <div><h2>Ordens da COOIS</h2><strong>{status?.coois?`${formatNumber(status.coois.count)} OPs carregadas`:'Aguardando COOIS'}</strong>
        <p>{status?.coois?.name||'Importe a COOIS para selecionar as OPs da MB51.'}</p></div>
        <button type="button" disabled={active||busy} onClick={()=>fileInput.current?.click()}><Upload size={14}/>Importar COOIS</button>
      </section>
      <section className="sap-updater-panel sap-updater-status">
        <Activity size={20}/>
        <div><h2>Última atualização</h2><strong>{latest?reportLabel(latest.depot):'Aguardando consulta'}</strong>
        <p>{latest?formatDate(latest.updatedAt):'Os relatórios ficam gravados no Controle de Produção.'}</p></div>
      </section>
    </div>
    <input ref={fileInput} type="file" hidden accept=".xlsx,.xls,.xlsm,.csv,.tsv,.txt" aria-label="Arquivo COOIS" onChange={event=>{
      const file=event.currentTarget.files?.[0];event.currentTarget.value='';
      if(file)void saveOrders(file.name,()=>ordersFromFile(file));
    }}/>
    {setup&&<section className="sap-updater-panel sap-updater-setup" aria-label="Conectar Windows">
      <h2>Conectar Windows ao SAP</h2>
      <ol>
        <li>Abra o SAP e entre na sua sessão normalmente.</li>
        <li>Baixe e extraia o conector. Abra <strong>Conectar.cmd</strong> e mantenha a janela aberta.</li>
        <li>Gere o código, cole na janela do conector e clique em <strong>Conectar ao site</strong>.</li>
      </ol>
      <div className="sap-updater-buttons">
        <a className="sap-updater-download" href={ENDPOINT+'/connector'}><Download size={16}/>Baixar conector Windows</a>
        <button type="button" disabled={busy||active} onClick={()=>void pair()}>Gerar código de conexão</button>
        {connected&&<button type="button" disabled={busy||active} onClick={()=>void change({action:'disconnect'})}>Desconectar Windows</button>}
      </div>
      {code&&<div className="sap-updater-code">
        <label>Código de conexão<input readOnly value={code}/></label>
        <button type="button" onClick={()=>void navigator.clipboard.writeText(code).then(()=>setCopied(true)).catch(()=>setError('Selecione e copie o código de conexão.'))}><Copy size={15}/>{copied?'Copiado':'Copiar código'}</button>
        <small>Uso único · válido até {new Date(expires).toLocaleTimeString('pt-BR',{hour:'2-digit',minute:'2-digit'})}</small>
      </div>}
    </section>}
    {connected&&!fullConnector&&<p className="notice">Baixe a versão atual do conector Windows para usar a MB51 e testar o SAP.</p>}
    {error&&<p className="notice danger" role="alert">{error} <PcpHelpButton guide="sap"/></p>}
    <section className="sap-updater-panel sap-updater-setup" aria-label="Atualização automática">
      <h2>Atualização automática</h2>
      <p>O conector Windows atualiza a MB51 da COOIS e a MB52 dos depósitos 7000, 7001, 2000 e 1500 em sequência.</p>
      <p>Para executar sozinho, deixe o computador ligado com o conector aberto. Com <b>Configurar-Automatico.cmd</b> (no ZIP do conector), o próprio conector abre o SAP e faz o login antes de cada lote. A conexão fica salva no Windows e se renova enquanto o conector estiver aberto (até 30 dias).</p>
      <div className="sap-updater-buttons">
        <label>Intervalo <select value={selectedHours} onChange={e=>setScheduleHours(Number(e.target.value) as StockScheduleHours)}>
          {STOCK_SCHEDULE_HOURS.map(hours=><option key={hours} value={hours}>{hours} {hours===1?'hora':'horas'}</option>)}
        </select></label>
        <button type="button" disabled={busy||!status?.coois?.count} onClick={()=>void change({action:'schedule',enabled:true,hours:selectedHours})}>
          {status?.schedule?'Salvar intervalo':'Ativar automático'}
        </button>
        {status?.schedule&&<button type="button" disabled={busy} onClick={()=>void change({action:'schedule',enabled:false})}>Pausar automático</button>}
      </div>
      <p role="status">{status?.schedule
        ?`Ativo a cada ${status.schedule.hours}h · ${!connected?'Aguardando conexão do Windows':!fullConnector?'Atualize o conector Windows':'Próximo lote a partir de '+formatDate(status.schedule.nextAt)}`
        :'Rotina pausada.'}
        {status?.schedule?.lastQueuedAt&&` Último lote agendado em ${formatDate(status.schedule.lastQueuedAt)}.`}
      </p>
    </section>
    <MigoSimulation status={status} busy={busy} change={change} connected={connected}/>
    <Co11nPanel status={status} busy={busy} change={change} connected={connected}/>
    <OrderStatusRound status={status}/>
    <BomEmail status={status} busy={busy} change={change} connected={connected}/>
    {status?.job&&<section className={'sap-updater-panel sap-updater-progress '+status.job.status} role="status">
      {active?<RefreshCw size={20} className="spin"/>:status.job.status==='complete'?<CheckCircle2 size={20}/>:<Activity size={20}/>}
      <div><strong>{reportLabel(status.job.depot)} · {active?'Em andamento':status.job.status==='complete'?'Concluída':'Interrompida'}</strong>
      <p>{status.job.message}</p>{!!status.remaining?.length&&<small>Na sequência: {[...new Set(status.remaining)].map(report=>report!=='EMAIL'?report:status.remaining!.filter(next=>next==='EMAIL').length>1?`${status.remaining!.filter(next=>next==='EMAIL').length} e-mails`:'E-mail').join(' → ')}</small>}</div>
      {active&&<button type="button" disabled={busy||status.job.status==='saving'} onClick={()=>void change({action:'cancel'})}>Cancelar atualização</button>}
    </section>}
    <div className="sap-updater-toolbar">
      <nav className="view-tabs" aria-label="Seções de Atualizar saldos">
        <button type="button" aria-pressed={view==='consultas'} onClick={()=>setView('consultas')}>Consultas SAP</button>
        <button type="button" aria-pressed={view==='arquivos'} onClick={()=>setView('arquivos')}>Arquivos exportados</button>
        <button type="button" aria-pressed={view==='atividade'} onClick={()=>setView('atividade')}>Atividade</button>
      </nav>
      <button className="primary" type="button" disabled={!canReadMb51} onClick={()=>void change({action:'start-all'})}><RefreshCw size={16}/>Atualizar tudo</button>
    </div>
    {view==='consultas'&&<>
      <div className="sap-updater-grid">
        <section className="sap-updater-panel sap-updater-query">
          <header><FileSpreadsheet size={22}/><div><h2>Consumo · MB51</h2><p>Movimentos 261 e 262 das OPs da COOIS.</p></div></header>
          <div className="sap-updater-scope"><b>BR02 · //CYC</b><p>Todos os depósitos. Material e datas sem filtro.</p></div>
          <div className="sap-updater-buttons">
            <button type="button" className="primary" disabled={!canReadMb51} onClick={()=>void start('MB51')}>Atualizar consumo</button>
            <button type="button" disabled={!model||active||busy} onClick={()=>void loadCoois()}>Ler COOIS da planilha</button>
          </div>
          <p>Os movimentos entram sozinhos no BOM × OP, mesmo com a BOM já aberta.</p>
        </section>
        <section className="sap-updater-panel sap-updater-query">
          <header><Boxes size={22}/><div><h2>Saldos · MB52</h2><p>Saldos de utilização livre do centro BR02.</p></div></header>
          {UPDATER_DEPOTS.map(id=><div key={id} className={'sap-updater-depot'+(id===depot?' selected':'')}>
            <b>{id}</b><span>{DEPOT_NAMES[id]}</span>
            <button type="button" disabled={!canRun} aria-label={`Atualizar depósito ${id}`} onClick={()=>void start(id)}>Atualizar</button>
          </div>)}
        </section>
      </div>
      <section className="sap-updater-panel sap-updater-other">
        <div><h2>Outros relatórios</h2><p>Importe os arquivos KOB1 e ZPP009 no CHECK BOMS.</p></div>
        <button type="button" onClick={()=>onNavigate('ana')}>Abrir CHECK BOMS<ArrowUpRight size={15}/></button>
        <button type="button" disabled={!canRun||!fullConnector} onClick={()=>void start('SAP')}>Testar conexão SAP</button>
      </section>
    </>}
    {view==='arquivos'&&<section className="sap-updater-panel">
      <h2>Arquivos exportados</h2><p>Baixe a última versão gravada de cada relatório. O robô também salva a última leitura na pasta <b>Downloads</b> do computador conectado, com nomes que começam em <b>WBYD_</b>.</p>
      {REPORTS.map(id=>{
        const job=completed(id);
        return <div key={id} className="sap-updater-record"><div><b>{reportLabel(id)}</b><p>{job?`${formatNumber(job.rows||0)} linhas · ${formatDate(job.updatedAt)}`:'Aguardando atualização'}</p></div>
          <button type="button" disabled={!job||busy} onClick={()=>void work(()=>downloadReport(id))}><Download size={15}/>Baixar Excel</button>
        </div>;
      })}
    </section>}
    {view==='atividade'&&<section className="sap-updater-panel">
      <h2>Atividade</h2>
      {!activity.length&&<p>As consultas executadas vão aparecer aqui.</p>}
      {activity.map((job:StockJob)=><div key={job.id} className={'sap-updater-record '+job.status}>
        <div><b>{reportLabel(job.depot)}</b><p>{job.message}</p></div><time dateTime={job.updatedAt}>{formatDate(job.updatedAt)}</time>
      </div>)}
    </section>}
  </div>;
}
