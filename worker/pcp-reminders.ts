import {pendingScrapSignature,scrapReminderLink,type PendingSignature,type ReminderPreview} from '../lib/pcp-operations.ts';
import {SLOTS,type ScrapForm} from '../lib/scrap-form.ts';
import type {PortalDatabase} from './database';
import {getScrapForm,listScrapForms} from './scrap-forms';
import {missingTable,schemaGate} from './schema-gate.ts';

export type ReminderEnv={PCP_SCRAP_EMAIL?:string;PCP_EMAIL_TOKEN?:string;PCP_REMINDER_CRON?:string};
type Settings={accountId:string;sender:string;fromDate:string;delayHours:number;contacts:Map<string,string>};
const ORIGIN='https://controlofproduction.wesleyoriginal31.workers.dev';
const email=(value:unknown):value is string=>typeof value==='string'&&value.length<=254&&/^[^\s@<>,;]+@[^\s@<>,;]+\.[a-z]{2,}$/i.test(value);
const identity=(slot:string,name:string)=>JSON.stringify([slot,name.trim().replace(/\s+/g,' ').toLowerCase()]);
const keyOf=(item:PendingSignature)=>JSON.stringify([item.id,identity(item.slot,item.name)]);
const reminderSchema=schemaGate(db=>db.prepare(`
 CREATE TABLE IF NOT EXISTS pcp_scrap_reminders (
   key TEXT PRIMARY KEY, status TEXT NOT NULL, attempted_at TEXT NOT NULL
 )
`).run());

function settings(env:ReminderEnv):Settings|null{
 if(!env.PCP_EMAIL_TOKEN?.trim()||!env.PCP_REMINDER_CRON?.trim())return null;
 try{
  const {accountId,sender,fromDate,delayHours,contacts}=JSON.parse(env.PCP_SCRAP_EMAIL||'');
  if(typeof accountId!=='string'||!/^[a-f0-9]{32}$/i.test(accountId)||!email(sender)||
   typeof fromDate!=='string'||!/^\d{4}-\d{2}-\d{2}$/.test(fromDate)||!Number.isFinite(Date.parse(fromDate))||
   !Number.isInteger(delayHours)||delayHours<1||delayHours>168||!Array.isArray(contacts)||!contacts.length||contacts.length>100)return null;
  const map=new Map<string,string>();
  for(const contact of contacts){
   if(!contact||!SLOTS.some(slot=>slot.id===contact.slot)||typeof contact.name!=='string'||
      contact.name.trim().split(/\s+/).length<2||!email(contact.email))return null;
   const key=identity(contact.slot,contact.name);
   if(map.has(key))return null;
   map.set(key,contact.email);
  }
  return {accountId,sender,fromDate,delayHours,contacts:map};
 }catch{return null;}
}

async function pending(db:PortalDatabase){
 const forms=await listScrapForms(db,'scrap') as ScrapForm[];
 return forms.map(pendingScrapSignature).filter((item):item is PendingSignature=>item!==null);
}

export async function scrapReminderPreview(db:PortalDatabase,env:ReminderEnv):Promise<ReminderPreview>{
 const items=await pending(db),config=settings(env);
 const visible=items.slice(0,30);
 const deliveries=new Map<string,string>();
 if(visible.length){
  try{
   const rows=await db.prepare(`SELECT key,status FROM pcp_scrap_reminders WHERE key IN (${visible.map(()=>'?').join(',')})`)
    .bind(...visible.map(keyOf)).all<{key:string;status:string}>();
   for(const row of rows.results)deliveries.set(row.key,row.status);
  }catch(error){if(!missingTable(error,'pcp_scrap_reminders'))throw error;}
 }
 return {total:items.length,configured:!!config,items:visible.map(item=>({...item,
  contactConfirmed:!!config?.contacts.has(identity(item.slot,item.name)),delivery:deliveries.get(keyOf(item)),
 }))};
}

export function isScrapReminderCron(env:ReminderEnv,cron:string){
 return Boolean(cron&&cron===env.PCP_REMINDER_CRON?.trim()&&settings(env));
}

/** Only the next required, unsigned stage is eligible. The date bounds the authorized backlog. */
function eligible(item:PendingSignature,config:Settings,now:number){
 return !item.review&&item.issuedAt.slice(0,10)>=config.fromDate&&
  now-Date.parse(item.readySince)>=config.delayHours*3600_000&&config.contacts.has(identity(item.slot,item.name));
}

async function deliver(env:ReminderEnv,config:Settings,item:PendingSignature,to:string,send:typeof fetch){
 const response=await send(`https://api.cloudflare.com/client/v4/accounts/${config.accountId}/email/sending/send`,{
  method:'POST',signal:AbortSignal.timeout(10000),
  headers:{Authorization:'Bearer '+env.PCP_EMAIL_TOKEN!.trim(),'Content-Type':'application/json'},
  body:JSON.stringify({from:config.sender,to,subject:`Assinatura pendente · ${item.number}`,
   text:`Olá, ${item.name}.\n\nO formulário ${item.number} está aguardando a sua assinatura na etapa ${item.stage}. Abra a versão atual pelo Controle de Produção e confira o documento.\n\n${ORIGIN}${scrapReminderLink(item.id)}\n\nObrigado,\nControle de Produção`,
  }),
 });
 if(!response.ok)return false;
 const result=await response.json() as {success?:boolean;result?:{delivered?:string[];queued?:string[]}};
 return result.success===true&&[...(result.result?.delivered||[]),...(result.result?.queued||[])].some(address=>address.toLowerCase()===to.toLowerCase());
}

export async function runScrapReminders(db:PortalDatabase,env:ReminderEnv,now=Date.now(),send:typeof fetch=fetch){
 const config=settings(env);
 if(!config)return {attempted:0,accepted:0};
 const items=(await pending(db)).filter(item=>eligible(item,config,now)).sort((a,b)=>a.issuedAt.localeCompare(b.issuedAt));
 if(!items.length)return {attempted:0,accepted:0};
 await reminderSchema.write(db);
 let attempted=0,accepted=0;
 for(const item of items){
  if(attempted>=10)break;
  const key=keyOf(item);
  const claim=await db.prepare("INSERT OR IGNORE INTO pcp_scrap_reminders (key,status,attempted_at) VALUES (?,'reserved',?)")
   .bind(key,new Date(now).toISOString()).run();
  if(!claim.meta.changes)continue;
  attempted++;
  const latest=await getScrapForm(db,item.id,'scrap') as ScrapForm|null;
  const next=latest&&pendingScrapSignature(latest);
  let status='changed';
  if(next&&keyOf(next)===key&&eligible(next,config,now)){
   // A timeout can mean the provider accepted the message. Keep the claim to avoid duplicates.
   const to=config.contacts.get(identity(next.slot,next.name))!;
   status=await deliver(env,config,next,to,send).catch(()=>false)?'accepted':'review';
   if(status==='accepted')accepted++;
  }
  await db.prepare('UPDATE pcp_scrap_reminders SET status=? WHERE key=?').bind(status,key).run();
 }
 return {attempted,accepted};
}
