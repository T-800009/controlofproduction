import {normalize,type Row} from './materials.ts';
import {mb51Columns} from './mb51-columns.ts';
import {orderKey} from './mb51-evidence.ts';
import type {ExtraSettings} from './extra-consumption.ts';

export const UPDATER_DEPOTS=['7000','7001','2000','1500'] as const;
export type UpdaterDepot=typeof UPDATER_DEPOTS[number];
export type SapReport=UpdaterDepot|'MB51'|'SAP'|'MIGO'|'EMAIL'|'CO11N'|'INBOX'|'ESTORNO';
export type StockJobStatus='queued'|'running'|'saving'|'complete'|'failed';
export type StockJob={id:string;depot:SapReport;status:StockJobStatus;createdAt:string;updatedAt:string;message:string;rows?:number;version?:string;agentHash?:string;orders?:string[];migo?:MigoOrder[];post?:boolean;/** Quantas vezes a conexão do SAP caiu em cada OP desta rodada. */drops?:Record<string,number>;email?:EmailJob;/** Consumo extra: qual análise e, no estorno, quais linhas dela. */extra?:{run:string;keys?:string[]};co11n?:{op:string;bom:string}};
/** Queda da conexão com o servidor do SAP: em que OP e em que passo o robô estava. */
export type SapDrop={at:string;op:string;step:string;uncertain?:boolean};
/** E-mail de faltas: teste vai só para quem está logado no Outlook. stale = relatórios que falharam antes dele. */
/** Arquivo do e-mail em base64; com cid, é imagem dentro do corpo. */
export type EmailFile={name:string;data:string;cid?:string};
/** Sem mail, marca o fim da rodada; com mail, aponta para o e-mail que o portal montou. statusOnly = rodada sem envio. */
export type EmailJob={test?:boolean;statusOnly?:boolean;dataset?:string;name?:string;mail?:string};
/** Rodada terminada, esperando um portal aberto como ADM atualizar a situação das OPs e, com `mail`, montar os e-mails do dia. */
export type RoundRequest={id:string;at:string;mail:boolean;/** Pedido pela tela: só os e-mails que faltam hoje, sem procurar consumo extra. */only?:boolean;tab?:string;claimedAt?:string;openedAt?:string;done:string[]};
export type EmailSettings={enabled:boolean;to:string[];cc:string[];/** Sai depois da primeira rodada completa a partir desta hora. */hour?:number;/** Dia (Brasília) do último envio de cada BOM: um por dia. */days?:Record<string,string>;/** BOMs que o ADM marcou (true) ou desmarcou (false) como em produção. */production?:Record<string,boolean>;/** Começo do último envio do dia. */sentAt?:string;/** O que já saiu na rodada atual; empty = em produção, mas sem OP para mostrar; finished = todas as OPs concluídas, não precisa de e-mail. */run?:{sent:string[];failed:string[];empty?:string[];finished?:string[]};last?:{at:string;status:'sent'|'skipped'|'failed';message:string}};
/** OP da MIGO, o depósito de onde sai o consumo e a BOM do site a que ela pertence. */
export type MigoOrder={op:string;depot:string;bom:string;dataset?:string;/** Materiais que o robô estornou por consumo extra: a MIGO não consome de novo. */skip?:string[];/** Veio do BOM × VIN, e não da marca amarela. */line?:boolean;forecast?:boolean;/** Entrou pela escolha de 10, 20, 30 ou todas: sem marca amarela e fora do BOM × VIN. */extra?:boolean;/** Estava Concluída e a conferência achou falta. */reopened?:boolean};
/** Quais OPs de BC12 e BC10 a MIGO pega: só as amarelas, até o último chassi do BOM × VIN, as próximas 10/20/30 ou todas as abertas. */
export const MIGO_SCOPES=['yellow','line',10,20,30,'all'] as const;
export type MigoScope=typeof MIGO_SCOPES[number];
/** Seguir a linha: a MIGO também pega as OPs até o último chassi do BOM × VIN. */
export type LineSettings={enabled:boolean;at?:string;error?:string;tryingAt?:string;skip?:Record<string,string>};
/** Apontamento na CO11N. "ready" = a tela conferiu e nada foi gravado; "posted" = o SAP confirmou a gravação. */
export type Co11nField={name:string;label:string;value:string};
export type Co11nResult={id:string;op:string;bom:string;createdAt:string;post:boolean;status:'ready'|'posted'|'review'|'error'|'uncertain';message:string;fields:Co11nField[]};
/** Depósito de consumo por modelo: BC12 → 7000, BC10 → 7001. */
export function migoDepot(name:string):string|null{const text=String(name||'').toUpperCase();if(/BC12/.test(text))return '7000';if(/BC10/.test(text))return '7001';return null;}
/** Resultado por OP. Só "posted" foi lançado no SAP, com o documento; "uncertain" = o SAP não confirmou. */
export type MigoLine={line:number;material:string;description:string;proposed:number|null;consumed?:number|null;unit:string;depot:string;state:'ok'|'partial'|'deficit'|'error'|'held'|'unknown';message:string};
export type MigoResult={op:string;depot:string;bom:string;status:'posted'|'checked'|'error'|'empty'|'uncertain';document?:string;message:string;lines:MigoLine[];/** A lista não chegou ao fim (conector antigo parava na linha 400). */cut?:boolean};
/** Falta por OP que o BOM × OP mostra logo depois da MIGO. */
export type MigoOpenItem={material:string;description:string;unit:string;missing:number|null;depot:string;reason:string;inBom:boolean};
export type MigoOpenOrder={at:string;document?:string;items:MigoOpenItem[]};
export type MigoSchedule={enabled:boolean;nextAt:string;lastQueuedAt?:string;post?:boolean};
/** Registro sem confirmação: nada mais é registrado até o ADM conferir a MB51. */
export type MigoHold={at:string;message:string};
/** Uma BOM na lista "Em produção" do e-mail. */
export type EmailBomStatus={dataset:string;name:string;on:boolean;ops:number;waiting:number;complete:number;sent:boolean};
/** Com todas as OPs concluídas não há o que cobrar: a BOM fica sem o e-mail do dia. */
export const allComplete=(bom:{ops:number;complete:number})=>bom.ops>0&&bom.complete===bom.ops;
/** Dia e hora em Brasília, onde a rotina do dia começa e termina. */
export function brazilClock(now=new Date()):{day:string;hour:number}{
  const parts=Object.fromEntries(new Intl.DateTimeFormat('en-CA',{timeZone:'America/Sao_Paulo',year:'numeric',month:'2-digit',day:'2-digit',hour:'2-digit',hourCycle:'h23'}).formatToParts(now).map(part=>[part.type,part.value]));
  return {day:`${parts.year}-${parts.month}-${parts.day}`,hour:Number(parts.hour)};
}
export const EMAIL_HOUR=7;
/** O que acontece com o e-mail do dia depois de uma MB51 enviada em arquivo. */
export type FileMail='off'|'sent'|'finished'|'offline'|'old'|'hour'|'busy'|'started';
/** O que a última rodada mudou na situação das OPs. */
export type StatusRound={at:string;waiting:number;complete:number;failed:string[]};
export const STOCK_SCHEDULE_HOURS=[1,2,4,5] as const;
export type StockScheduleHours=typeof STOCK_SCHEDULE_HOURS[number];
export type StockSchedule={hours:StockScheduleHours;nextAt:string;lastQueuedAt?:string};
/** OPs que o robô coloca na MB51: as do BOM × OP que ainda não estão Concluídas. */
export type Mb51Orders={orders:string[];boms:{name:string;orders:string[]}[];complete:number;recheck?:string[]};
export type UpdaterStatus={connected:boolean;migoReopened?:boolean;agentExpiresAt:string|null;lastSeen:string|null;job:StockJob|null;protocol?:number;remaining?:SapReport[];activity?:StockJob[];reports?:Partial<Record<SapReport,StockJob>>;schedule?:StockSchedule;migo?:MigoSchedule;migoScope?:MigoScope;migoReady?:boolean;migoProvenAt?:string;migoHold?:MigoHold;drops?:SapDrop[];co11nReady?:boolean;line?:Pick<LineSettings,'enabled'|'at'|'error'>;emailReady?:boolean;statusRound?:StatusRound;email?:Pick<EmailSettings,'enabled'|'to'|'cc'|'last'>&{hour:number;/** A rodada acabou e o portal ainda vai montar os e-mails do dia. */waiting?:boolean;/** Todas as BOMs que tinham o que enviar já saíram hoje. */sentToday?:boolean;/** A MB51 enviada em arquivo já foi conferida e o e-mail espera o robô ou a hora. */held?:boolean};/** Consumo extra do CHECK BOMS. */extra?:ExtraSettings;extraReady?:boolean;extraProvenAt?:string};
export function updaterDepot(value:unknown):value is UpdaterDepot{return UPDATER_DEPOTS.includes(value as UpdaterDepot);}
export function activeStockJob(job:StockJob|null|undefined,now=Date.now()){return !!job&&['queued','running','saving'].includes(job.status)&&now-Date.parse(job.createdAt)<(job.depot==='MIGO'||job.depot==='ESTORNO'?65:25)*60_000;}

/** Keep the original SAP document fields used in BOM × OP and its MIGO evidence. */
export function sapMb51Rows(matrix:unknown,orders:readonly string[]):Row[]{
 if(!Array.isArray(matrix)||matrix.length<2||matrix.length>100_001||!Array.isArray(matrix[0])||matrix[0].length>160)throw Error('A MB51 deve conter o cabeçalho e os movimentos exportados.');
 const headers=matrix[0],columns=mb51Columns(headers).filter(column=>column.name!=='Chave material + OP');
 const has=(name:string)=>columns.some(column=>column.name===name);
 // Há layout da MB51 sem UM básica: a conta usa a unidade da BOM, como já faz com a planilha e o arquivo enviado.
 if(!has('Centro')||!has('Depósito'))throw Error('A MB51 precisa trazer Centro e Depósito.');
 const allowed=new Set(orders.map(orderKey));
 return matrix.slice(1).map((cells:unknown,index:number)=>{
  if(!Array.isArray(cells)||cells.length!==headers.length)throw Error(`Linha ${index+2} incompleta na MB51.`);
  const row:Row={};
  for(const {name,index:column} of columns){
   const value=cells[column];
   if(value!=null&&typeof value!=='string'&&typeof value!=='number'||typeof value==='string'&&value.length>240)throw Error(`Célula inválida na linha ${index+2} da MB51.`);
   row[name]=value??'';
  }
  const op=orderKey(row.Ordem),movement=String(row['Tipo de movimento']).trim().replace(/\.0+$/,'');
  const quantity=row.Quantidade;
  if(!allowed.has(op)||String(row.Centro).trim().toUpperCase()!=='BR02'||!String(row.Material).trim()||has('UM básica')&&!String(row['UM básica']).trim()||!['261','262'].includes(movement)||typeof quantity!=='number'||!Number.isFinite(quantity)||Math.abs(quantity)>1e12){
   throw Error(`A linha ${index+2} da MB51 não corresponde às OPs do BOM × OP e aos movimentos 261/262 de BR02.`);
  }
  row.Ordem=op;
  row['Tipo de movimento']=movement;
  return row;
 });
}

/** Accept the canonical, validated MB52 table from the Windows connector. */
export function stockUpdaterRows(matrix:unknown,depot:UpdaterDepot):Row[]{
 if(!Array.isArray(matrix)||matrix.length<2||matrix.length>20_001||!Array.isArray(matrix[0]))throw Error('A MB52 precisa conter cabeçalho e de 1 a 20.000 materiais.');
 const headers=matrix[0];
 const required=['Material','Centro','Depósito','UM básica','Utilização livre'];
 const optional=['Texto breve material','Val.utiliz.livre','Localização'];
 const columns=new Map<string,number>();
 for(const name of [...required,...optional]){
  const found=headers.flatMap((value:unknown,index:number)=>normalize(value)===normalize(name)?[index]:[]);
  if(found.length>1||!found.length&&required.includes(name))throw Error(`Confira a coluna ${name} da MB52.`);
  if(found.length)columns.set(name,found[0]);
 }
 const text=(row:unknown[],name:string,max=240)=>{const index=columns.get(name),value=index===undefined?'':row[index];if(value!==undefined&&value!==null&&typeof value!=='string'&&typeof value!=='number')throw Error('Há uma célula inválida na MB52.');const out=String(value??'').trim();if(out.length>max||/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/.test(out))throw Error('Há um texto inválido na MB52.');return out;};
 return matrix.slice(1).map((row:unknown,index:number)=>{
  if(!Array.isArray(row)||row.length!==headers.length)throw Error(`Linha ${index+2} incompleta na MB52.`);
  const material=text(row,'Material',80),center=text(row,'Centro',8),sourceDepot=text(row,'Depósito',8),unit=text(row,'UM básica',16);
  if(!material||!unit||center!=='BR02'||sourceDepot!==depot)throw Error(`A linha ${index+2} não corresponde ao centro BR02 e depósito ${depot}.`);
  const quantity=row[columns.get('Utilização livre')!],value=columns.has('Val.utiliz.livre')?row[columns.get('Val.utiliz.livre')!]:null;
  if(typeof quantity!=='number'||!Number.isFinite(quantity)||Math.abs(quantity)>1e12)throw Error(`Quantidade inválida na linha ${index+2}.`);
  if(value!==null&&value!==''&&(typeof value!=='number'||!Number.isFinite(value)||Math.abs(value)>1e15))throw Error(`Valor inválido na linha ${index+2}.`);
  return {id:String(index+2),material,description:text(row,'Texto breve material'),center,depot,unit,quantity,value:value===''?null:value,location:text(row,'Localização')};
 });
}
