import type {PortalDatabase} from './database';
import {schemaGate} from './schema-gate.ts';
import {sameOrigin,type Access} from './auth';
import {allowRequest} from './rate-limit';
import {ensureSchema,list,listOpStatuses,read,save,saveSapMb51,SAP_MB51_ID} from './storage';
import {stockModule} from '../lib/stock-modules.ts';
import {
  activeStockJob,sapMb51Rows,sapOrders,stockUpdaterRows,updaterDepot,UPDATER_DEPOTS,
  STOCK_SCHEDULE_HOURS,migoDepot,type MigoLine,type MigoOrder,type MigoResult,type MigoSchedule,type SapReport,type StockJob,type StockSchedule,type StockScheduleHours,type UpdaterStatus,
} from '../lib/stock-updater.ts';
import {connectorZip} from '../lib/connector-zip.ts';
import {CONNECTOR_FILES} from './stock-connector-source';

type Agent={hash:string;expires:number;seen:number;protocol?:number;paired?:number;migo?:boolean};
/** A conexão do Windows se renova a cada contato (8 h de folga), até 30 dias após o pareamento. */
const AGENT_WINDOW=8*3600_000,AGENT_MAX=30*24*3600_000;
function touchAgent(agent:Agent,now=Date.now()){agent.seen=now;agent.expires=Math.max(agent.expires,Math.min((agent.paired??agent.expires-AGENT_WINDOW)+AGENT_MAX,now+AGENT_WINDOW));}
type State={
  pair?:{hash:string;expires:number};
  agent?:Agent;
  job?:StockJob;
  coois?:{orders:string[];name:string;updatedAt:string};
  queue?:StockJob[];
  activity?:StockJob[];
  reports?:Partial<Record<SapReport,StockJob>>;
  schedule?:StockSchedule;
  migo?:MigoSchedule;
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
const label=(report:SapReport)=>report==='SAP'?'a conexão SAP':report==='MB51'?'a MB51':report==='MIGO'?'a simulação da MIGO':`a MB52 do depósito ${report}`;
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
  const {orders,version,agentHash,...publicJob}=job;
  return publicJob;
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
    coois:state.coois?{name:state.coois.name,count:state.coois.orders.length,updatedAt:state.coois.updatedAt}:undefined,
    remaining:activeStockJob(job)?state.queue?.map(next=>next.depot):[],
    activity:state.activity?.map(summary)||(job?.status==='complete'?[job]:[]),reports:state.reports,schedule:state.schedule,migo:state.migo,migoReady:!!state.agent?.migo,
  };
}
function finishJob(state:State,job:StockJob,status:'complete'|'failed',message:string,rows?:number){
  const finished={...summary(job),agentHash:job.agentHash,status,message,rows,updatedAt:nowText()};
  state.activity=[finished,...(state.activity||[])].slice(0,20);
  if(status==='complete')state.reports={...state.reports,[job.depot]:summary(finished)};
  const next=status==='complete'?state.queue?.shift():undefined;
  if(next){
    state.job={...next,createdAt:nowText(),updatedAt:nowText()};
  }else{
    state.job=finished;
    state.queue=[];
  }
}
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
export async function stockUpdaterAgentRoute(req:Request,db:PortalDatabase):Promise<Response>{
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
      // O conector novo avisa que sabe simular a MIGO; o antigo não recebe esse pedido.
      const pollData=await body(req).catch(()=>({} as Record<string,unknown>));
      const migoReady=Array.isArray(pollData.features)&&pollData.features.includes('migo-sim');
      if(migoReady!==!!agent.migo){await mutate(db,next=>{agentOf(next,digest).migo=migoReady;});({state}=await current(db));agent=agentOf(state,digest);}
      if(!scheduleDue(state)&&migoDue(state)){
        await startReports(db,migoRound(state),digest,'migo');
        ({state}=await current(db));
        agent=agentOf(state,digest);
      }
      if(scheduleDue(state)){
        // A conexão autorizada que está batendo ponto pode receber o lote vencido.
        await startReports(db,['MB51',...UPDATER_DEPOTS],digest);
        ({state}=await current(db));
        agent=agentOf(state,digest);
      }
      if(state.job?.status!=='queued'||!activeStockJob(state.job)){
        if(Date.now()-agent.seen>=30_000)await mutate(db,next=>{touchAgent(agentOf(next,digest));});
        return response({job:null});
      }
      const claimed=await mutate(db,next=>{
        touchAgent(agentOf(next,digest));
        const job=next.job;
        if(job?.status!=='queued'||!activeStockJob(job))return null;
        next.job={...job,status:'running',agentHash:digest,updatedAt:nowText(),message:`Executando ${label(job.depot)} no Windows…`};
        return {id:job.id,depot:job.depot,plant:'BR02',...(job.orders?{orders:job.orders}:{}),...(job.migo?{migo:job.migo.map(({op,depot})=>({op,depot}))}:{})};
      });
      return response({job:claimed});
    }
    const data=await body(req);
    if(action==='progress'||action==='fail'){
      await mutate(db,state=>{
        const job=runningJob(state,data.id,digest);
        if(job.status==='saving')throw new UpdateError('Os relatórios estão sendo gravados. Aguarde.',409);
        state.agent!.seen=Date.now();
        if(action==='fail')finishJob(state,job,'failed',cleanText(data.error||'A consulta não foi concluída no SAP.',500));
        else{
          job.message=cleanText(data.message||`Consultando ${label(job.depot)}…`,240);
          job.updatedAt=nowText();
        }
      });
      return response({ok:true});
    }
    if(action==='complete')return await completeJob(db,data,digest);
    throw new UpdateError('Rota não encontrada.',404);
  }catch(error){return response({error:(error as Error).message},error instanceof UpdateError?error.status:400);}
}

const migoSchema=schemaGate(db=>db.prepare('CREATE TABLE IF NOT EXISTS migo_simulations(id TEXT PRIMARY KEY NOT NULL,created_at TEXT NOT NULL,payload TEXT NOT NULL)').run());
const num=(value:unknown)=>{const n=typeof value==='number'?value:Number(String(value??'').trim().replace(/\./g,'').replace(',','.'));return Number.isFinite(n)?n:null;};
/** Confere o que o Windows mandou: só OPs pedidas, textos curtos, nunca mais de 400 linhas por OP. */
export function migoResults(raw:unknown,orders:MigoOrder[]):MigoResult[]{
  if(!Array.isArray(raw))throw new UpdateError('O Windows não enviou o resultado da simulação da MIGO.');
  const asked=new Map(orders.map(order=>[order.op,order]));
  return raw.slice(0,orders.length).map((entry:any)=>{
    const order=asked.get(String(entry?.op||''));
    if(!order)throw new UpdateError('A simulação da MIGO trouxe uma OP que não foi pedida.');
    const lines=(Array.isArray(entry.lines)?entry.lines:[]).slice(0,400).map((line:any,index:number):MigoLine=>({
      line:Number.isInteger(line?.line)?line.line:index+1,material:cleanText(line?.material||'',40),description:cleanText(line?.description||'',120),
      proposed:num(line?.proposed),unit:cleanText(line?.unit||'',8),depot:cleanText(line?.depot||order.depot,8),
      state:['ok','deficit','error'].includes(line?.state)?line.state:'unknown',message:cleanText(line?.message||'',300),
    }));
    const status=entry?.status==='checked'||entry?.status==='empty'?entry.status:'error';
    return {op:order.op,depot:order.depot,bom:order.bom,status,message:cleanText(entry?.message||'',500),lines};
  });
}
async function completeMigo(db:PortalDatabase,state:State,job:StockJob,data:{id?:unknown;rows?:unknown},digest:string){
  const results=migoResults(data.rows,job.migo||[]);
  await migoSchema.write(db);
  const createdAt=nowText();
  await db.prepare('INSERT OR REPLACE INTO migo_simulations(id,created_at,payload) VALUES(?,?,?)').bind(job.id,createdAt,JSON.stringify({id:job.id,createdAt,results})).run();
  // Guarda as últimas 48 simulações (2 dias de rodadas de 1 hora).
  await db.prepare('DELETE FROM migo_simulations WHERE id NOT IN (SELECT id FROM migo_simulations ORDER BY created_at DESC LIMIT 48)').run();
  const lines=results.reduce((sum,result)=>sum+result.lines.length,0),deficit=results.reduce((sum,result)=>sum+result.lines.filter(line=>line.state==='deficit').length,0);
  await mutate(db,next=>{
    const active=runningJob(next,data.id,digest);
    finishJob(next,active,'complete',`Simulação da MIGO: ${results.length} OPs, ${lines} linhas, ${deficit} sem saldo. Nada foi registrado.`,lines);
    next.agent!.seen=Date.now();
  });
  void state;
  return response({ok:true,rows:lines,updatedAt:createdAt});
}
export async function latestMigoSimulation(db:PortalDatabase){
  await migoSchema.read(db);
  const row=await db.prepare('SELECT payload FROM migo_simulations ORDER BY created_at DESC LIMIT 1').first<{payload:string}>().catch(()=>null);
  return row?JSON.parse(row.payload):null;
}
async function completeJob(db:PortalDatabase,data:{id?:unknown;rows?:unknown},digest:string){
  const {state}=await current(db);
  agentOf(state,digest);
  const previous=state.activity?.find(job=>job.id===data.id)||state.job;
  if(previous&&previous.id===data.id&&previous.agentHash===digest&&previous.status==='complete')return response({ok:true,rows:previous.rows});
  const job=runningJob(state,data.id,digest);
  if(job.status==='saving')throw new UpdateError('Os relatórios estão sendo gravados. Aguarde.',409);
  const report=job.depot;
  if(report==='MIGO')return completeMigo(db,state,job,data,digest);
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
        ?await saveSapMb51(db,rows,job.orders!,job.id,job.version)
        :await save(db,{id:report,name:stockModule(report)!.name,revision:'',source:`SAP · MB52 · BR02 · depósito ${report}`,version:job.version,stockOrigin:'sap-agent',stockJobId:job.id,rows});
      updatedAt=saved.updatedAt||updatedAt;
    }
    await mutate(db,next=>{
      const active=runningJob(next,data.id,digest);
      finishJob(next,active,'complete',report==='SAP'?'Sessão SAP disponível.':`${rows.length.toLocaleString('pt-BR')} linhas de ${report} gravadas no portal.`,rows.length);
      next.agent!.seen=Date.now();
    });
    return response({ok:true,rows:rows.length,updatedAt});
  }catch(error){
    await mutate(db,next=>{
      if(next.job?.id===job.id&&next.job.status==='saving')finishJob(next,next.job,'failed',cleanText((error as Error).message,500));
    }).catch(()=>{});
    throw error;
  }
}

/** Rodada completa: MIGO e, depois dela, MB51 (se houver COOIS) e os depósitos. */
const migoRound=(state:State):SapReport[]=>['MIGO',...(state.coois?.orders.length?['MB51' as const]:[]),...UPDATER_DEPOTS];
function migoDue(state:State){
  return Boolean(state.migo?.enabled&&Date.parse(state.migo.nextAt)<=Date.now()&&!activeStockJob(state.job)&&state.agent?.migo);
}
/** OPs marcadas "Aguardando Warehouse" no BOM × OP, com o depósito de consumo pelo modelo da BOM (BC12 → 7000, BC10 → 7001). */
export async function migoOrders(db:PortalDatabase):Promise<{orders:MigoOrder[];skipped:number}>{
  const boms=(await list(db)).filter((bom:any)=>bom.version!=='seed'&&String(bom.id).startsWith('consumo:')&&Array.isArray(bom.ops)&&bom.ops.length);
  const orders:MigoOrder[]=[],seen=new Set<string>();let skipped=0;
  for(const bom of boms as any[]){
    const depot=migoDepot(`${bom.name} ${bom.revision}`);
    const {statuses}=await listOpStatuses(db,bom.id).catch(()=>({statuses:{} as Record<string,{status:string}>}));
    for(const op of bom.ops as string[]){
      if(!/^\d{8,16}$/.test(op)||statuses[op]?.status!=='waiting'||seen.has(op))continue;
      seen.add(op);
      if(depot)orders.push({op,depot,bom:cleanText(`${bom.name} ${bom.revision}`,80)});else skipped++;
    }
  }
  orders.sort((a,b)=>a.op.localeCompare(b.op));
  return {orders:orders.slice(0,MIGO_MAX_ORDERS),skipped};
}
const MIGO_MAX_ORDERS=60;
function scheduleDue(state:State){
  return Boolean(state.schedule&&Date.parse(state.schedule.nextAt)<=Date.now()&&!activeStockJob(state.job)&&
    state.coois?.orders.length&&(state.agent?.protocol||1)>=2);
}
/**
 * OPs em andamento: as OPs das BOMs cadastradas que não estão marcadas como
 * Concluída no BOM × OP. A MB51 consulta só elas (dentro da COOIS, quando a
 * COOIS as traz), em vez de todas as OPs da COOIS.
 */
export async function activeMb51Orders(db:PortalDatabase,coois:string[]):Promise<{orders:string[];basis:'active'|'coois'}>{
  const boms=(await list(db)).filter((bom:any)=>bom.version!=='seed'&&String(bom.id).startsWith('consumo:')&&Array.isArray(bom.ops)&&bom.ops.length);
  const active=new Set<string>();
  for(const bom of boms){
    const {statuses}=await listOpStatuses(db,bom.id).catch(()=>({statuses:{} as Record<string,{status:string}>}));
    for(const op of bom.ops as string[])if(/^\d{8,16}$/.test(op)&&statuses[op]?.status!=='complete')active.add(op);
  }
  if(!active.size)return {orders:coois,basis:'coois'};
  const inCoois=coois.filter(op=>active.has(op));
  return {orders:(inCoois.length?inCoois:[...active].sort()).slice(0,2500),basis:'active'};
}
async function startReports(db:PortalDatabase,reports:SapReport[],scheduledAgent?:string,kind:'stock'|'migo'='stock'){
  await ensureSchema(db);
  const migo=reports.includes('MIGO')?await migoOrders(db):null;
  const mb51=reports.includes('MB51')?await activeMb51Orders(db,(await current(db)).state.coois?.orders||[]):null;
  const versions=await Promise.all(reports.map(report=>db.prepare('SELECT generation FROM datasets WHERE id=?').bind(datasetId(report)).first<{generation:string}>()));
  return mutate(db,state=>{
    if(scheduledAgent){
      const agent=agentOf(state,scheduledAgent);
      if(kind==='migo'?!migoDue(state):!scheduleDue(state))return publicState(state);
      agent.seen=Date.now();
    }else if(!publicState(state).connected)throw new UpdateError('Conecte o Windows com o SAP aberto antes de atualizar.',409);
    if(activeStockJob(state.job))throw new UpdateError('Já existe uma consulta em andamento. Aguarde a conclusão.',409);
    if(reports.some(report=>!updaterDepot(report))&&(state.agent!.protocol||1)<2)throw new UpdateError('Baixe a versão atual do conector Windows para usar a MB51 e testar o SAP.',409);
    if(reports.includes('MB51')&&!state.coois?.orders.length)throw new UpdateError('Carregue a COOIS para selecionar as OPs da MB51.',409);
    if(reports.includes('MIGO')){
      if(!state.agent?.migo)throw new UpdateError('Baixe o conector Windows atual para simular a MIGO.',409);
      if(!migo?.orders.length){
        if(scheduledAgent&&state.migo)state.migo={...state.migo,lastQueuedAt:nowText(),nextAt:new Date(Date.now()+3600_000).toISOString()};
        if(scheduledAgent)return publicState(state);
        throw new UpdateError('Nenhuma OP de BC12 ou BC10 está em “Aguardando Warehouse” no BOM × OP.',409);
      }
    }
    const jobs=reports.map((report,index):StockJob=>({
      id:crypto.randomUUID(),depot:report,status:'queued',createdAt:nowText(),updatedAt:nowText(),
      message:report==='MIGO'?`Aguardando o Windows simular a MIGO de ${migo!.orders.length} OPs (sem registrar)…`:report==='MB51'&&mb51?.basis==='active'?`Aguardando o Windows executar a MB51 de ${mb51.orders.length} OPs em andamento…`:`Aguardando o Windows executar ${label(report)}…`,
      version:versions[index]?.generation||(report==='MB51'?'new':'seed'),
      ...(report==='MB51'?{orders:mb51?.orders.length?mb51.orders:state.coois!.orders}:{}),
      ...(report==='MIGO'?{migo:migo!.orders}:{}),
    }));
    state.job=jobs[0];
    state.queue=jobs.slice(1);
    if(scheduledAgent&&kind==='migo'&&state.migo)state.migo={...state.migo,lastQueuedAt:nowText(),nextAt:new Date(Date.now()+3600_000).toISOString()};
    else if(scheduledAgent&&state.schedule)state.schedule={...state.schedule,lastQueuedAt:nowText(),
      nextAt:new Date(Date.now()+state.schedule.hours*3600_000).toISOString()};
    return publicState(state);
  });
}

export async function stockUpdaterRoute(req:Request,db:PortalDatabase,access:Access):Promise<Response>{
  try{
    if(access.role!=='admin'||access.via!=='password')throw new UpdateError('Somente o administrador pode atualizar os saldos pelo SAP.',403);
    const url=new URL(req.url);
    if(req.method==='GET'){
      // O conector baixado fala com o endereço de onde foi baixado (o site atual).
      if(url.pathname.endsWith('/connector'))return new Response(connectorZip({...CONNECTOR_FILES,'connector.js':CONNECTOR_FILES['connector.js'].replace(/var PORTAL="https:\/\/[^"]+"/,'var PORTAL='+JSON.stringify(url.origin))}) as unknown as BodyInit,{
        headers:{'Content-Type':'application/zip','Content-Disposition':'attachment; filename="Atualizar-Saldos-Windows.zip"','Cache-Control':'no-store'},
      });
      const report=url.searchParams.get('report');
      if(report==='MIGO')return response({simulation:await latestMigoSimulation(db)});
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
    if(data.action==='coois'){
      const orders=sapOrders(data.orders);
      const name=cleanText(data.name,160)||'COOIS';
      return response(await mutate(db,state=>{
        if(activeStockJob(state.job))throw new UpdateError('Aguarde a atualização atual para trocar as OPs.',409);
        state.coois={orders,name,updatedAt:nowText()};
        return publicState(state);
      }));
    }
    if(data.action==='start-all')return response(await startReports(db,['MB51',...UPDATER_DEPOTS]),202);
    if(data.action==='schedule'){
      if(typeof data.enabled!=='boolean')throw new UpdateError('Informe se a rotina automática deve ficar ativa.');
      const hours=data.hours as StockScheduleHours;
      if(data.enabled&&!STOCK_SCHEDULE_HOURS.includes(hours))throw new UpdateError('Escolha 1, 2, 4 ou 5 horas.');
      return response(await mutate(db,state=>{
        if(data.enabled){
          if(!state.coois?.orders.length)throw new UpdateError('Carregue a COOIS antes de ativar a rotina da MB51.',409);
          if(state.schedule?.hours!==hours)state.schedule={hours,nextAt:nowText()};
        }else delete state.schedule;
        return publicState(state);
      }));
    }
    if(data.action==='migo-schedule'){
      if(typeof data.enabled!=='boolean')throw new UpdateError('Informe se a simulação automática deve ficar ativa.');
      return response(await mutate(db,state=>{
        if(data.enabled){if(!state.migo?.enabled)state.migo={enabled:true,nextAt:nowText()};}
        else delete state.migo;
        return publicState(state);
      }));
    }
    if(data.action==='start'){
      const report=data.depot;
      if(report==='MIGO')return response(await startReports(db,migoRound((await current(db)).state)),202);
      if(report!=='MB51'&&report!=='SAP'&&!updaterDepot(report))throw new UpdateError('Depósito inválido.');
      return response(await startReports(db,[report]),202);
    }
    if(data.action==='disconnect'||data.action==='cancel'){
      return response(await mutate(db,state=>{
        const job=state.job;
        if(job?.status==='saving'&&activeStockJob(job))throw new UpdateError('Os relatórios estão sendo gravados. Aguarde.',409);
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
