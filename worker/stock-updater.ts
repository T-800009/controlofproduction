import type {PortalDatabase} from './database';
import {schemaGate} from './schema-gate.ts';
import {sameOrigin,type Access} from './auth';
import {allowRequest} from './rate-limit';
import {ensureSchema,list,listOpStatuses,read,save,saveMb51File,saveSapMb51,updateManualChecks,updateOpStatuses,SAP_MB51_ID} from './storage';
import type {Row} from '../lib/materials.ts';
import type {UpdaterDepot} from '../lib/stock-updater.ts';
import {cooisRows,readLineOrders,refreshLineOrders,type CooisReader} from './line-orders';
import {co11nResult,latestCo11n,listCo11n,saveCo11n} from './co11n';
import type {LineSnapshot} from '../lib/line-orders.ts';
import {orderKey} from '../lib/mb51-evidence.ts';
import {FILE_MAX_PARTS,FILE_MAX_ROWS,FILE_PART} from '../lib/mb51-file.ts';
import {consolidateBomRows} from '../lib/report';
import {opItemMaterialKey,rowAppliesToOp} from '../lib/op-items';
import {manualCheckKey} from '../lib/warehouse';
import {listMigoOpen,saveMigoOpen} from './migo-open';
import {withAuto,type ReopenRule} from './op-auto';
import {REOPENED} from '../lib/op-auto-status.ts';
import {compareBoms,cooisOrders,type AuditBom,type AuditOrder,type CooisOrderInfo,type OrderLast,type OrderReason,type OrderTrace} from '../lib/order-audit.ts';
import {bomRoster,dropParcel,inProduction,readParcel,showsEmail,storeParcel,type EmailParcel} from './email-parcels';
import {externalRecipients,MAX_RECIPIENTS,parseRecipients} from '../lib/email-recipients.ts';
import {stockModule} from '../lib/stock-modules.ts';
import {
  activeStockJob,sapMb51Rows,stockUpdaterRows,updaterDepot,UPDATER_DEPOTS,
  brazilClock,EMAIL_HOUR,STOCK_SCHEDULE_HOURS,migoDepot,MIGO_SCOPES,allComplete,type FileMail,type MigoScope,type MigoLine,type MigoHold,type MigoOpenItem,type MigoOpenOrder,type MigoOrder,type MigoResult,type MigoSchedule,type EmailSettings,type EmailBomStatus,type LineSettings,type Mb51Orders,type RoundRequest,type SapDrop,type SapReport,type StatusRound,type StockJob,type StockSchedule,type StockScheduleHours,type UpdaterStatus,
} from '../lib/stock-updater.ts';
import {EXTRA_AUTO_LIMIT,EXTRA_MAIL_DAYS,extraKey,type ExtraRun,type ExtraRunItem,type ExtraSettings} from '../lib/extra-consumption.ts';
import {extraItems,inboxProblem,inboxReading,listReversals,readExtraRun,releaseReversals,reversalLines,reversalOutcome,saveExtraRun,saveReversals,startItems} from './extra';
import {connectorZip} from '../lib/connector-zip.ts';
import {CONNECTOR_FILES} from './stock-connector-source';

type Agent={hash:string;expires:number;seen:number;protocol?:number;paired?:number;migo?:boolean;email?:boolean;co11n?:boolean;extra?:boolean;/** O login do SAP está salvo neste Windows: depois de uma queda ele entra sozinho. */login?:boolean};
/** A conexão do Windows se renova a cada contato (8 h de folga), até 30 dias após o pareamento. */
const AGENT_WINDOW=8*3600_000,AGENT_MAX=30*24*3600_000;
function touchAgent(agent:Agent,now=Date.now()){agent.seen=now;agent.expires=Math.max(agent.expires,Math.min((agent.paired??agent.expires-AGENT_WINDOW)+AGENT_MAX,now+AGENT_WINDOW));}
type State={
  pair?:{hash:string;expires:number};
  agent?:Agent;
  job?:StockJob;
  queue?:StockJob[];
  activity?:StockJob[];
  reports?:Partial<Record<SapReport,StockJob>>;
  schedule?:StockSchedule;
  migo?:MigoSchedule;
  migoProvenAt?:string;
  /** 10, 20, 30 ou todas. Sem isso, vale o BOM × VIN (line.enabled) ou só as amarelas. */
  migoScope?:Exclude<MigoScope,'yellow'|'line'>;
  /** Em 10, 20, 30 e Todas, lança também nas OPs que estavam Concluídas e voltaram para amarela. */
  migoReopened?:boolean;
  /** MIGO guiada: OP que o usuário disse que lançou à mão, até a próxima MB51 que a leia. */
  migoDone?:Record<string,string>;
  migoHold?:MigoHold;
  /** Últimas quedas da conexão com o SAP, a mais nova primeiro. */
  drops?:SapDrop[];
  email?:EmailSettings;
  /** MB51 enviada em arquivo já conferida: o e-mail do dia sai assim que der, sem rodada no SAP. */
  emailWait?:string;
  /** Fim da rodada, esperando um portal aberto como ADM. */
  round?:RoundRequest;
  statusRound?:StatusRound;
  /** OPs concluídas pela equipe que ainda têm item em aberto: a próxima MB51 relê. */
  recheck?:string[];
  line?:LineSettings;
  extra?:ExtraSettings;
  /** OPs que a última MB51 releu de verdade; as concluídas ficam com a leitura antiga. */
  mb51Read?:{at:string;orders:string[]};
  /** O mesmo para a MB51 enviada em arquivo: só as OPs que ela trouxe inteiras. */
  mb51File?:{at:string;orders:string[]};
  /** Primeiro estorno confirmado pelo SAP: libera o automático. */
  extraProvenAt?:string;
};
class UpdateError extends Error {
  constructor(message:string,readonly status=400){super(message);}
}
const schema=schemaGate(async db=>{
  await db.batch([
    db.prepare('CREATE TABLE IF NOT EXISTS stock_updater_state(id INTEGER PRIMARY KEY,revision INTEGER NOT NULL,payload TEXT NOT NULL)'),
    db.prepare("INSERT OR IGNORE INTO stock_updater_state(id,revision,payload) VALUES(1,0,'{}')"),
  ]);
});
const response=(value:unknown,status=200)=>Response.json(value,{status,headers:{'Cache-Control':'no-store'}});
const random=()=>Array.from(crypto.getRandomValues(new Uint8Array(32)),n=>n.toString(16).padStart(2,'0')).join('');
const hash=async(value:string)=>Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(value))),n=>n.toString(16).padStart(2,'0')).join('');
const nowText=()=>new Date().toISOString();
const label=(report:SapReport)=>report==='SAP'?'a conexão SAP':report==='MB51'?'a MB51':report==='MIGO'?'a MIGO':report==='EMAIL'?'o e-mail do BOM × OP':report==='CO11N'?'a CO11N':report==='INBOX'?'a caixa de entrada do Outlook':report==='ESTORNO'?'o estorno na MIGO':`a MB52 do depósito ${report}`;
const datasetId=(report:SapReport)=>report==='MB51'?SAP_MB51_ID:report;
const cleanText=(value:unknown,max:number)=>String(value??'').replace(/[\u0000-\u001f]/g,' ').trim().slice(0,max);

async function current(db:PortalDatabase){
  await schema.read(db);
  const row=await db.prepare('SELECT revision,payload FROM stock_updater_state WHERE id=1').first<{revision:number;payload:string}>();
  if(!row)throw new UpdateError('Não foi possível preparar a atualização de saldos.',503);
  return {revision:row.revision,state:JSON.parse(row.payload) as State};
}
async function mutate<T>(db:PortalDatabase,change:(state:State)=>T){
  for(let attempt=0;attempt<4;attempt++){
    const {revision,state}=await current(db);
    const result=change(state);
    const saved=await db.prepare('UPDATE stock_updater_state SET revision=revision+1,payload=? WHERE id=1 AND revision=?').bind(JSON.stringify(state),revision).run();
    if(saved.meta?.changes)return result;
  }
  throw new UpdateError('A atualização mudou em outra janela. Tente novamente.',409);
}
function summary(job:StockJob){
  const {orders,version,agentHash,email,migo,extra,...publicJob}=job;
  return publicJob;
}
/** Registro que o Windows começou e nunca respondeu também trava os próximos. */
function holdOf(state:State,now=Date.now()):MigoHold|undefined{
  if(state.migoHold)return state.migoHold;
  const job=state.job;
  if(job?.post&&['running','saving'].includes(job.status)&&!activeStockJob(job,now))return {at:job.updatedAt,message:'O Windows não respondeu depois de começar a registrar.'};
  return undefined;
}
function publicState(state:State):UpdaterStatus{
  const now=Date.now(),agent=state.agent;
  const connected=!!agent&&agent.expires>now&&now-agent.seen<45_000;
  let job=state.job?summary(state.job):null;
  if(job&&!activeStockJob(job,now)&&['queued','running','saving'].includes(job.status)){
    job={...job,status:'failed',message:'A consulta excedeu o prazo. Confira o SAP e solicite novamente.'};
  }
  return {
    connected,agentExpiresAt:agent?new Date(agent.expires).toISOString():null,
    lastSeen:agent?new Date(agent.seen).toISOString():null,protocol:agent?.protocol||1,job,
    remaining:activeStockJob(job)?state.queue?.filter(next=>next.depot!=='EMAIL'||next.email?.mail).map(next=>next.depot):[],
    activity:state.activity?.map(summary)||(job?.status==='complete'?[job]:[]),reports:state.reports,schedule:state.schedule,migo:state.migo,migoScope:state.migoScope??(state.line?.enabled?'line':'yellow'),...(state.migoReopened?{migoReopened:true}:{}),migoReady:!!state.agent?.migo,migoProvenAt:state.migoProvenAt,migoHold:holdOf(state),drops:state.drops?.filter(drop=>Date.now()-Date.parse(drop.at)<DROP_DAY),
    co11nReady:!!state.agent?.co11n,line:state.line?{enabled:state.line.enabled,at:state.line.at,error:state.line.error}:undefined,
    extra:state.extra,extraReady:!!state.agent?.extra,extraProvenAt:state.extraProvenAt,
    statusRound:state.statusRound,emailReady:!!state.agent?.email,email:state.email?{enabled:state.email.enabled,to:state.email.to,cc:state.email.cc,last:state.email.last,hour:state.email.hour??EMAIL_HOUR,waiting:!!roundRequest(state)?.mail,sentToday:sentToday(state),...(emailHeld(state)?{held:true}:{})}:undefined,
  };
}
/**
 * keepQueue: o Windows avisou que uma consulta falhou. Uma MB51 ou um depósito que não
 * saiu não segura os outros. Depois de MIGO ou CO11N, só seguem os e-mails já montados.
 */
function finishJob(state:State,job:StockJob,status:'complete'|'failed',message:string,rows?:number,keepQueue=false){
  const finished={...summary(job),agentHash:job.agentHash,status,message,rows,updatedAt:nowText()};
  state.activity=[finished,...(state.activity||[])].slice(0,20);
  if(status==='complete')state.reports={...state.reports,[job.depot]:summary(finished)};
  const lost=status==='failed'?(state.queue||[]).filter(entry=>!keepQueue||job.depot==='EMAIL'||['MIGO','CO11N','ESTORNO'].includes(job.depot)&&!entry.email?.mail):[];
  let queue=(state.queue||[]).filter(entry=>!lost.includes(entry));
  const mails=[...(status==='failed'?[job]:[]),...lost].filter(entry=>entry.email?.mail&&!entry.email.test);
  if(mails.length&&state.email){
    // O que não saiu hoje tenta de novo na próxima rodada.
    const days={...state.email.days},sent=state.email.run?.sent||[];
    for(const entry of mails)delete days[entry.email!.dataset!];
    state.email={...state.email,days,last:{at:nowText(),status:'failed',message:message.replace(/[^.!?]$/,'$&.')+(sent.length?` Já enviados: ${names(sent)}.`:'')+` Não enviados: ${names(mails.map(entry=>entry.email!.name||''))}.`}};
  }
  // Fim da rodada: o portal aberto como ADM atualiza a situação das OPs e, uma vez por dia, monta os e-mails.
  const round=queue.find(entry=>entry.depot==='EMAIL'&&!entry.email?.mail);
  if(round&&!queue.some(entry=>entry.depot!=='EMAIL')){
    queue=queue.filter(entry=>entry!==round);
    const mail=!round.email?.statusOnly&&emailHour(state);
    state.round={id:round.id,at:nowText(),mail,done:[]};
    if(mail)state.email={...state.email!,run:{sent:[],failed:[]}};
  }
  const next=queue.shift();
  state.job=next?{...next,createdAt:nowText(),updatedAt:nowText()}:finished;
  state.queue=queue;
}
/** Um e-mail por BOM por dia, a partir da hora escolhida. */
const emailHour=(state:State)=>!!state.email?.enabled&&!!state.email.to.length&&!!state.agent?.email&&brazilClock().hour>=(state.email.hour??EMAIL_HOUR);
const sentToday=(state:State)=>Object.values(state.email?.days||{}).includes(brazilClock().day);
const emailHeld=(state:State)=>!!state.emailWait&&brazilClock(new Date(state.emailWait)).day===brazilClock().day;
/** O pedido vale só no dia e espera a hora escolhida, o robô livre e a rodada anterior. */
const heldReady=(state:State)=>emailHeld(state)&&emailHour(state)&&!activeStockJob(state.job)&&!roundRequest(state);
function startHeld(state:State){
  delete state.emailWait;
  state.round={id:crypto.randomUUID(),at:nowText(),mail:true,only:true,done:[]};
  state.email={...state.email!,run:{sent:[],failed:[]}};
}
/** Fim de rodada esperando um portal aberto; depois de três horas os dados já são de outra rodada. */
const ROUND_WAIT_MS=3*3600_000,ROUND_CLAIM_MS=4*60_000,ROUND_OPEN_MS=60_000;
function roundRequest(state:State){
  const request=state.round;
  return request&&Date.now()-Date.parse(request.at)<ROUND_WAIT_MS?request:undefined;
}
const roundClaimed=(request:RoundRequest)=>!!request.tab&&Date.now()-Date.parse(request.claimedAt||request.at)<ROUND_CLAIM_MS;
async function body(req:Request){
  if(!req.headers.get('content-type')?.startsWith('application/json'))throw new UpdateError('Formato inválido.',415);
  const limit=10*1024*1024;
  if(Number(req.headers.get('content-length')||0)>limit)throw new UpdateError('O envio excede 10 MB.',413);
  const reader=req.body?.getReader();
  if(!reader)throw new UpdateError('Envio vazio.');
  const decoder=new TextDecoder();
  let size=0,text='';
  while(true){
    const part=await reader.read();
    if(part.done)break;
    size+=part.value.length;
    if(size>limit){await reader.cancel();throw new UpdateError('O envio excede 10 MB.',413);}
    text+=decoder.decode(part.value,{stream:true});
  }
  try{
    const data=JSON.parse(text+decoder.decode());
    if(!data||typeof data!=='object'||Array.isArray(data))throw Error();
    return data;
  }catch{throw new UpdateError('Pedido inválido.');}
}
function agentOf(state:State,digest:string){
  if(!state.agent||state.agent.hash!==digest||state.agent.expires<=Date.now())throw new UpdateError('A conexão do Windows expirou. Gere outro código no site.',401);
  return state.agent;
}
function runningJob(state:State,id:unknown,digest:string){
  agentOf(state,digest);
  const job=state.job;
  if(!job||job.id!==id||job.agentHash!==digest||!activeStockJob(job)||!['running','saving'].includes(job.status))throw new UpdateError('Esta consulta não está mais ativa. Solicite novamente no site.',409);
  return job;
}

/** Paired Windows clients can only claim and complete the fixed SAP report jobs. */
/**
 * O WinHTTP do conector lê JSON sem charset como Windows-1252 e quebra os acentos
 * ("Â·", "Ã§"). A resposta vai com charset e só com ASCII (\uXXXX): nenhum conector,
 * nem os já instalados, depende da codificação.
 */
export async function stockUpdaterAgentRoute(req:Request,db:PortalDatabase,coois?:CooisReader):Promise<Response>{
  const result=await agentRoute(req,db,coois),text=(await result.text()).replace(/[\u007f-\uffff]/g,char=>'\\u'+char.charCodeAt(0).toString(16).padStart(4,'0'));
  return new Response(text,{status:result.status,headers:{'Content-Type':'application/json; charset=utf-8','Cache-Control':'no-store'}});
}
async function agentRoute(req:Request,db:PortalDatabase,coois?:CooisReader):Promise<Response>{
  try{
    if(req.method!=='POST')throw new UpdateError('Método não permitido.',405);
    const origin=req.headers.get('origin');
    if(origin&&origin!==new URL(req.url).origin)throw new UpdateError('Origem inválida.',403);
    const action=new URL(req.url).pathname.slice('/api/stock-updater/agent/'.length);
    if(action==='pair'){
      if(!allowRequest('stock-pair:'+(req.headers.get('CF-Connecting-IP')||'local'),10))throw new UpdateError('Aguarde um minuto antes de conectar novamente.',429);
      const data=await body(req);
      if(typeof data.code!=='string'||!/^[a-f0-9]{64}$/.test(data.code))throw new UpdateError('Código de conexão inválido.',401);
      const digest=await hash(data.code),token=random(),tokenHash=await hash(token),expires=Date.now()+8*3600_000;
      await mutate(db,state=>{
        if(!state.pair||state.pair.expires<=Date.now()||state.pair.hash!==digest)throw new UpdateError('Código inválido, expirado ou já utilizado.',401);
        if(activeStockJob(state.job))throw new UpdateError('Aguarde a consulta atual antes de trocar a conexão.',409);
        delete state.pair;
        state.agent={hash:tokenHash,expires,seen:Date.now(),paired:Date.now(),protocol:data.protocol===2?2:1};
      });
      return response({token,expiresAt:new Date(expires).toISOString()});
    }
    const token=req.headers.get('authorization')?.match(/^Bearer ([a-f0-9]{64})$/)?.[1];
    if(!token)throw new UpdateError('Conexão do Windows necessária.',401);
    const digest=await hash(token);
    if(action==='poll'){
      let {state}=await current(db);
      let agent=agentOf(state,digest);
      // O conector novo avisa que sabe fazer a MIGO na mesma tela; os antigos não recebem esse pedido.
      const pollData=await body(req).catch(()=>({} as Record<string,unknown>));
      const has=(feature:string)=>Array.isArray(pollData.features)&&pollData.features.includes(feature),migoReady=has('migo-post'),emailReady=has('email-files'),co11nReady=has('co11n'),extraReady=has('estorno'),login=has('auto-login');
      if(migoReady!==!!agent.migo||emailReady!==!!agent.email||co11nReady!==!!agent.co11n||extraReady!==!!agent.extra||login!==!!agent.login){await mutate(db,next=>{Object.assign(agentOf(next,digest),{migo:migoReady,email:emailReady,co11n:co11nReady,extra:extraReady,login});});({state}=await current(db));agent=agentOf(state,digest);}
      if(!scheduleDue(state)&&migoDue(state)){
        await startReports(db,MIGO_ROUND,digest,'migo',{post:!!state.migo?.post,coois});
        ({state}=await current(db));
        agent=agentOf(state,digest);
      }
      if(scheduleDue(state)){
        // A conexão autorizada que está batendo ponto pode receber o lote vencido.
        await startReports(db,['MB51',...UPDATER_DEPOTS],digest);
        ({state}=await current(db));
        agent=agentOf(state,digest);
      }
      if(heldReady(state)){await mutate(db,next=>{if(heldReady(next))startHeld(next);});({state}=await current(db));agent=agentOf(state,digest);}
      if(state.job?.status!=='queued'||!activeStockJob(state.job)){
        // Ninguém montou os e-mails do dia em um minuto: o Windows abre o portal no navegador, uma vez por rodada.
        // Só pela situação das OPs não abre: ela fica esperando a próxima aba.
        const request=roundRequest(state),due=!!request?.mail&&!sentToday(state)&&!request.openedAt&&!roundClaimed(request)&&Date.now()-Date.parse(request.at)>ROUND_OPEN_MS;
        const expired=!!state.round&&!request;
        // Com tudo concluído não há e-mail para montar: nem abre o site, nem acusa falha.
        const needed=(due||expired)&&!!(await mailLeft(db)).open,openPortal=due&&needed;
        if(due||expired||Date.now()-agent.seen>=30_000)await mutate(db,next=>{
          touchAgent(agentOf(next,digest));
          if(due&&next.round?.id===request!.id)next.round={...next.round,openedAt:nowText()};
          if(expired&&next.round&&!roundRequest(next)){
            if(needed&&next.round.mail&&next.email?.enabled)next.email={...next.email,last:{at:nowText(),status:'failed',message:'O portal não estava aberto com a senha de ADM neste computador, então os e-mails da rodada não foram montados.'}};
            delete next.round;
          }
        });
        return response({job:null,...(openPortal?{openPortal:true}:{})});
      }
      const claimed=await mutate(db,next=>{
        touchAgent(agentOf(next,digest));
        const job=next.job;
        if(job?.status!=='queued'||!activeStockJob(job))return null;
        next.job={...job,status:'running',agentHash:digest,updatedAt:nowText(),message:`Executando ${label(job.depot)} no Windows…`};
        return {id:job.id,depot:job.depot,plant:'BR02',...(job.orders?{orders:job.orders}:{}),...(job.migo?{migo:job.migo.map(({op,depot,skip})=>({op,depot,...(skip?{skip}:{})})),post:job.post===true}:{}),...(job.co11n?{co11n:{op:job.co11n.op},post:job.post===true}:{})};
      });
      if(claimed?.depot==='EMAIL')return response({job:await claimEmail(db,claimed.id,digest)});
      if(claimed?.depot==='INBOX'||claimed?.depot==='ESTORNO')return response({job:await claimExtra(db,claimed.id,digest)});
      return response({job:claimed});
    }
    const data=await body(req);
    if(action==='progress'||action==='fail'){
      const failed=await mutate(db,state=>{
        const job=runningJob(state,data.id,digest);
        if(job.status==='saving')throw new UpdateError('Os relatórios estão sendo gravados. Aguarde.',409);
        state.agent!.seen=Date.now();
        if(action==='fail'&&job.post&&data.started===true)state.migoHold={at:nowText(),message:cleanText(data.error||'O registro parou no meio.',300)};
        if(action==='fail')finishJob(state,job,'failed',cleanText(data.error||'A consulta não foi concluída no SAP.',500),undefined,true);
        else{
          job.message=cleanText(data.message||`Consultando ${label(job.depot)}…`,240);
          job.updatedAt=nowText();
        }
        return action==='fail'?job:null;
      });
      if(failed?.extra)await extraFailed(db,failed,cleanText(data.error||'O Windows não concluiu.',300),data.started===true);
      return response({ok:true});
    }
    if(action==='complete')return await completeJob(db,data,digest);
    throw new UpdateError('Rota não encontrada.',404);
  }catch(error){return response({error:(error as Error).message},error instanceof UpdateError?error.status:400);}
}

const migoSchema=schemaGate(db=>db.prepare('CREATE TABLE IF NOT EXISTS migo_simulations(id TEXT PRIMARY KEY NOT NULL,created_at TEXT NOT NULL,payload TEXT NOT NULL)').run());
/** Número do robô. Texto só chega quando o formato do SAP é ambíguo ("1.250"): aí fica sem número, sem chute. */
const num=(value:unknown)=>{
  if(typeof value==='number')return Number.isFinite(value)?value:null;
  const text=String(value??'').trim();
  if(/^\d+$/.test(text))return Number(text);
  if(/^\d{1,3}(\.\d{3})+,\d+$/.test(text))return Number(text.replace(/\./g,'').replace(',','.'));
  return null;
};
/** Teto de linhas por OP: só protege o banco; a lista da MIGO vai até a última linha. O conector antigo parava em 400. */
const MIGO_LINES=5000,OLD_MIGO_LINES=400;
/** Confere o que o Windows mandou: só OPs pedidas e textos curtos. */
export function migoResults(raw:unknown,orders:MigoOrder[],post=false):MigoResult[]{
  if(!Array.isArray(raw))throw new UpdateError('O Windows não enviou o resultado da simulação da MIGO.');
  const asked=new Map(orders.map(order=>[order.op,order]));
  return raw.slice(0,orders.length).map((entry:any)=>{
    const order=asked.get(String(entry?.op||''));
    if(!order)throw new UpdateError('A simulação da MIGO trouxe uma OP que não foi pedida.');
    const lines=(Array.isArray(entry.lines)?entry.lines:[]).slice(0,MIGO_LINES).map((line:any,index:number):MigoLine=>({
      line:Number.isInteger(line?.line)?line.line:index+1,material:cleanText(line?.material||'',40),description:cleanText(line?.description||'',120),
      proposed:num(line?.proposed),consumed:num(line?.consumed),unit:cleanText(line?.unit||'',8),depot:cleanText(line?.depot||order.depot,8),
      state:['ok','partial','deficit','error','held'].includes(line?.state)?line.state:'unknown',message:cleanText(line?.message||'',300),
    }));
    const document=/^\d{10}$/.test(String(entry?.document||''))?String(entry.document):'';
    let status:MigoResult['status']=['checked','empty','uncertain'].includes(entry?.status)?entry.status:'error';
    // Só conta como registrado com o documento do SAP e num pedido de registro.
    if(entry?.status==='posted')status=post&&document?'posted':'uncertain';
    // O conector novo diz se chegou ao fim; no antigo, 400 linhas é lista cortada.
    const cut=entry?.complete===undefined?lines.length>=OLD_MIGO_LINES:entry.complete!==true;
    return {op:order.op,depot:order.depot,bom:order.bom,status,...(cut?{cut}:{}),...(document?{document}:{}),message:cleanText(entry?.message||'',500),lines};
  });
}
/**
 * Deixa o BOM × OP igual ao que a MIGO mostrou em cada OP registrada: o que ela ainda pede
 * fica em falta (e perde o OK manual antigo); o que ela não pede mais ganha OK.
 * Roda antes da MB51 e dos depósitos. Uma leitura e uma gravação por BOM.
 */
export async function syncBomWithMigo(db:PortalDatabase,results:MigoResult[],orders:MigoOrder[],at:string){
  const byBom=new Map<string,MigoResult[]>();
  for(const result of results){
    const dataset=orders.find(order=>order.op===result.op)?.dataset;
    if(dataset&&['posted','checked','empty'].includes(result.status))byBom.set(dataset,[...(byBom.get(dataset)||[]),result]);
  }
  let ok=0,missing=0,waiting=0,finished=0;
  for(const [dataset,list] of byBom){
    const bom=await read(db,dataset);if(!bom)continue;
    const known=await listMigoOpen(db,dataset);
    const perOp=bom.rows.some(row=>Array.isArray(row.applicableOps));
    const consolidated=(op:string)=>consolidateBomRows(bom.rows.filter(row=>rowAppliesToOp(row,op)).map(row=>({...row,applicableOps:undefined})),[op]);
    const shared=perOp?null:consolidated(list[0].op);
    const done:string[]=[],reopened:string[]=[],saved:Record<string,Omit<MigoOpenOrder,'at'>>={};
    for(const result of list){
      // MIGO vazia só quer dizer "tudo consumido" se o robô já leu itens desta OP antes; senão a OP pode nem existir.
      if(result.status==='empty'&&!known[result.op])continue;
      const rows=shared||consolidated(result.op),inBom=new Set(rows.map(row=>opItemMaterialKey(row.material)));
      const items=new Map<string,MigoOpenItem>();
      for(const line of result.lines){
        // held = estornado por consumo extra: a BOM do site já está atendida, não é falta.
        if(line.state==='ok'||line.state==='held')continue;
        const key=opItemMaterialKey(line.material)||'linha '+line.line,before=items.get(key);
        const left=line.proposed==null||line.consumed==null?null:Math.max(0,Math.round((line.proposed-line.consumed)*1000)/1000);
        items.set(key,{material:line.material,description:line.description,unit:line.unit,depot:result.depot,
          missing:before?(before.missing==null||left==null?null:Math.round((before.missing+left)*1000)/1000):left,
          reason:line.state==='deficit'||line.state==='partial'?'Sem saldo':line.message||'Não consumido',inBom:inBom.has(key)});
      }
      saved[result.op]={...(result.document?{document:result.document}:{}),items:[...items.values()]};
      missing+=items.size;
      // Linha sem código de material ou lista cortada: não dá para afirmar o que está completo.
      const complete=!result.cut&&result.lines.every(line=>line.material);
      for(const row of rows){
        if(!String(row.unit??'').trim())continue;
        const key=manualCheckKey({...row,op:result.op});
        if(items.has(opItemMaterialKey(row.material)))reopened.push(key);else if(complete)done.push(key);
      }
    }
    await saveMigoOpen(db,dataset,saved,at);
    // Cor da OP: falta algo → Aguardando Warehouse (amarelo); a MIGO não pede mais nada → Concluída (verde).
    const {statuses}=await listOpStatuses(db,dataset);
    const yellow=Object.keys(saved).filter(op=>saved[op].items.length&&statuses[op]?.status!=='waiting');
    const green=list.filter(result=>saved[result.op]&&!saved[result.op].items.length&&statuses[result.op]?.status!=='complete'&&
      !result.cut&&result.lines.every(line=>line.material)&&(result.status==='empty'||result.lines.length)).map(result=>result.op);
    if(yellow.length)await updateOpStatuses(db,dataset,yellow,'waiting');
    if(green.length)await updateOpStatuses(db,dataset,green,'complete');
    waiting+=yellow.length;finished+=green.length;
    if(reopened.length)await updateManualChecks(db,dataset,reopened,false);
    for(let i=0;i<done.length;i+=5000)await updateManualChecks(db,dataset,done.slice(i,i+5000),true);
    ok+=done.length;
  }
  return {ok,missing,waiting,finished};
}
/** Queda da conexão avisada pelo robô, com a OP e o passo em que ele estava. */
function dropOf(rows:unknown,at:string,name?:(row:any)=>string):SapDrop|null{
  const row=(Array.isArray(rows)?rows:[]).find(entry=>entry?.lost===true);
  return row?{at,op:cleanText(name?name(row):row.op||'',40),step:cleanText(row.step||'',80),...(row.status==='uncertain'?{uncertain:true}:{})}:null;
}
function dropText(drop:SapDrop,resume:boolean,left:number,login:boolean){
  const text=` A conexão com o SAP caiu na OP ${drop.op}, no passo "${drop.step}"; nada foi registrado nela.`;
  if(resume)return text+(left?` O robô entra de novo e continua: faltam ${left} OPs.`:' Caiu duas vezes nela, então o robô não tenta de novo nesta rodada.');
  return text+(login?' Caiu vezes demais nesta rodada; o robô parou.':' Abra o SAP e mande registrar de novo. Para ele voltar sozinho, salve o login em Configurar-Automatico.cmd e marque “Abrir o SAP e entrar sozinho” na janela do robô.');
}
async function completeMigo(db:PortalDatabase,job:StockJob,data:{id?:unknown;rows?:unknown},digest:string){
  const post=job.post===true,results=migoResults(data.rows,job.migo||[],post);
  await migoSchema.write(db);
  const createdAt=nowText();
  // O resultado é gravado antes de qualquer marcação: é a prova do que o SAP registrou.
  await db.prepare('INSERT OR REPLACE INTO migo_simulations(id,created_at,payload) VALUES(?,?,?)').bind(job.id,createdAt,JSON.stringify({id:job.id,createdAt,post,results})).run();
  // Simulações: as últimas 48. Rodadas com registro: as últimas 1.000.
  await db.prepare("DELETE FROM migo_simulations WHERE id NOT IN (SELECT id FROM migo_simulations WHERE payload NOT LIKE '%\"post\":true%' ORDER BY created_at DESC LIMIT 48) AND id NOT IN (SELECT id FROM migo_simulations WHERE payload LIKE '%\"post\":true%' ORDER BY created_at DESC LIMIT 1000)").run();
  const posted=results.filter(result=>result.status==='posted'),uncertain=results.find(result=>result.status==='uncertain');
  let marks='';
  if(post)try{await ensureSchema(db);const synced=await syncBomWithMigo(db,results,job.migo||[],createdAt);marks=` BOM × OP atualizado: ${synced.missing} em falta, ${synced.ok} com OK${synced.waiting?`, ${synced.waiting} OPs em amarelo`:''}${synced.finished?`, ${synced.finished} OPs em verde`:''}.`;}
  catch(error){marks=' O BOM × OP não foi atualizado: '+cleanText((error as Error).message,120);}
  // Rodada cortada pelo tempo: o que sobrou entra na frente da MB51, sem ninguém clicar.
  const stopped=(data.rows as any[]).some(entry=>entry?.halted===true),visited=new Set(results.map(result=>result.op));
  const rest=(job.migo||[]).filter(order=>!visited.has(order.op));
  // A conexão do SAP caiu antes do Registrar: nada foi gravado nessa OP. O robô entra de novo e segue; a OP
  // que derrubou volta no fim da fila, uma vez só. Caiu com o Registrar enviado: aí é sem confirmação, e trava.
  const drop=dropOf(data.rows,createdAt),drops={...job.drops};
  if(drop)drops[drop.op]=(drops[drop.op]||0)+1;
  const again=drop&&drops[drop.op]<2?(job.migo||[]).filter(order=>order.op===drop.op):[];
  const login=!!(await current(db)).state.agent?.login,falls=Object.values(drops).reduce((sum,count)=>sum+count,0);
  const resume=!!drop&&!uncertain&&login&&falls<MAX_DROPS,halted=stopped&&!resume;
  const left=halted||uncertain||!results.length?[]:[...rest,...(resume?again:[])];
  const lines=results.reduce((sum,result)=>sum+result.lines.length,0);
  const missing=results.reduce((sum,result)=>sum+result.lines.filter(line=>line.state==='deficit'||line.state==='partial').length,0);
  await mutate(db,next=>{
    const active=runningJob(next,data.id,digest);
    if(posted.length&&!next.migoProvenAt)next.migoProvenAt=createdAt;
    // OP trazida pela linha ou pela quantidade escolhida e vazia (ou com erro) na MIGO: não ocupa a vez das outras, tenta de novo em 24 horas.
    const skip=Object.fromEntries(Object.entries(next.line?.skip||{}).filter(([,when])=>Date.now()-Date.parse(when)<RETRY_MS));
    for(const result of results){
      const order=job.migo?.find(entry=>entry.op===result.op);
      if(result.status==='empty'&&(order?.line||order?.extra)||result.status==='error'&&order?.extra&&!stopped)skip[result.op]=createdAt;
    }
    if(next.line||Object.keys(skip).length)next.line={enabled:false,...next.line,skip};
    // Parou ou ficou sem confirmação: as outras partes da rodada também não registram nada.
    if(halted||uncertain)next.queue=(next.queue||[]).filter(entry=>entry.depot!=='MIGO');
    if(uncertain)next.migoHold={at:createdAt,message:cleanText(`OP ${uncertain.op}: ${uncertain.message}`,300)};
    if(drop)next.drops=[drop,...(next.drops||[])].slice(0,20);
    if(left.length)next.queue=[{id:crypto.randomUUID(),depot:'MIGO',status:'queued',createdAt:createdAt,updatedAt:createdAt,message:drop?`A conexão com o SAP caiu. Entrando de novo para continuar: faltam ${left.length} OPs…`:`Continuando a MIGO: faltam ${left.length} OPs…`,version:'seed',migo:left,post,...(Object.keys(drops).length?{drops}:{})},...(next.queue||[])];
    finishJob(next,active,'complete',post?`MIGO: ${posted.length} de ${results.length} OPs registradas, ${missing} itens com falta.${marks}${uncertain?' Uma OP ficou sem confirmação.':drop?dropText(drop,resume,left.length,login):halted?' O robô parou antes do fim; veja a última OP.':''}`
      :`Simulação da MIGO: ${results.length} OPs, ${lines} linhas, ${missing} com falta. Nada foi registrado.${drop?dropText(drop,resume,left.length,login):''}`,lines);
    next.agent!.seen=Date.now();
  });
  return response({ok:true,rows:lines,updatedAt:createdAt});
}
export async function latestMigoSimulation(db:PortalDatabase){
  await migoSchema.read(db);
  const row=await db.prepare('SELECT payload FROM migo_simulations ORDER BY created_at DESC LIMIT 1').first<{payload:string}>().catch(()=>null);
  return row?JSON.parse(row.payload):null;
}
/**
 * A MB51 da rodada traz só as OPs em andamento. As OPs que já saíram da consulta
 * (concluídas) mantêm a última leitura: um lançamento não muda, e sem ela o
 * BOM × OP e o CHECK BOMS mostrariam consumo zero.
 */
const MB51_KEEP=30_000;
async function saveMb51WithHistory(db:PortalDatabase,rows:ReturnType<typeof sapMb51Rows>,job:StockJob,old:Awaited<ReturnType<typeof read>>){
  const asked=new Set(job.orders!.map(orderKey)),carried=new Map<string,typeof rows>();
  if(old?.rows?.length&&rows.length<MB51_KEEP){
    const known=new Set((await list(db)).flatMap((bom:any)=>String(bom.id).startsWith('consumo:')&&Array.isArray(bom.ops)?bom.ops.map(orderKey):[]));
    for(const row of old.rows){const op=orderKey(row.Ordem);if(known.has(op)&&!asked.has(op))carried.set(op,[...(carried.get(op)||[]),row]);}
  }
  const kept=[...rows],orders=[...job.orders!];
  for(const op of [...carried.keys()].sort().reverse()){
    const extra=carried.get(op)!;
    if(kept.length+extra.length>MB51_KEEP)break;
    kept.push(...extra);orders.push(op);
  }
  return saveSapMb51(db,kept,orders,job.id,job.version);
}
async function completeCo11n(db:PortalDatabase,job:StockJob,data:{id?:unknown;rows?:unknown},digest:string){
  const result=co11nResult(data.rows,job);
  // Gravado antes de tudo: é a prova do que o SAP respondeu.
  await saveCo11n(db,result);
  await mutate(db,next=>{
    const active=runningJob(next,data.id,digest);
    if(result.status==='uncertain')next.migoHold={at:result.createdAt,message:cleanText(`CO11N da OP ${result.op}: ${result.message}`,300)};
    finishJob(next,active,'complete',cleanText(result.status==='posted'?`CO11N: OP ${result.op} apontada. ${result.message}`:result.status==='ready'?`CO11N: OP ${result.op} conferida, nada foi gravado.`:`CO11N: OP ${result.op} não foi apontada. ${result.message}`,400),1);
    next.agent!.seen=Date.now();
  });
  return response({ok:true,rows:1,updatedAt:result.createdAt});
}
/** Um apontamento por vez. Registrar exige a conferência da mesma OP nas últimas 24 horas. */
async function startCo11n(db:PortalDatabase,op:unknown,post:boolean){
  if(typeof op!=='string'||!/^\d{8,16}$/.test(op))throw new UpdateError('Informe o número completo da OP.');
  await ensureSchema(db);
  const bom=(await list(db)).find((entry:any)=>String(entry.id).startsWith('consumo:')&&Array.isArray(entry.ops)&&entry.ops.includes(op)) as any;
  if(!bom)throw new UpdateError(`A OP ${op} não está em nenhuma BOM do site.`);
  const {last,posted}=await latestCo11n(db,op);
  if(posted)throw new UpdateError(`A OP ${op} já foi apontada pelo robô em ${new Date(posted.createdAt).toLocaleString('pt-BR',{timeZone:'America/Sao_Paulo'})}.`,409);
  if(post&&(last?.status!=='ready'||Date.now()-Date.parse(last.createdAt)>24*3600_000))throw new UpdateError('Confira esta OP na CO11N antes de registrar.',409);
  return mutate(db,state=>{
    if(!publicState(state).connected)throw new UpdateError('Conecte o Windows com o SAP aberto antes de apontar.',409);
    if(!state.agent?.co11n)throw new UpdateError('Baixe o conector Windows atual para usar a CO11N.',409);
    if(activeStockJob(state.job))throw new UpdateError('Já existe uma consulta em andamento. Aguarde a conclusão.',409);
    const hold=holdOf(state);
    if(post&&hold)throw new UpdateError('Há um registro sem confirmação. Confira no SAP e libere antes. '+hold.message,409);
    state.job={id:crypto.randomUUID(),depot:'CO11N',status:'queued',createdAt:nowText(),updatedAt:nowText(),version:'seed',post,co11n:{op,bom:cleanText(`${bom.name} ${bom.revision}`,80)},
      message:`Aguardando o Windows ${post?'apontar':'conferir'} a OP ${op} na CO11N…`};
    state.queue=[];
    return publicState(state);
  });
}
async function completeJob(db:PortalDatabase,data:{id?:unknown;rows?:unknown},digest:string){
  const {state}=await current(db);
  agentOf(state,digest);
  const previous=state.activity?.find(job=>job.id===data.id)||state.job;
  if(previous&&previous.id===data.id&&previous.agentHash===digest&&previous.status==='complete')return response({ok:true,rows:previous.rows});
  const job=runningJob(state,data.id,digest);
  if(job.status==='saving')throw new UpdateError('Os relatórios estão sendo gravados. Aguarde.',409);
  const report=job.depot;
  if(report==='MIGO')return completeMigo(db,job,data,digest);
  if(report==='EMAIL')return completeEmail(db,job,data,digest);
  if(report==='CO11N')return completeCo11n(db,job,data,digest);
  if(report==='INBOX')return completeInbox(db,job,data,digest);
  if(report==='ESTORNO')return completeReversal(db,job,data,digest);
  const rows=report==='SAP'?[]:report==='MB51'?sapMb51Rows(data.rows,job.orders||[]):stockUpdaterRows(data.rows,report);
  await mutate(db,next=>{
    const active=runningJob(next,data.id,digest);
    if(active.status!=='running')throw new UpdateError('Os relatórios estão sendo gravados. Aguarde.',409);
    active.status='saving';
    active.message='Conferindo e salvando o relatório…';
    active.updatedAt=nowText();
  });
  try{
    let updatedAt=nowText();
    if(report!=='SAP'){
      await ensureSchema(db);
      const old=await read(db,datasetId(report));
      const saved=old?.stockJobId===job.id?old:report==='MB51'
        ?await saveMb51WithHistory(db,rows,job,old)
        :await save(db,{id:report,name:stockModule(report)!.name,revision:'',source:`SAP · MB52 · BR02 · depósito ${report}`,version:job.version,stockOrigin:'sap-agent',stockJobId:job.id,received:true,rows});
      updatedAt=saved.updatedAt||updatedAt;
    }
    await mutate(db,next=>{
      const active=runningJob(next,data.id,digest);
      if(report==='MB51'){const orders=active.orders||[],asked=new Set(orders);next.mb51Read={at:updatedAt,orders};next.recheck=next.recheck?.filter(op=>!asked.has(op));}
      finishJob(next,active,'complete',report==='SAP'?'Sessão SAP disponível.':`${rows.length.toLocaleString('pt-BR')} linhas de ${report} gravadas no portal.`,rows.length);
      next.agent!.seen=Date.now();
    });
    return response({ok:true,rows:rows.length,updatedAt});
  }catch(error){
    await mutate(db,next=>{
      if(next.job?.id===job.id&&next.job.status==='saving')finishJob(next,next.job,'failed',cleanText((error as Error).message,500),undefined,true);
    }).catch(()=>{});
    throw error;
  }
}

/** Resultados de registro desde o começo da rodada (ela pode ter sido dividida em partes); sem data, a última. */
async function postedRound(db:PortalDatabase,since?:string):Promise<MigoResult[]>{
  await migoSchema.read(db);
  const query="SELECT payload FROM migo_simulations WHERE payload LIKE '%\"post\":true%'";
  const statement=since?db.prepare(query+' AND created_at>=? ORDER BY created_at').bind(since):db.prepare(query+' ORDER BY created_at DESC LIMIT 1');
  const rows=await statement.all<{payload:string}>().catch(()=>({results:[] as {payload:string}[]}));
  const byOp=new Map<string,MigoResult>();
  for(const row of rows.results)for(const result of JSON.parse(row.payload).results as MigoResult[])byOp.set(result.op,result);
  return [...byOp.values()];
}
const NO_EMAIL='Nenhuma BOM tem OP marcada como Aguardando Warehouse ou Concluída.';
const names=(values:string[])=>values.length>4?`${values.slice(0,4).join(', ')} e mais ${values.length-4}`:values.join(', ');
/** Resumo da rodada para a tela: o que saiu e o que não foi montado. */
function emailSummary(run:NonNullable<EmailSettings['run']>){
  return [run.sent.length?`${run.sent.length===1?'1 e-mail enviado':run.sent.length+' e-mails enviados'} (${names(run.sent)}).`:'',run.failed.length?`Não montado: ${names(run.failed)}.`:'',run.empty?.length?`Sem OP em Aguardando Warehouse ou Concluída: ${names(run.empty)}.`:'',run.finished?.length?`Todas as OPs concluídas, sem e-mail: ${names(run.finished)}.`:''].filter(Boolean).join(' ');
}
/** Entrega ao Windows o e-mail que o portal montou. */
async function claimEmail(db:PortalDatabase,id:string,digest:string){
  try{
    const {state}=await current(db),job=runningJob(state,id,digest),parcel=job.email?.mail?await readParcel(db,job.email.mail):null;
    if(!parcel)throw Error('o conteúdo não está mais guardado.');
    if(!job.email!.test&&!state.email?.enabled)throw Error('o e-mail automático foi desligado antes do envio.');
    return {id,depot:'EMAIL',plant:'BR02',email:{self:job.email!.test===true,...parcel}};
  }catch(error){
    await mutate(db,next=>{if(next.job?.id===id&&next.job.agentHash===digest&&next.job.status==='running')finishJob(next,next.job,'failed','O e-mail não foi enviado: '+cleanText((error as Error).message,300));});
    return null;
  }
}
async function completeEmail(db:PortalDatabase,job:StockJob,data:{id?:unknown;rows?:unknown},digest:string){
  const note=cleanText(Array.isArray(data.rows)?(data.rows[0] as {note?:unknown}|undefined)?.note:'',240),test=job.email?.test===true,updatedAt=nowText();
  await mutate(db,next=>{
    const active=runningJob(next,data.id,digest),people=(next.email?.to.length||0)+(next.email?.cc.length||0),{dataset,name}=active.email||{};
    const message=(test?'E-mail de teste enviado para o seu próprio Outlook.':`E-mail da ${name} enviado para ${people} ${people===1?'pessoa':'pessoas'}.`)+(note?' '+note:'');
    if(!test&&next.email&&dataset){
      const run={failed:[],...next.email.run,sent:[...(next.email.run?.sent||[]),name||dataset]};
      next.email={...next.email,run,last:{at:updatedAt,status:'sent',message:emailSummary(run)+(note?' '+note:'')}};
    }
    finishJob(next,active,'complete',message);
    next.agent!.seen=Date.now();
  });
  if(job.email?.mail)await dropParcel(db,job.email.mail);
  return response({ok:true,rows:1,updatedAt});
}
const EXTRA_FRESH_MS=3*3600_000;
const MAX_RECHECK=80,MAX_FILES=6,MAX_HTML=2_000_000,MAX_FILE=6_000_000;
/** Só os arquivos que o e-mail do BOM × OP gera: gráficos PNG no corpo e a planilha. */
function emailFiles(value:unknown):EmailParcel['files']{
  if(!Array.isArray(value)||value.length>MAX_FILES)throw new UpdateError('Anexos do e-mail inválidos.');
  return value.map(file=>{
    const {name,data,cid}=(file||{}) as Record<string,unknown>;
    if(typeof name!=='string'||name.length>160||/[\\/:*?"<>|\u0000-\u001f]/.test(name)||!/\.(png|xlsx)$/i.test(name))throw new UpdateError('Nome de anexo inválido.');
    if(typeof data!=='string'||!data||data.length>MAX_FILE||!/^[A-Za-z0-9+/]+={0,2}$/.test(data))throw new UpdateError('Conteúdo de anexo inválido.');
    if(!(name.toLowerCase().endsWith('.png')?data.startsWith('iVBORw0KGgo'):data.startsWith('UEsDB')))throw new UpdateError('O conteúdo do anexo não corresponde ao tipo.');
    if(cid!==undefined&&(typeof cid!=='string'||!/^[a-z0-9@._-]{1,80}$/i.test(cid)))throw new UpdateError('Imagem do e-mail inválida.');
    return {name,data,...(cid?{cid:cid as string}:{})};
  });
}
/** OPs registradas desde o último envio (ou nas últimas 24 horas): a BOM que terminou ontem ainda sai no e-mail de hoje. */
async function postedLately(db:PortalDatabase,email?:EmailSettings){
  const yesterday=new Date(Date.now()-24*3600_000).toISOString(),since=[email?.sentAt||yesterday,yesterday].sort()[0];
  return (await postedRound(db,since)).filter(result=>result.status==='posted').map(result=>result.op);
}
/** A lista "Em produção" da tela e as BOMs que servem para a prévia. */
async function emailLists(db:PortalDatabase){
  const {email}=(await current(db)).state,{day}=brazilClock(),roster=await bomRoster(db,new Set(await postedLately(db,email)));
  return {
    boms:roster.filter(showsEmail).map(({dataset,name})=>({dataset,name})),
    production:roster.map((bom):EmailBomStatus=>({dataset:bom.dataset,name:bom.name,on:inProduction(bom,email?.production),ops:bom.ops.length,waiting:bom.waiting,complete:bom.complete,sent:email?.days?.[bom.dataset]===day})),
  };
}
/** O que a situação automática precisa saber antes de tirar o verde de uma OP. */
export async function reopenRule(db:PortalDatabase,dataset:string):Promise<ReopenRule>{
  const {state}=await current(db),bom=(await bomRoster(db,new Set(await postedLately(db,state.email)))).find(entry=>entry.dataset===dataset);
  return {production:!!bom&&inProduction(bom,state.email?.production),read:state.mb51Read,file:state.mb51File};
}
/** OPs verdes que a próxima MB51 do robô relê, para a cor sair de uma leitura nova. */
export async function askRecheck(db:PortalDatabase,ops:string[]){
  const known=new Set((await current(db)).state.recheck||[]);
  if(known.size>=MAX_RECHECK||ops.every(op=>known.has(op)))return;
  await mutate(db,state=>{state.recheck=[...new Set([...(state.recheck||[]),...ops])].slice(0,MAX_RECHECK);});
}
/** "Conferir todas as OPs agora": a mesma conta do fim da rodada, com os dados que o site já tem. */
async function statusNow(db:PortalDatabase){
  return mutate(db,state=>{
    if(roundRequest(state))throw new UpdateError('As OPs já estão sendo conferidas.',409);
    state.round={id:crypto.randomUUID(),at:nowText(),mail:false,only:true,done:[]};
    return publicState(state);
  });
}
/** Último resultado de cada OP nas rodadas que registraram no SAP. O banco resume; as linhas da MIGO não viajam. */
async function lastResults(db:PortalDatabase):Promise<Map<string,OrderLast>>{
  await migoSchema.read(db);
  const since=new Date(Date.now()-30*24*3600_000).toISOString();
  const rows=await db.prepare(`SELECT MAX(m.created_at) at,json_extract(r.value,'$.op') op,json_extract(r.value,'$.status') status,json_extract(r.value,'$.message') message,json_extract(r.value,'$.document') document
    FROM migo_simulations m,json_each(m.payload,'$.results') r WHERE m.payload LIKE '%"post":true%' AND m.created_at>=? GROUP BY json_extract(r.value,'$.op')`).bind(since).all<OrderLast&{op:string}>().catch(()=>({results:[] as (OrderLast&{op:string})[]}));
  return new Map(rows.results.map(({op,at,status,message,document})=>[String(op),{at,status,message:cleanText(message||'',200),...(document?{document}:{})}]));
}
/** MB51 enviada na tela: guarda compactada e anota de quais OPs ela é a leitura mais nova. A do robô não muda. */
async function keepMb51File(db:PortalDatabase,data:Record<string,unknown>){
  const {at,parts,rows,version}=data,time=typeof at==='string'?Date.parse(at):NaN;
  if(!Number.isFinite(time)||time<Date.parse('2020-01-01'))throw new UpdateError('Não sei de quando é esta MB51. Exporte de novo do SAP.');
  if(!Array.isArray(parts)||!parts.length||parts.length>FILE_MAX_PARTS||parts.some(part=>typeof part!=='string'||!part||part.length>FILE_PART||!/^[A-Za-z0-9+/]+={0,2}$/.test(part)))throw new UpdateError('A MB51 chegou incompleta. Envie de novo.');
  if(!Number.isInteger(rows)||(rows as number)<1||(rows as number)>FILE_MAX_ROWS||typeof version!=='string')throw new UpdateError('A MB51 chegou incompleta. Envie de novo.');
  await ensureSchema(db);
  const known=new Set((await list(db)).flatMap((bom:any)=>bom.version!=='seed'&&Array.isArray(bom.ops)?bom.ops.map(orderKey):[]));
  const orders=[...new Set((Array.isArray(data.orders)?data.orders:[]).map(String))].filter(op=>known.has(op));
  // Relógio do computador adiantado não pode deixar a leitura no futuro.
  const readAt=new Date(Math.min(time,Date.now())).toISOString(),last=(await current(db)).state.mb51File;
  await saveMb51File(db,parts as string[],last&&last.at>readAt?last.at:readAt,rows as number,version);
  const asked=new Set(orders);
  await mutate(db,state=>{state.mb51File={at:readAt,orders};state.recheck=state.recheck?.filter(op=>!asked.has(op));});
  return {ok:true,readAt,orders:orders.length};
}
/** MB52 enviada na tela: cada depósito do arquivo substitui o saldo anterior e passa a valer no lugar da planilha. */
async function keepMb52File(db:PortalDatabase,data:Record<string,unknown>){
  const time=typeof data.at==='string'?Date.parse(data.at):NaN,balances=data.balances;
  if(!Number.isFinite(time)||time<Date.parse('2020-01-01'))throw new UpdateError('Não sei de quando é esta MB52. Exporte de novo do SAP.');
  if(!Array.isArray(balances)||!balances.length||balances.length>UPDATER_DEPOTS.length)throw new UpdateError('A MB52 chegou incompleta. Envie de novo.');
  await ensureSchema(db);
  if(activeStockJob((await current(db)).state.job))throw new UpdateError('O robô está atualizando agora. Espere terminar e envie de novo.',409);
  const readAt=new Date(Math.min(time,Date.now())).toISOString(),warn:string[]=[],next:{depot:UpdaterDepot;rows:Row[];old:Awaited<ReturnType<typeof read>>}[]=[];
  // Confere tudo antes de gravar: um depósito com erro não deixa os outros pela metade.
  for(const entry of balances){
    const depot:unknown=entry?.depot;
    if(!updaterDepot(depot)||next.some(other=>other.depot===depot))throw new UpdateError('Depósito inválido na MB52.');
    let rows:Row[];
    try{rows=stockUpdaterRows(entry.rows,depot);}catch(error){throw new UpdateError(`Depósito ${depot}: ${(error as Error).message}`);}
    const saved=await read(db,depot),old=saved?.stockOrigin==='sap-agent'?saved:null,before=old?.readAt||old?.updatedAt||'';
    if(old&&before>readAt)warn.push(`Depósito ${depot}: este arquivo é de ${brazilTime(readAt)}, mais antigo que o saldo atual, de ${brazilTime(before)}.`);
    if(old&&rows.length<old.rows.length*.7)warn.push(`Depósito ${depot}: o arquivo tem ${rows.length} materiais e o saldo atual tem ${old.rows.length}. Pode ser uma exportação filtrada.`);
    next.push({depot,rows,old:saved});
  }
  if(warn.length&&data.confirmed!==true)return {confirm:warn};
  const saved:{depot:string;rows:number;before:number|null}[]=[];
  for(const {depot,rows,old} of next){
    const id=crypto.randomUUID();
    await save(db,{id:depot,name:stockModule(depot)!.name,revision:'',source:`MB52 enviada em arquivo · BR02 · depósito ${depot}`,version:old?.version||'seed',stockOrigin:'sap-agent',stockJobId:id,received:true,readAt,rows});
    saved.push({depot,rows:rows.length,before:old?.stockOrigin==='sap-agent'?old.rows.length:null});
    const done:StockJob={id,depot,status:'complete',createdAt:nowText(),updatedAt:nowText(),version:'',rows:rows.length,message:`${rows.length.toLocaleString('pt-BR')} linhas de ${depot} recebidas em arquivo.`};
    await mutate(db,state=>{state.activity=[done,...(state.activity||[])].slice(0,20);state.reports={...state.reports,[depot]:summary(done)};});
  }
  return {saved,readAt};
}
const brazilTime=(at:string)=>new Date(at).toLocaleString('pt-BR',{timeZone:'America/Sao_Paulo',dateStyle:'short',timeStyle:'short'});
/** Feitas à mão que nenhuma MB51 releu depois; com a leitura nova, quem decide é o consumo real. Uma semana é o teto. */
function waitingRead(state:State):Record<string,string>{
  const reads=[state.mb51Read,state.mb51File].flatMap(read=>read?[{at:read.at,orders:new Set(read.orders)}]:[]);
  return Object.fromEntries(Object.entries(state.migoDone||{}).filter(([op,at])=>Date.now()-Date.parse(at)<7*DROP_DAY&&!reads.some(read=>read.at>at&&read.orders.has(op))));
}
/** Fila da MIGO guiada: a mesma do robô, sem a espera de 24 horas, que é só para ele não repetir erro. */
async function guideQueue(db:PortalDatabase){
  const {state}=await current(db),plan=await migoOrders(db,{line:state.line?.enabled?await readLineOrders(db):null,scope:state.migoScope,reopened:state.migoReopened}),done=waitingRead(state);
  return {orders:plan.orders.map(({op,depot,bom,dataset})=>({op,depot,bom,dataset})),done:Object.entries(done).map(([op,at])=>({op,at})).sort((a,b)=>b.at.localeCompare(a.at))};
}
/** Conferência das OPs: a COOIS contra as BOMs do site, e por que cada OP entra ou não na próxima MIGO. */
async function auditOps(db:PortalDatabase,coois?:CooisReader,since=''){
  const {state}=await current(db),{line,migoScope:scope}=state,trace=new Map<string,OrderTrace>();
  await migoOrders(db,{line:line?.enabled?await readLineOrders(db):null,skip:line?.skip,scope,reopened:state.migoReopened,trace});
  const boms=((await list(db)) as any[]).filter(bom=>bom.version!=='seed'&&String(bom.id).startsWith('consumo:')).map((bom):AuditBom=>({dataset:bom.id,name:cleanText(bom.name||'',80),revision:cleanText(bom.revision||'',80),ops:(bom.ops||[]).map(String)}));
  let sap=new Map<string,CooisOrderInfo>(),error='',lines=0;
  try{if(!coois)throw Error('A leitura da COOIS não está disponível.');const rows=await cooisRows(await coois());sap=cooisOrders(rows);for(const order of sap.values())lines+=order.copies;if(!sap.size)error='A aba COOIS está sem ordens.';}
  catch(e){error=cleanText((e as Error).message,200);}
  const last=await lastResults(db),open=new Map<string,number>();
  for(const bom of boms)for(const [op,entry] of Object.entries(await listMigoOpen(db,bom.dataset).catch(()=>({} as Awaited<ReturnType<typeof listMigoOpen>>))))open.set(op,entry.items.length);
  const orders=[...trace.values()].map((entry):AuditOrder=>({...entry,...(sap.get(entry.op)?.closed?{closed:sap.get(entry.op)!.status}:{}),...(last.has(entry.op)?{last:last.get(entry.op)}:{}),...(open.get(entry.op)?{missing:open.get(entry.op)}:{})})).sort((a,b)=>a.op.localeCompare(b.op));
  return {at:nowText(),coois:{error,lines,orders:sap.size},...(error?{boms:[],loose:[]}:compareBoms(boms,sap,since)),orders};
}
/** Marca ou desmarca uma BOM como em produção: vale para o e-mail e para o robô poder tirar o verde de uma OP. */
async function setProduction(db:PortalDatabase,data:Record<string,unknown>){
  if(typeof data.on!=='boolean')throw new UpdateError('Escolha se a BOM está em produção.');
  const on=data.on,known=(await bomRoster(db)).map(bom=>bom.dataset),dataset=known.find(id=>id===data.dataset);
  if(!dataset)throw new UpdateError('Esta BOM não está mais cadastrada. Atualize a página.',404);
  return mutate(db,state=>{
    const email:EmailSettings=state.email||{enabled:false,to:[],cc:[]};
    // BOM apagada do site sai da lista junto.
    const production=Object.fromEntries(Object.entries({...email.production,[dataset]:on}).filter(([id])=>known.includes(id)));
    state.email={...email,production};
    return publicState(state);
  });
}
/** BOMs em produção sem o e-mail de hoje: as que ainda têm OP em aberto e as que já concluíram tudo. */
async function mailLeft(db:PortalDatabase){
  const left=(await emailLists(db)).production.filter(bom=>bom.on&&!bom.sent&&bom.ops),open=left.filter(bom=>!allComplete(bom)).length;
  return {open,finished:left.length-open};
}
/** "Enviar os que faltam hoje": pede ao portal só os e-mails, com os dados que o site já tem. */
async function emailNow(db:PortalDatabase){
  // A rodada confere as OPs antes de montar: BOM sem OP marcada também entra.
  if(!(await mailLeft(db)).open)throw new UpdateError('Não falta nenhum e-mail hoje para as BOMs em produção.',409);
  return mutate(db,state=>{
    if(!state.email?.enabled||!state.email.to.length)throw new UpdateError('Ligue o e-mail automático antes de enviar.',409);
    if(!state.agent?.email)throw new UpdateError('Baixe o conector Windows atual para enviar e-mail pelo Outlook.',409);
    if(!publicState(state).connected)throw new UpdateError('Conecte o Windows antes de enviar.',409);
    if(activeStockJob(state.job))throw new UpdateError('O robô está trabalhando agora. Espere terminar e tente de novo.',409);
    if(roundRequest(state))throw new UpdateError('Os e-mails já estão sendo montados.',409);
    startHeld(state);
    return publicState(state);
  });
}
/** A MB51 enviada em arquivo já foi conferida: manda o e-mail do dia agora ou diz o que ele espera. Cada BOM continua com um por dia. */
async function emailAfterFile(db:PortalDatabase):Promise<{mail:FileMail;hour:number}>{
  const left=await mailLeft(db);
  return mutate(db,state=>{
    const answer=(mail:FileMail)=>({mail,hour:state.email?.hour??EMAIL_HOUR});
    if(!state.email?.enabled||!state.email.to.length)return answer('off');
    if(!left.open)return answer(left.finished?'finished':'sent');
    state.emailWait=nowText();
    if(!publicState(state).connected)return answer('offline');
    if(!state.agent?.email)return answer('old');
    if(!emailHour(state))return answer('hour');
    if(!heldReady(state))return answer('busy');
    startHeld(state);
    return answer('started');
  });
}
/** O portal reserva a rodada: duas abas abertas não fazem o mesmo trabalho. */
async function claimRound(db:PortalDatabase,data:Record<string,unknown>){
  const tab=String(data.tab||'');
  if(!/^[a-f0-9-]{36}$/.test(tab))throw new UpdateError('Aba inválida.');
  const taken=await mutate(db,state=>{
    const request=roundRequest(state);
    if(!request||request.id!==data.id)throw new UpdateError('Esta rodada já terminou.',409);
    if(roundClaimed(request)&&request.tab!==tab)throw new UpdateError('Outra aba já está cuidando desta rodada.',409);
    state.round={...request,tab,claimedAt:nowText()};
    return {mail:request.mail&&!!state.email?.enabled,done:request.done,email:state.email,extra:!request.only&&!!state.extra?.enabled&&!!state.agent?.extra};
  });
  const posted=await postedLately(db,taken.email),{day}=brazilClock();
  // Em produção entra sempre no e-mail. As outras só têm a situação das OPs relida.
  const boms=(await bomRoster(db,new Set(posted))).map(bom=>({...bom,on:inProduction(bom,taken.email?.production)})).filter(bom=>bom.ops.length&&(bom.live||bom.on));
  const everyBom=taken.extra?((await list(db)) as any[]).filter(bom=>bom.version!=='seed'&&String(bom.id).startsWith('consumo:')&&Array.isArray(bom.ops)&&bom.ops.length).map(bom=>({dataset:bom.id as string,name:cleanText(`${bom.name} ${bom.revision}`,80)})):[];
  return {extra:everyBom,mail:taken.mail,posted,to:taken.email?.to||[],cc:taken.email?.cc||[],
    // sent = não montar: já saiu hoje ou está fora de produção. Assim a aba na versão anterior também respeita a escolha.
    boms:boms.map(({dataset,name,on})=>({dataset,name,sent:taken.mail&&!on||taken.done.includes(dataset)||taken.email?.days?.[dataset]===day}))};
}
async function queueEmail(db:PortalDatabase,data:Record<string,unknown>){
  const test=data.test===true,subject=cleanText(data.subject,200),html=data.html,files=emailFiles(data.files);
  if(!subject||typeof html!=='string'||!html||html.length>MAX_HTML)throw new UpdateError('O e-mail está vazio ou grande demais.');
  const {state}=await current(db),settings=state.email,bom=(await bomRoster(db)).find(entry=>entry.dataset===data.dataset);
  if(!bom||!showsEmail(bom))throw new UpdateError(NO_EMAIL,409);
  // A última OP pode ter concluído nesta mesma rodada: aqui só barra o que está fora de produção.
  if(!test&&!inProduction({...bom,live:true},settings?.production))throw new UpdateError('Esta BOM não está marcada como em produção.',409);
  if(!test&&!bom.unfinished)throw new UpdateError('Todas as OPs desta BOM estão concluídas: não precisa de e-mail.',409);
  const to=test?[]:parseRecipients(data.to),cc=test?[]:parseRecipients(data.cc).filter(address=>!to.includes(address));
  if(!test){
    if(!to.length)throw new UpdateError('O e-mail do BOM × OP está sem destinatário.');
    if(to.length+cc.length>MAX_RECIPIENTS)throw new UpdateError(`Use no máximo ${MAX_RECIPIENTS} destinatários.`);
    // Endereço de fora da empresa só entra depois de confirmado na tela.
    const known=new Set([...(settings?.to||[]),...(settings?.cc||[])]),outside=externalRecipients([...to,...cc]).filter(address=>!known.has(address));
    if(outside.length)throw new UpdateError(`Fora do domínio byd.com e ainda não confirmado: ${outside.join(', ')}. Salve os destinatários em Atualizar saldos.`,422);
  }
  const id=crypto.randomUUID();
  await storeParcel(db,id,{subject:(test?'[Teste] ':'')+subject,html,files,to,cc},nowText());
  try{
    return await mutate(db,next=>{
      if(!next.agent?.email)throw new UpdateError('Baixe o conector Windows atual para enviar e-mail pelo Outlook.',409);
      if(test){
        if(!publicState(next).connected)throw new UpdateError('Conecte o Windows antes de enviar o teste.',409);
        if(activeStockJob(next.job))throw new UpdateError('Já existe uma consulta em andamento. Aguarde a conclusão.',409);
      }else{
        const request=roundRequest(next),{day}=brazilClock();
        if(!request?.mail||!next.email?.enabled||request.id!==data.id||request.tab!==data.tab)throw new UpdateError('Esta rodada de e-mails já terminou.',409);
        if(request.done.includes(bom.dataset)||next.email.days?.[bom.dataset]===day)throw new UpdateError('O e-mail desta BOM já saiu hoje.',409);
        // Guarda só os envios de hoje: amanhã a lista começa vazia.
        const days=Object.fromEntries(Object.entries(next.email.days||{}).filter(([,sent])=>sent===day));
        next.email={...next.email,to,cc,sentAt:request.at,days:{...days,[bom.dataset]:day}};
        next.round={...request,claimedAt:nowText(),done:[...request.done,bom.dataset]};
      }
      const job=emailJob({mail:id,dataset:bom.dataset,name:bom.name,...(test?{test:true}:{})});
      if(activeStockJob(next.job))next.queue=[...(next.queue||[]),job];else{next.job=job;next.queue=[];}
      return publicState(next);
    });
  }catch(error){await dropParcel(db,id);throw error;}
}
/** Consumo extra com OP e material conferidos contra as BOMs do site. */
async function startExtra(db:PortalDatabase,data:Record<string,unknown>){
  await ensureSchema(db);
  const auto=data.id!==undefined,known=new Map<string,Set<string>>();
  for(const bom of (await list(db)) as any[])if(String(bom.id).startsWith('consumo:')&&Array.isArray(bom.ops))known.set(bom.id,new Set(bom.ops.map(String)));
  let items;try{items=extraItems(data.items,known);}catch(error){throw new UpdateError((error as Error).message);}
  const fresh=(await current(db)).state.mb51Read;
  // Sem a leitura desta hora, um estorno feito à mão no SAP não apareceria e o robô estornaria de novo.
  if(!fresh||Date.now()-Date.parse(fresh.at)>EXTRA_FRESH_MS)throw new UpdateError('A MB51 do robô tem mais de 3 horas. Atualize a MB51 em Atualizar saldos e analise de novo.',409);
  const mb51At=fresh.at,readNow=new Set(fresh.orders.map(orderKey)),unread=new Set<string>(),reversals=await listReversals(db);
  for(const item of items)if(!readNow.has(orderKey(item.op))){unread.add(item.op);item.block||='Esta OP não entrou na última MB51 (concluída no site). A próxima MB51 relê; analise de novo depois dela.';}
  // A BOM passou a pedir mais do que ficou consumido depois do estorno: a MIGO pode voltar a consumir.
  const short=new Set((Array.isArray(data.short)?data.short:[]).slice(0,2000).map(String));
  await releaseReversals(db,[...reversals.entries()].filter(([key,entry])=>short.has(key)&&entry.at<mb51At).map(([,entry])=>entry));
  const run:ExtraRun={id:crypto.randomUUID(),at:nowText(),mb51At,auto,items:startItems(items,reversals,mb51At,auto?await readExtraRun(db):null)};
  const waiting=run.items.some(item=>item.state==='waiting');
  if(!waiting)run.note=run.items.length?'Nada para procurar no e-mail agora.':'Nenhum consumo extra nesta leitura.';
  const check=(state:State)=>{
    if(auto){
      const request=roundRequest(state);
      if(!request||request.id!==data.id||request.tab!==data.tab||!state.extra?.enabled||!state.agent?.extra)throw new UpdateError('Esta rodada já terminou.',409);
    }else{
      if(!publicState(state).connected)throw new UpdateError('Conecte o Windows antes de procurar nos e-mails.',409);
      if(!state.agent?.extra)throw new UpdateError('Baixe o conector Windows atual para procurar nos e-mails e estornar.',409);
      if(activeStockJob(state.job))throw new UpdateError('Já existe uma consulta em andamento. Aguarde a conclusão.',409);
    }
  };
  const {state}=await current(db);if(waiting||auto)check(state);
  await saveExtraRun(db,run);
  if(unread.size)await mutate(db,next=>{next.recheck=[...new Set([...(next.recheck||[]),...unread])].slice(0,MAX_RECHECK);});
  if(waiting)await mutate(db,next=>{check(next);queueJob(next,extraJob('INBOX',{run:run.id},'Aguardando o Windows procurar os materiais na caixa de entrada…'));});
  return {run,...publicState((await current(db)).state)};
}
const extraJob=(depot:'INBOX'|'ESTORNO',extra:NonNullable<StockJob['extra']>,message:string,post?:boolean):StockJob=>({id:crypto.randomUUID(),depot,status:'queued',createdAt:nowText(),updatedAt:nowText(),message,version:'seed',extra,...(post===undefined?{}:{post})});
function queueJob(state:State,job:StockJob,first=false){
  if(activeStockJob(state.job))state.queue=first?[job,...(state.queue||[])]:[...(state.queue||[]),job];
  else{state.job=job;state.queue=[];}
}
const picked=(run:ExtraRun,keys?:string[])=>run.items.filter(item=>!keys||keys.includes(extraKey(item.op,item.material)));
/** Entrega ao Windows só o necessário: códigos para procurar ou lançamentos para estornar. */
async function claimExtra(db:PortalDatabase,id:string,digest:string){
  try{
    const {state}=await current(db),job=runningJob(state,id,digest),run=await readExtraRun(db,job.extra?.run);
    if(!run)throw Error('a análise não está mais guardada.');
    if(job.depot==='INBOX')return {id,depot:'INBOX',plant:'BR02',inbox:{days:EXTRA_MAIL_DAYS,materials:[...new Set(run.items.filter(item=>item.state==='waiting').map(item=>item.material))]}};
    return {id,depot:'ESTORNO',plant:'BR02',post:job.post===true,estorno:reversalLines(picked(run,job.extra!.keys)).map(entry=>entry.line)};
  }catch(error){
    await mutate(db,next=>{if(next.job?.id===id&&next.job.agentHash===digest&&next.job.status==='running')finishJob(next,next.job,'failed','O pedido não foi entregue: '+cleanText((error as Error).message,300),undefined,true);});
    return null;
  }
}
async function extraFailed(db:PortalDatabase,job:StockJob,message:string,started:boolean){
  const run=await readExtraRun(db,job.extra!.run);if(!run)return;
  if(job.depot==='INBOX')run.note='Os e-mails não foram lidos, então nada foi estornado. '+message;
  else for(const item of picked(run,job.extra!.keys))if(item.state==='queued'){item.state=started&&job.post?'uncertain':'error';item.message=message;}
  await saveExtraRun(db,run);
}
/** Caixa de entrada lida: quem tem e-mail fica para você; quem não tem segue para o estorno, se o automático estiver ligado. */
async function completeInbox(db:PortalDatabase,job:StockJob,data:{id?:unknown;rows?:unknown},digest:string){
  const run=await readExtraRun(db,job.extra?.run);if(!run)throw new UpdateError('A análise não está mais guardada.',409);
  const waiting=run.items.filter(item=>item.state==='waiting');
  let reading;try{reading=inboxReading(data.rows,[...new Set(waiting.map(item=>item.material))]);}catch(error){throw new UpdateError((error as Error).message);}
  const problem=inboxProblem(reading);
  run.scanned=reading.scanned;
  for(const item of waiting){
    const hit=reading.found.get(item.material);
    if(hit){item.state='mail';item.mails=hit.mails;item.mailCount=hit.count;}
    else if(!problem)item.state=item.message?'again':'clear';
  }
  const {state}=await current(db),auto=run.auto&&!problem&&!!state.extra?.enabled;
  const ready=auto?run.items.filter(item=>item.state==='clear'&&(item.inBom||state.extra!.outside)):[];
  const stop=!ready.length?'':!state.extraProvenAt?'Falta o primeiro estorno confirmado para o automático lançar sozinho.':holdOf(state)?'Há um registro sem confirmação: o automático não estornou.':
    ready.length>EXTRA_AUTO_LIMIT?`${ready.length} itens de uma vez é mais do que o normal (limite ${EXTRA_AUTO_LIMIT}). Confira se a BOM do site está certa e estorne pela lista.`:'';
  const go=ready.length>0&&!stop;
  if(go)for(const item of ready)item.state='queued';
  run.note=problem?problem+' Nada foi estornado.':stop||undefined;
  await saveExtraRun(db,run);
  const mails=run.items.filter(item=>item.state==='mail').length,clear=run.items.filter(item=>item.state==='clear').length;
  await mutate(db,next=>{
    const active=runningJob(next,data.id,digest);
    // O estorno vai na frente do resto da fila, com a análise ainda fresca.
    if(go)next.queue=[extraJob('ESTORNO',{run:run.id,keys:ready.map(item=>extraKey(item.op,item.material))},`Aguardando o Windows estornar ${ready.length} ${ready.length===1?'item':'itens'} na MIGO…`,true),...(next.queue||[])];
    finishJob(next,active,problem?'failed':'complete',problem?run.note!:`${reading.scanned.toLocaleString('pt-BR')} e-mails lidos: ${mails} ${mails===1?'item tem':'itens têm'} e-mail, ${clear+ready.length} sem nada.`,reading.scanned,true);
    next.agent!.seen=Date.now();
  });
  return response({ok:true,rows:reading.scanned,updatedAt:nowText()});
}
async function completeReversal(db:PortalDatabase,job:StockJob,data:{id?:unknown;rows?:unknown},digest:string){
  const run=await readExtraRun(db,job.extra?.run);if(!run)throw new UpdateError('A análise não está mais guardada.',409);
  const at=nowText(),post=job.post===true,items=picked(run,job.extra!.keys);
  let outcome;try{outcome=reversalOutcome(data.rows,items,post,at);}catch(error){throw new UpdateError((error as Error).message);}
  // A prova do que o SAP lançou é gravada antes de tudo.
  await saveReversals(db,outcome.posted);
  for(const item of items){const answer=outcome.items.get(extraKey(item.op,item.material))!;item.state=answer.state;item.message=answer.message;if(answer.document)item.document=answer.document;else delete item.document;if(answer.refused)item.failedAt=at;else delete item.failedAt;}
  await saveExtraRun(db,run);
  const done=items.filter(item=>item.state==='reversed').length,wrong=items.filter(item=>item.state==='error').length;
  await mutate(db,next=>{
    const active=runningJob(next,data.id,digest);
    if(outcome.posted.length){
      if(!next.extraProvenAt)next.extraProvenAt=at;
      next.recheck=[...new Set([...outcome.posted.map(entry=>entry.op),...(next.recheck||[])])].slice(0,MAX_RECHECK);
    }
    const drop=dropOf(data.rows,at,row=>reversalLines(items).find(entry=>entry.line.n===row.n)?.line.op||'');
    if(drop)next.drops=[drop,...(next.drops||[])].slice(0,20);
    if(outcome.uncertain){next.migoHold={at,message:cleanText('Estorno: '+outcome.uncertain,300)};next.queue=(next.queue||[]).filter(entry=>entry.depot!=='MIGO'&&entry.depot!=='ESTORNO');}
    finishJob(next,active,'complete',post?`Estorno: ${done} de ${items.length} ${items.length===1?'item':'itens'} com documento do SAP${wrong?`, ${wrong} com erro`:''}.${outcome.uncertain?' Um ficou sem confirmação.':''}`:`Estorno simulado: ${items.length-wrong} de ${items.length} aceitos pelo SAP. Nada foi lançado.`,items.length);
    next.agent!.seen=Date.now();
  });
  return response({ok:true,rows:items.length,updatedAt:at});
}
/** Pela lista: você escolhe as linhas da última análise. Com e-mail também pode, porque aí quem decidiu foi você. */
async function reverseExtra(db:PortalDatabase,data:Record<string,unknown>){
  const run=await readExtraRun(db),keys=[...new Set((Array.isArray(data.keys)?data.keys:[]).map(String))],post=data.post===true;
  if(!run||run.id!==data.run)throw new UpdateError('Esta análise já foi substituída. Confira a lista nova.',409);
  if(Date.now()-Date.parse(run.at)>EXTRA_FRESH_MS)throw new UpdateError('A análise tem mais de 3 horas. Analise de novo antes de estornar.',409);
  const items=picked(run,keys),allowed=(item:ExtraRunItem)=>['clear','mail','again','checked','error'].includes(item.state)&&!item.document&&!item.block;
  if(!items.length||items.length!==keys.length||!items.every(allowed))throw new UpdateError('Há linha que não pode ser estornada nesta seleção.',409);
  const check=(state:State)=>{
    if(!publicState(state).connected)throw new UpdateError('Conecte o Windows com o SAP aberto antes de estornar.',409);
    if(!state.agent?.extra)throw new UpdateError('Baixe o conector Windows atual para estornar.',409);
    if(activeStockJob(state.job))throw new UpdateError('Já existe uma consulta em andamento. Aguarde a conclusão.',409);
    const hold=holdOf(state);
    if(post&&hold)throw new UpdateError('Há um registro sem confirmação. Confira no SAP e libere antes. '+hold.message,409);
  };
  check((await current(db)).state);
  for(const item of items)item.state='queued';
  await saveExtraRun(db,run);
  return mutate(db,next=>{check(next);queueJob(next,extraJob('ESTORNO',{run:run.id,keys},`Aguardando o Windows ${post?'estornar':'simular o estorno de'} ${items.length} ${items.length===1?'item':'itens'} na MIGO…`,post));return publicState(next);});
}
async function extraSettings(db:PortalDatabase,data:Record<string,unknown>){
  if(typeof data.enabled!=='boolean'||typeof data.outside!=='boolean')throw new UpdateError('Informe se o estorno automático deve ficar ligado.');
  const settings={enabled:data.enabled,outside:data.outside};
  return mutate(db,state=>{
    if(settings.enabled&&!state.extraProvenAt)throw new UpdateError('Estorne um item pela lista primeiro. Depois do primeiro documento confirmado, o automático é liberado.',409);
    if(settings.enabled&&holdOf(state))throw new UpdateError('Há um registro sem confirmação. Confira no SAP e libere antes.',409);
    state.extra=settings;
    return publicState(state);
  });
}
/** O portal terminou a rodada: situação das OPs, o que não deu para montar e as OPs para a próxima MB51 reler. */
async function closeRound(db:PortalDatabase,data:Record<string,unknown>){
  const texts=(value:unknown)=>Array.isArray(value)?value.slice(0,40).map(entry=>cleanText(entry,240)).filter(Boolean):[];
  const total=(value:unknown)=>Number.isInteger(value)&&Number(value)>=0?Math.min(Number(value),100_000):0;
  const failed=texts(data.failed),unread=texts(data.unread),empty=texts(data.empty),finished=texts(data.finished);
  const known=new Set(((await list(db)) as any[]).flatMap(bom=>String(bom.id).startsWith('consumo:')&&Array.isArray(bom.ops)?bom.ops.map(String):[]));
  const recheck=(Array.isArray(data.recheck)?data.recheck:[]).map(String).filter(op=>known.has(op)).slice(0,MAX_RECHECK);
  return mutate(db,state=>{
    const request=roundRequest(state);
    if(!request||request.id!==data.id||request.tab!==data.tab)throw new UpdateError('Esta rodada já terminou.',409);
    // As OPs que a análise de consumo extra pediu para reler continuam na lista até a MB51 lê-las.
    state.recheck=[...new Set([...recheck,...(state.recheck||[])])].slice(0,MAX_RECHECK);
    state.statusRound={at:nowText(),waiting:total(data.waiting),complete:total(data.complete),failed:unread};
    if(request.mail&&state.email){
      const run={sent:state.email.run?.sent||[],failed,empty,finished},queued=request.done.length>run.sent.length;
      state.email={...state.email,run};
      // Com e-mail ainda na fila, quem escreve o resultado é o envio; sem nada novo, vale o que já estava na tela.
      if(failed.length)state.email.last={at:nowText(),status:'failed',message:emailSummary(run)};
      else if(!queued&&!run.sent.length&&!sentToday(state))state.email.last={at:nowText(),status:'skipped',message:'Nenhum e-mail para enviar hoje. '+(emailSummary(run)||'Nenhuma BOM está marcada como em produção.')};
    }
    delete state.round;
    return publicState(state);
  });
}
/** Rodada completa: MIGO e, depois dela, MB51 e os depósitos. */
const MIGO_ROUND:SapReport[]=['MIGO','MB51',...UPDATER_DEPOTS];
function migoDue(state:State){
  return Boolean(state.migo?.enabled&&Date.parse(state.migo.nextAt)<=Date.now()&&!activeStockJob(state.job)&&state.agent?.migo&&!(state.migo.post&&holdOf(state)));
}
/**
 * Relê o BOM × VIN antes da rodada. Se der erro (planilha fora do ar), a MIGO segue
 * com a última leitura. tryingAt: se a conta derrubar o servidor, a próxima meia
 * hora usa a leitura guardada em vez de travar a rodada para sempre.
 */
async function freshLine(db:PortalDatabase,coois?:CooisReader):Promise<LineSnapshot|null>{
  const line=(await current(db)).state.line;
  if(coois&&!(line?.tryingAt&&Date.now()-Date.parse(line.tryingAt)<30*60_000)){
    await mutate(db,state=>{state.line={enabled:false,...state.line,tryingAt:nowText()};});
    let error='',snapshot:LineSnapshot|null=null;
    try{snapshot=await refreshLineOrders(db,coois);}catch(e){error=cleanText((e as Error).message,200);}
    await mutate(db,state=>{const {tryingAt,error:_,...rest}=state.line||{enabled:false};state.line={...rest,...(error?{error}:{at:snapshot!.at})};});
    if(snapshot)return snapshot;
  }
  return readLineOrders(db);
}
type MigoPlan={orders:MigoOrder[];/** Amarelas de modelo sem depósito definido. */skipped:number;/** Amarelas que só o robô marcou: não são lançadas sozinhas. */held:MigoOrder[];/** Abertas de BC12 e BC10. */open:number;/** Abertas em que só falta peça sem saldo: a MIGO não teria o que consumir. */idle:number};
const DROP_DAY=24*3600_000,MAX_DROPS=5,MB51_MAX_ORDERS=2500,RETRY_MS=24*3600_000,MIGO_MAX_ORDERS=400,MIGO_JOB_ORDERS=100;
/**
 * Fila da MIGO, com o depósito pelo modelo da BOM (BC12 → 7000, BC10 → 7001). Concluída nunca entra.
 * Com 10, 20, 30 ou todas: primeiro as amarelas e as que estão na linha, depois as outras abertas
 * pelo número da OP, alternando BC12 e BC10. Só conta a OP que tem algo para consumir.
 */
export async function migoOrders(db:PortalDatabase,{line,skip={},scope,only,reopened,trace}:{line?:LineSnapshot|null;skip?:Record<string,string>;scope?:State['migoScope'];only?:string;/** O ADM liberou lançar nas que estavam Concluídas. */reopened?:boolean;/** Recebe o motivo de cada OP. */trace?:Map<string,OrderTrace>}={}):Promise<MigoPlan>{
  const boms=(await list(db)).filter((bom:any)=>bom.version!=='seed'&&String(bom.id).startsWith('consumo:')&&Array.isArray(bom.ops)&&bom.ops.length);
  const orders:MigoOrder[]=[],seen=new Set<string>(),held:MigoOrder[]=[],recent=(op:string)=>Date.now()-Date.parse(skip[op]||'')<RETRY_MS;
  let skipped=0,open=0;
  for(const bom of boms as any[]){
    const depot=migoDepot(`${bom.name} ${bom.revision}`),name=cleanText(`${bom.name} ${bom.revision}`,80);
    const {statuses}=await listOpStatuses(db,bom.id).then(listed=>withAuto(db,bom.id,listed)).catch(()=>({statuses:{} as Record<string,{status:string;auto?:string}>}));
    const onLine=new Map((line?.boms.find(entry=>entry.dataset===bom.id)?.orders||[]).map(order=>[order.op,order]));
    for(const op of bom.ops as string[]){
      if(!/^\d{8,16}$/.test(op)||seen.has(op))continue;
      const status=statuses[op]?.status,fromLine=onLine.get(op);
      const why=(reason:OrderReason,until?:string)=>trace?.set(op,{op,dataset:bom.id,bom:name,reason,...(until?{until}:{})});
      if(status==='complete'){if(!trace?.has(op))why('complete');continue;}
      if(!depot){if(!trace?.has(op))why('no-depot');if(status==='waiting'){seen.add(op);skipped++;}continue;}
      seen.add(op);open++;
      const order:MigoOrder={op,depot,bom:name,dataset:bom.id};
      // Estava verde e a conferência achou falta: só vai para o SAP com a marca da equipe ou a pedido.
      if(!reopened&&statuses[op]?.auto?.startsWith(REOPENED)&&op!==only){why('reopened');held.push({...order,reopened:true});continue;}
      why('next');
      // Amarela marcada pela equipe sempre entra. Pela linha entra a que tem chassi na linha.
      // A que o robô pintou sozinho não basta para lançar no SAP: precisa da linha, da escolha de quantidade ou de um pedido.
      if(status==='waiting'&&(!statuses[op].auto||op===only))orders.push(order);
      else if(fromLine&&!recent(op))orders.push({...order,line:true,...(fromLine.forecast?{forecast:true}:{})});
      else if(scope&&!recent(op))orders.push({...order,extra:true});
      else{
        if((fromLine||scope)&&recent(op))why('recent',new Date(Date.parse(skip[op])+RETRY_MS).toISOString());else why(status==='waiting'?'robot-only':'not-marked');
        if(status==='waiting'&&!scope)held.push(order);
      }
    }
  }
  const byOp=(a:MigoOrder,b:MigoOrder)=>a.op.localeCompare(b.op);
  held.sort(byOp);orders.sort(byOp);
  if(only)return {orders:orders.filter(order=>order.op===only),skipped,held,open,idle:0};
  const later=(list:MigoOrder[],reason:OrderReason)=>{for(const {op} of list){const entry=trace?.get(op);if(entry)entry.reason=reason;}};
  if(!scope){later(orders.slice(MIGO_JOB_ORDERS),'queue');return {orders:orders.slice(0,MIGO_JOB_ORDERS),skipped,held,open,idle:0};}
  const idle=await idleOrders(db,orders),ready=orders.filter(order=>!idle.has(order.op)).sort((a,b)=>Number(!!a.extra)-Number(!!b.extra)||byOp(a,b));
  const lanes=[...new Set(ready.map(order=>order.depot))].sort().map(depot=>ready.filter(order=>order.depot===depot)),next:MigoOrder[]=[];
  for(let i=0;next.length<ready.length;i++)for(const lane of lanes)if(lane[i])next.push(lane[i]);
  const limit=scope==='all'?MIGO_MAX_ORDERS:scope;
  later(orders.filter(order=>idle.has(order.op)),'idle');later(next.slice(limit),'queue');
  return {orders:next.slice(0,limit),skipped,held,open,idle:idle.size};
}
/** OPs que a MIGO já abriu e em que, pelo saldo lido depois disso, nenhuma peça em falta tem quantidade para sair. */
async function idleOrders(db:PortalDatabase,orders:MigoOrder[]):Promise<Set<string>>{
  const idle=new Set<string>(),stocks=new Map<string,{at:string;free:Map<string,number>}|null>();
  const stock=async(depot:string)=>{
    if(!stocks.has(depot)){
      const snapshot=await read(db,depot),free=new Map<string,number>();
      for(const row of snapshot?.rows||[]){const key=opItemMaterialKey(row.material);free.set(key,(free.get(key)||0)+(Number(row.quantity)||0));}
      stocks.set(depot,snapshot?.stockOrigin==='sap-agent'&&snapshot.updatedAt?{at:snapshot.readAt||snapshot.updatedAt,free}:null);
    }
    return stocks.get(depot)!;
  };
  for(const dataset of new Set(orders.map(order=>order.dataset!))){
    const opened=await listMigoOpen(db,dataset);
    for(const order of orders){
      const last=order.dataset===dataset?opened[order.op]:undefined;
      if(!last?.items.length||!last.items.every(item=>item.reason==='Sem saldo'&&item.missing!=null&&item.missing>0))continue;
      const now=await stock(order.depot);
      if(now&&now.at>last.at&&last.items.every(item=>(now.free.get(opItemMaterialKey(item.material))||0)<item.missing!))idle.add(order.op);
    }
  }
  return idle;
}
function scheduleDue(state:State){
  return Boolean(state.schedule&&Date.parse(state.schedule.nextAt)<=Date.now()&&!activeStockJob(state.job)&&
    (state.agent?.protocol||1)>=2);
}
/**
 * OPs que o robô coloca na MB51: só as das BOMs do BOM × OP que ainda não estão
 * Concluídas. As concluídas ficam com a última leitura (saveMb51WithHistory); a
 * que ficou com item em aberto volta pela lista de releitura.
 */
export async function activeMb51Orders(db:PortalDatabase):Promise<Mb51Orders>{
  const boms=(await list(db)).filter((bom:any)=>bom.version!=='seed'&&String(bom.id).startsWith('consumo:')&&Array.isArray(bom.ops)&&bom.ops.length);
  const active=new Set<string>(),groups:Mb51Orders['boms']=[];let complete=0;
  for(const bom of boms){
    const {statuses}=await listOpStatuses(db,bom.id).catch(()=>({statuses:{} as Record<string,{status:string}>}));
    const all=[...new Set((bom.ops as unknown[]).map(orderKey))].filter(op=>/^\d{8,16}$/.test(op)),orders=all.filter(op=>statuses[op]?.status!=='complete').sort();
    complete+=all.length-orders.length;
    for(const op of orders)active.add(op);
    if(orders.length)groups.push({name:cleanText(`${bom.name} ${bom.revision||''}`,80),orders});
  }
  return {orders:[...active].sort().slice(0,MB51_MAX_ORDERS),boms:groups,complete};
}
const slices=<T,>(values:T[],size:number)=>Array.from({length:Math.ceil(values.length/size)},(_,i)=>values.slice(i*size,(i+1)*size));
const emailJob=(email:NonNullable<StockJob['email']>):StockJob=>({id:crypto.randomUUID(),depot:'EMAIL',status:'queued',createdAt:nowText(),updatedAt:nowText(),message:`Aguardando o Windows enviar o e-mail${email.name?' da '+email.name:''} pelo Outlook…`,version:'seed',email});
async function startReports(db:PortalDatabase,reports:SapReport[],scheduledAgent?:string,kind:'stock'|'migo'='stock',options:{post?:boolean;op?:string;coois?:CooisReader}={}){
  await ensureSchema(db);
  const {line,migoScope:scope,migoReopened}=reports.includes('MIGO')?(await current(db)).state:{} as State;
  // Uma OP avulsa usa a leitura guardada; a rodada completa relê a linha.
  const snapshot=line?.enabled?options.op?await readLineOrders(db):await freshLine(db,options.coois):null;
  const migo=reports.includes('MIGO')?await migoOrders(db,{line:snapshot,scope,reopened:migoReopened,only:options.op,skip:options.op?undefined:line?.skip}):null,post=options.post===true;
  // O que o robô estornou por consumo extra não volta a ser consumido.
  if(migo?.orders.length){
    const reversed=new Map<string,string[]>();
    for(const {op,material} of (await listReversals(db)).values())reversed.set(op,[...(reversed.get(op)||[]),material]);
    for(const order of migo.orders)if(reversed.has(order.op))order.skip=reversed.get(order.op)!.slice(0,100);
  }
  // Na rotina, sem OP para a MIGO a rodada segue com a MB51 e os depósitos: é ela que diz quem começou.
  if(scheduledAgent&&kind==='migo'&&!migo?.orders.length&&reports.includes('MB51'))reports=reports.filter(report=>report!=='MIGO');
  // MB51: só as OPs do BOM × OP, mais as concluídas que precisam ser relidas.
  const mb51=reports.includes('MB51')?[...new Set([...(migo?.orders||[]).map(order=>order.op),...(await activeMb51Orders(db)).orders,...((await current(db)).state.recheck||[])])].slice(0,MB51_MAX_ORDERS):[];
  if(!mb51.length&&reports.includes('MB51')){
    if(reports.length===1)throw new UpdateError('Nenhuma OP em andamento no BOM × OP para consultar na MB51.',409);
    reports=reports.filter(report=>report!=='MB51');
  }
  const versions=await Promise.all(reports.map(report=>db.prepare('SELECT generation FROM datasets WHERE id=?').bind(datasetId(report)).first<{generation:string}>()));
  return mutate(db,state=>{
    if(scheduledAgent){
      const agent=agentOf(state,scheduledAgent);
      if(kind==='migo'?!migoDue(state):!scheduleDue(state))return publicState(state);
      agent.seen=Date.now();
    }else if(!publicState(state).connected)throw new UpdateError('Conecte o Windows com o SAP aberto antes de atualizar.',409);
    if(activeStockJob(state.job))throw new UpdateError('Já existe uma consulta em andamento. Aguarde a conclusão.',409);
    if(reports.some(report=>!updaterDepot(report))&&(state.agent!.protocol||1)<2)throw new UpdateError('Baixe a versão atual do conector Windows para usar a MB51 e testar o SAP.',409);
    if(reports.includes('MIGO')){
      if(!state.agent?.migo)throw new UpdateError('Baixe o conector Windows atual para usar a MIGO.',409);
      if(post){
        const hold=holdOf(state);
        if(hold)throw new UpdateError('Há um registro sem confirmação. Confira a MB51 e libere antes de registrar de novo. '+hold.message,409);
      }
      if(!migo?.orders.length){
        if(scheduledAgent&&state.migo)state.migo={...state.migo,lastQueuedAt:nowText(),nextAt:new Date(Date.now()+3600_000).toISOString()};
        if(scheduledAgent)return publicState(state);
        throw new UpdateError(options.op?`A OP ${options.op} não está em “Aguardando Warehouse” em uma BOM de BC12 ou BC10.`:scope?'Nenhuma OP aberta de BC12 ou BC10 tem o que consumir agora.':'Nenhuma OP de BC12 ou BC10 está em “Aguardando Warehouse” no BOM × OP.',409);
      }
    }
    const jobs=reports.flatMap((report,index):StockJob[]=>(report==='MIGO'?slices(migo!.orders,MIGO_JOB_ORDERS):[undefined]).map((part):StockJob=>({
      id:crypto.randomUUID(),depot:report,status:'queued',createdAt:nowText(),updatedAt:nowText(),
      message:report==='MIGO'?`Aguardando o Windows ${post?'consumir e registrar':'simular (sem registrar)'} ${part!.length} ${part!.length===1?'OP':'OPs'} na MIGO…`:report==='MB51'?`Aguardando o Windows executar a MB51 de ${mb51.length} OPs do BOM × OP…`:`Aguardando o Windows executar ${label(report)}…`,
      version:versions[index]?.generation||(report==='MB51'?'new':'seed'),
      ...(report==='MB51'?{orders:mb51}:{}),
      ...(part?{migo:part,post}:{}),
    })));
    // Rodada completa (MIGO, ou MB51, e todos os depósitos): a situação das OPs e os e-mails do dia fecham a fila.
    // Simular a MIGO também atualiza a situação, mas não manda e-mail.
    if(!options.op&&(reports.includes('MIGO')||reports.includes('MB51'))&&UPDATER_DEPOTS.every(depot=>reports.includes(depot)))jobs.push(emailJob(kind==='migo'&&!post?{statusOnly:true}:{}));
    state.job=jobs[0];
    state.queue=jobs.slice(1);
    if(scheduledAgent&&kind==='migo'&&state.migo)state.migo={...state.migo,lastQueuedAt:nowText(),nextAt:new Date(Date.now()+3600_000).toISOString()};
    else if(scheduledAgent&&state.schedule)state.schedule={...state.schedule,lastQueuedAt:nowText(),
      nextAt:new Date(Date.now()+state.schedule.hours*3600_000).toISOString()};
    return publicState(state);
  });
}

export async function stockUpdaterRoute(req:Request,db:PortalDatabase,access:Access,coois?:CooisReader):Promise<Response>{
  try{
    if(access.role!=='admin'||access.via!=='password')throw new UpdateError('Somente o administrador pode atualizar os saldos pelo SAP.',403);
    const url=new URL(req.url);
    if(req.method==='GET'){
      // O conector baixado fala com o endereço de onde foi baixado (o site atual).
      if(url.pathname.endsWith('/connector'))return new Response(connectorZip({...CONNECTOR_FILES,'connector.js':CONNECTOR_FILES['connector.js'].replace(/var PORTAL="https:\/\/[^"]+"/,'var PORTAL='+JSON.stringify(url.origin))}) as unknown as BodyInit,{
        headers:{'Content-Type':'application/zip','Content-Disposition':'attachment; filename="Atualizar-Saldos-Windows.zip"','Cache-Control':'no-store'},
      });
      const report=url.searchParams.get('report');
      if(report==='MIGO'){
        const {line,migoScope:scope,migoReopened:reopened}=(await current(db)).state,plan=await migoOrders(db,{line:line?.enabled?await readLineOrders(db):null,skip:line?.skip,scope,reopened});
        const shown=({op,depot,bom,line,forecast,extra,reopened}:MigoOrder)=>({op,depot,bom,line,forecast,extra,reopened});
        return response({simulation:await latestMigoSimulation(db),held:plan.held.map(shown),orders:plan.orders.map(shown),open:plan.open,idle:plan.idle});
      }
      if(report==='GUIDE')return response(await guideQueue(db));
      if(report==='AUDIT'){const month=url.searchParams.get('from')||'';return response(await auditOps(db,coois,/^\d{4}-(0[1-9]|1[0-2])$/.test(month)?month+'-01':''));}
      if(report==='LINE'){
        // Prévia: o último chassi de cada BOM e as OPs que entrariam na fila da MIGO.
        const snapshot=url.searchParams.get('fresh')==='1'?await freshLine(db,coois):await readLineOrders(db),{line}=(await current(db)).state;
        const orders=(await migoOrders(db,{line:snapshot,skip:line?.skip})).orders;
        return response({snapshot,error:line?.error,orders:orders.filter(order=>order.line).map(({op,depot,bom,forecast})=>({op,depot,bom,forecast}))});
      }
      if(report==='CO11N'){
        const [log,snapshot]=await Promise.all([listCo11n(db),readLineOrders(db)]),done=new Set(log.filter(entry=>entry.status==='posted').map(entry=>entry.op));
        // Só chassi que saiu da linha e com OP confirmada (nunca a prevista) vira sugestão de apontamento.
        const orders=(snapshot?.boms||[]).flatMap(bom=>bom.orders.filter(order=>order.state==='out'&&!order.forecast&&!done.has(order.op)).map(order=>({op:order.op,vin:order.vin,exit:order.exit,bom:bom.name})));
        return response({log:log.slice(0,20),orders:orders.sort((a,b)=>b.exit.localeCompare(a.exit)).slice(0,60)});
      }
      if(report==='OPS'){
        // As OPs que o robô vai colocar na MB51, por BOM.
        const plan=await activeMb51Orders(db),known=new Set(plan.orders),recheck=((await current(db)).state.recheck||[]).filter(op=>!known.has(op));
        return response({...plan,recheck});
      }
      if(report==='EXTRA')return response({run:await readExtraRun(db),reversed:[...(await listReversals(db)).keys()]});
      if(report==='ROUND'){
        const request=roundRequest((await current(db)).state);
        return response({request:request?{id:request.id,claimed:roundClaimed(request)}:null});
      }
      // Abas abertas na versão anterior ainda perguntam aqui: request nulo, para elas não pegarem a rodada.
      if(report==='EMAIL')return response({request:null,...(url.searchParams.has('list')?await emailLists(db):{})});
      if(report==='MB51'||updaterDepot(report)){
        const snapshot=await read(db,datasetId(report));
        if(!snapshot?.stockJobId)throw new UpdateError('Este relatório ainda não foi atualizado pelo SAP.',404);
        return response(snapshot);
      }
      return response(publicState((await current(db)).state));
    }
    if(req.method!=='POST')throw new UpdateError('Método não permitido.',405);
    if(!sameOrigin(req))throw new UpdateError('Origem inválida.',403);
    const data=await body(req);
    if(data.action==='pair-code'){
      const code=random(),digest=await hash(code),expires=Date.now()+10*60_000;
      await mutate(db,state=>{
        if(activeStockJob(state.job))throw new UpdateError('Aguarde a consulta atual antes de conectar outro Windows.',409);
        state.pair={hash:digest,expires};
      });
      return response({code,expiresAt:new Date(expires).toISOString()});
    }
    if(data.action==='start-all')return response(await startReports(db,['MB51',...UPDATER_DEPOTS]),202);
    if(data.action==='schedule'){
      if(typeof data.enabled!=='boolean')throw new UpdateError('Informe se a rotina automática deve ficar ativa.');
      const hours=data.hours as StockScheduleHours;
      if(data.enabled&&!STOCK_SCHEDULE_HOURS.includes(hours))throw new UpdateError('Escolha 1, 2, 4 ou 5 horas.');
      return response(await mutate(db,state=>{
        if(data.enabled){
          if(state.schedule?.hours!==hours)state.schedule={hours,nextAt:nowText()};
        }else delete state.schedule;
        return publicState(state);
      }));
    }
    if(data.action==='migo-schedule'){
      if(typeof data.enabled!=='boolean')throw new UpdateError('Informe se a simulação automática deve ficar ativa.');
      return response(await mutate(db,state=>{
        const post=data.post===true;
        if(data.enabled&&post&&!state.migoProvenAt)throw new UpdateError('Registre uma OP primeiro. Depois do primeiro documento confirmado, o automático é liberado.',409);
        if(data.enabled&&post&&holdOf(state))throw new UpdateError('Há um registro sem confirmação. Confira a MB51 e libere antes.',409);
        if(data.enabled)state.migo={enabled:true,post,nextAt:state.migo?.enabled?state.migo.nextAt:nowText()};
        else delete state.migo;
        return publicState(state);
      }));
    }
    if(data.action==='line'){
      if(typeof data.enabled!=='boolean')throw new UpdateError('Informe se a MIGO deve seguir a linha.');
      if(data.enabled&&!await readLineOrders(db))throw new UpdateError('Leia o BOM × VIN antes de ligar.',409);
      return response(await mutate(db,state=>{state.line={...state.line,enabled:data.enabled as boolean};return publicState(state);}));
    }
    if(data.action==='migo-scope'){
      const scope=MIGO_SCOPES.find(value=>value===data.scope);
      if(!scope)throw new UpdateError('Escolha quais OPs a MIGO deve pegar.');
      // "Normal" depende do BOM × VIN: lê a linha agora se ela nunca foi lida.
      if(scope==='line'&&!await readLineOrders(db)){
        if(!coois)throw new UpdateError('Leia o BOM × VIN antes de escolher Normal.',409);
        try{const {at}=await refreshLineOrders(db,coois);await mutate(db,state=>{state.line={enabled:false,...state.line,at};});}
        catch(error){throw new UpdateError('Não foi possível ler o BOM × VIN: '+cleanText((error as Error).message,200),409);}
      }
      return response(await mutate(db,state=>{
        if(scope==='yellow'||scope==='line'){delete state.migoScope;state.line={...state.line,enabled:scope==='line'};}
        else state.migoScope=scope;
        return publicState(state);
      }));
    }
    if(data.action==='email'){
      const to=parseRecipients(data.to),cc=parseRecipients(data.cc).filter(address=>!to.includes(address)),enabled=data.enabled===true;
      if(enabled&&!to.length)throw new UpdateError('Informe pelo menos um destinatário em Para.');
      if(to.length+cc.length>MAX_RECIPIENTS)throw new UpdateError(`Use no máximo ${MAX_RECIPIENTS} destinatários.`);
      const outside=externalRecipients([...to,...cc]);
      if(outside.length&&data.allowExternal!==true)throw new UpdateError('Fora do domínio byd.com: '+outside.join(', ')+'. Confirme para salvar.',422);
      if(data.hour!==undefined&&!(Number.isInteger(data.hour)&&Number(data.hour)>=0&&Number(data.hour)<=23))throw new UpdateError('Escolha uma hora de 0 a 23.');
      return response(await mutate(db,state=>{state.email={...state.email,enabled,to,cc,...(data.hour!==undefined?{hour:Number(data.hour)}:{})};return publicState(state);}));
    }
    if(data.action==='email-bom')return response(await setProduction(db,data));
    if(data.action==='mb51-file')return response(await keepMb51File(db,data));
    if(data.action==='mb52-file')return response(await keepMb52File(db,data));
    if(data.action==='migo-done'){
      const op=String(data.op??'');
      if(!/^\d{8,16}$/.test(op)||typeof data.on!=='boolean')throw new UpdateError('Informe a OP que foi lançada.');
      await mutate(db,state=>{
        const done=waitingRead(state);
        if(data.on)done[op]=nowText();else delete done[op];
        state.migoDone=Object.fromEntries(Object.entries(done).sort(([,a],[,b])=>b.localeCompare(a)).slice(0,MIGO_MAX_ORDERS));
      });
      return response({ok:true});
    }
    if(data.action==='migo-reopened'){
      if(typeof data.on!=='boolean')throw new UpdateError('Escolha se o robô lança nas OPs reabertas.');
      return response(await mutate(db,state=>{if(data.on)state.migoReopened=true;else delete state.migoReopened;return publicState(state);}));
    }
    if(data.action==='status-now')return response(await statusNow(db),202);
    if(data.action==='email-after-file')return response(await emailAfterFile(db));
    if(data.action==='email-now')return response(await emailNow(db),202);
    if(data.action==='extra-start')return response(await startExtra(db,data),202);
    if(data.action==='extra-reverse')return response(await reverseExtra(db,data),202);
    if(data.action==='extra-settings')return response(await extraSettings(db,data));
    if(data.action==='round-claim')return response(await claimRound(db,data));
    if(data.action==='email-queue')return response(await queueEmail(db,data),202);
    if(data.action==='round-done')return response(await closeRound(db,data));
    if(data.action==='migo-release'){
      return response(await mutate(db,state=>{
        if(activeStockJob(state.job))throw new UpdateError('Aguarde a consulta atual.',409);
        if(state.job?.post&&['running','saving'].includes(state.job.status))finishJob(state,state.job,'failed','Registro sem resposta do Windows, conferido pelo administrador.');
        delete state.migoHold;
        return publicState(state);
      }));
    }
    if(data.action==='start'){
      const report=data.depot;
      if(report==='MIGO'){
        if(data.op!==undefined&&(typeof data.op!=='string'||!/^\d{8,16}$/.test(data.op)))throw new UpdateError('OP inválida.');
        return response(await startReports(db,MIGO_ROUND,undefined,'migo',{post:data.post===true,op:data.op as string|undefined,coois}),202);
      }
      if(report==='CO11N')return response(await startCo11n(db,data.op,data.post===true),202);
      if(report!=='MB51'&&report!=='SAP'&&!updaterDepot(report))throw new UpdateError('Depósito inválido.');
      return response(await startReports(db,[report]),202);
    }
    if(data.action==='disconnect'||data.action==='cancel'){
      return response(await mutate(db,state=>{
        const job=state.job;
        if(job?.status==='saving'&&activeStockJob(job))throw new UpdateError('Os relatórios estão sendo gravados. Aguarde.',409);
        if(job?.post&&job.status==='running'&&activeStockJob(job))state.migoHold={at:nowText(),message:'O registro foi interrompido pelo site com o robô rodando.'};
        if(job&&activeStockJob(job))finishJob(state,job,'failed',data.action==='disconnect'?'Conexão encerrada pelo administrador.':'Atualização cancelada. Os relatórios já gravados continuam disponíveis.');
        if(data.action==='disconnect'){
          delete state.agent;
          delete state.pair;
        }
        return {...publicState(state),ok:true};
      }));
    }
    throw new UpdateError('Ação inválida.');
  }catch(error){return response({error:(error as Error).message},error instanceof UpdateError?error.status:400);}
}
