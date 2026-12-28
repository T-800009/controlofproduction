import type {PortalDatabase} from './database';
import type {PortalRole} from './auth';
import {initial,ensureReadSchema,entryRows} from './storage';
import {missingTable,schemaGate} from './schema-gate';
import {MAX_PDF_BYTES,SCRAP_QUALITY_LEAD,accepted,acceptAttached,acceptOriginal,assignScrapQuality,isIsoDate,isTranscription,roundPrices,sanitizeFormData,sanitizeSignatures,signatureProgress,statusFromSignatures,type DocKind,type ScrapFileMeta,type ScrapForm,type ScrapPdfReview,type ScrapSignature,type ScrapStatus} from '../lib/scrap-form';
import {sanitizeCcData,type CcForm} from '../lib/cc-form';
import {bytesToBase64} from '../lib/base64';

/**
 * Scrap Form e FO.FI.C.007 (baixa em centro de custo): formulários, versões do
 * PDF (gerado e devolvido com assinaturas) e consulta de descrição/classe nas
 * BOMs cadastradas. Cada tipo tem sua tabela e sua numeração (SCRAP-… / CC-…);
 * os PDFs dos dois ficam em scrap_files.
 * O PDF é guardado em partes de texto base64 (limite de linha do D1/Turso).
 * A devolução pelo perfil Consulta também confere o arquivo no servidor:
 * conteúdo do formulário, assinaturas reais e preservação das já recebidas.
 */
const scrapTables=schemaGate(db=>db.batch([
  db.prepare("CREATE TABLE IF NOT EXISTS scrap_forms(id TEXT PRIMARY KEY NOT NULL,number TEXT NOT NULL UNIQUE,year INTEGER NOT NULL,seq INTEGER NOT NULL,status TEXT NOT NULL CHECK(status IN ('draft','signing','signed')),data TEXT NOT NULL,signatures TEXT NOT NULL DEFAULT '[]',file_version INTEGER NOT NULL DEFAULT 0,revision INTEGER NOT NULL DEFAULT 1,created_by TEXT NOT NULL,created_at TEXT NOT NULL,updated_at TEXT NOT NULL,signed_at TEXT,sent_at TEXT,UNIQUE(year,seq))"),
  // Contador por ano: um número apagado nunca volta a ser usado.
  db.prepare('CREATE TABLE IF NOT EXISTS scrap_counters(year INTEGER PRIMARY KEY NOT NULL,seq INTEGER NOT NULL)'),
  db.prepare("CREATE TABLE IF NOT EXISTS cc_forms(id TEXT PRIMARY KEY NOT NULL,number TEXT NOT NULL UNIQUE,year INTEGER NOT NULL,seq INTEGER NOT NULL,status TEXT NOT NULL CHECK(status IN ('draft','signing','signed')),data TEXT NOT NULL,signatures TEXT NOT NULL DEFAULT '[]',file_version INTEGER NOT NULL DEFAULT 0,revision INTEGER NOT NULL DEFAULT 1,created_by TEXT NOT NULL,created_at TEXT NOT NULL,updated_at TEXT NOT NULL,signed_at TEXT,sent_at TEXT,UNIQUE(year,seq))"),
  db.prepare('CREATE TABLE IF NOT EXISTS cc_counters(year INTEGER PRIMARY KEY NOT NULL,seq INTEGER NOT NULL)'),
  db.prepare("CREATE TABLE IF NOT EXISTS scrap_files(form_id TEXT NOT NULL,version INTEGER NOT NULL,part INTEGER NOT NULL,kind TEXT NOT NULL CHECK(kind IN ('generated','signed')),name TEXT NOT NULL,size INTEGER NOT NULL,sha256 TEXT NOT NULL,data TEXT NOT NULL,created_at TEXT NOT NULL,created_by TEXT NOT NULL,PRIMARY KEY(form_id,version,part))"),
  db.prepare('CREATE TABLE IF NOT EXISTS scrap_pdf_reviews(form_id TEXT NOT NULL,sha256 TEXT NOT NULL,part INTEGER NOT NULL,name TEXT NOT NULL,size INTEGER NOT NULL,reason TEXT NOT NULL,data TEXT NOT NULL,created_at TEXT NOT NULL,created_by TEXT NOT NULL,PRIMARY KEY(form_id,sha256,part))'),
  // IDs digitais conhecidos (SHA-256 da chave pública): confirmados por Analista/ADM ao anexar ou ao conferir.
  db.prepare('CREATE TABLE IF NOT EXISTS scrap_signers(certificate TEXT PRIMARY KEY NOT NULL,signer TEXT NOT NULL,confirmed_by TEXT NOT NULL,confirmed_at TEXT NOT NULL)')
]));
/** Antes de gravar. */
export async function scrapSchema(db:PortalDatabase){await scrapTables.write(db);}
/** Antes de ler: sem cota de gravação do D1, a consulta continua. */
const scrapReadSchema=(db:PortalDatabase)=>scrapTables.read(db);

/** Tabelas e regra de cada tipo de documento (nomes fixos, nunca vindos do usuário). */
const KINDS={
 scrap:{forms:'scrap_forms',counters:'scrap_counters',prefix:'SCRAP',sanitize:sanitizeFormData},
 cc:{forms:'cc_forms',counters:'cc_counters',prefix:'CC',sanitize:sanitizeCcData}
} as const;
export const docKind=(value:unknown):DocKind=>value==='cc'?'cc':'scrap';
type DocForm=ScrapForm|CcForm;
const persistedStatuses=new WeakMap<DocForm,ScrapStatus>();
export class ScrapError extends Error{constructor(message:string,readonly status=400){super(message);}}
/** Erros de validação da regra viram 400 com a mensagem para o usuário. */
function valid<T>(read:()=>T):T{try{return read();}catch(error){throw new ScrapError((error as Error).message||'Dados inválidos.');}}
async function validPdf<T>(read:()=>Promise<T>):Promise<T>{
 try{return await read();}catch(error){throw new ScrapError((error as Error).message||'O PDF precisa de conferência.');}
}
// Cada parte cabe num comando SQL de até 100 KB (limite do D1 em importação/cópia do banco).
const PART=90_000;
type Row={id:string;number:string;status:ScrapStatus;data:string;signatures:string;file_version:number;revision:number;created_by:string;created_at:string;updated_at:string;signed_at:string|null;sent_at:string|null};
type FileRow={form_id:string;version:number;kind:'generated'|'signed';name:string;size:number;sha256:string;created_at:string;created_by:string};
type PdfReviewRow={sha256:string;name:string;size:number;reason:string;created_at:string};
const validId=(value:unknown):value is string=>typeof value==='string'&&/^[a-f0-9-]{36}$/i.test(value);
const validRevision=(value:unknown):value is number=>Number.isSafeInteger(value)&&Number(value)>0;
function toForm(row:Row,files:ScrapFileMeta[],kind:DocKind):DocForm{
 const sanitize=KINDS[kind].sanitize as (input:unknown)=>any;
 let data:any,signatures:ScrapSignature[]=[];
 try{data=sanitize(JSON.parse(row.data));}catch{data=sanitize({items:[]});}
 try{signatures=sanitizeSignatures(JSON.parse(row.signatures));}catch{}
 if(kind==='scrap'&&row.status==='draft')data=assignScrapQuality(data,row.number);
 // Recalcula as pendências de SCRAP ao ler o registro. A leitura preserva o
 // documento, as aprovações registradas e o histórico de versões.
 const status=kind==='scrap'&&row.status!=='draft'?statusFromSignatures(data,signatures,kind):row.status;
 const form:DocForm={id:row.id,number:row.number,status,data,signatures,fileVersion:Number(row.file_version)||0,files,revision:Number(row.revision)||1,createdAt:row.created_at,updatedAt:row.updated_at,createdBy:row.created_by,signedAt:status==='signed'?row.signed_at:null,sentAt:row.sent_at};
 persistedStatuses.set(form,row.status);
 return form;
}
const fileMeta=(row:FileRow):ScrapFileMeta=>({version:Number(row.version),kind:row.kind,name:row.name,size:Number(row.size),sha256:row.sha256,createdAt:row.created_at,createdBy:row.created_by});
const pdfReviewMeta=(row:PdfReviewRow):ScrapPdfReview=>({sha256:row.sha256,name:row.name,size:Number(row.size),reason:row.reason,createdAt:row.created_at});

const COLUMNS='id,number,status,data,signatures,file_version,revision,created_by,created_at,updated_at,signed_at,sent_at';
export async function listScrapForms(db:PortalDatabase,kind:DocKind='scrap'){
 await scrapReadSchema(db);
 const table=KINDS[kind].forms;
 const [forms,files]=await db.batch([
  db.prepare(`SELECT ${COLUMNS} FROM ${table} ORDER BY year DESC,seq DESC`),
  db.prepare(`SELECT f.form_id,f.version,f.kind,f.name,f.size,f.sha256,f.created_at,f.created_by FROM scrap_files f JOIN ${table} t ON t.id=f.form_id WHERE f.part=0 ORDER BY f.form_id,f.version`)
 ]);
 const byForm=new Map<string,ScrapFileMeta[]>();
 for(const row of files.results as FileRow[])byForm.set(row.form_id,[...(byForm.get(row.form_id)||[]),fileMeta(row)]);
 return (forms.results as Row[]).map(row=>toForm(row,byForm.get(row.id)||[],kind));
}
export async function getScrapForm(db:PortalDatabase,id:string,kind:DocKind='scrap'){
 await scrapReadSchema(db);
 const row=await db.prepare(`SELECT ${COLUMNS} FROM ${KINDS[kind].forms} WHERE id=?`).bind(id).first<Row>();
 if(!row)return null;
 const files=await db.prepare('SELECT form_id,version,kind,name,size,sha256,created_at,created_by FROM scrap_files WHERE form_id=? AND part=0 ORDER BY version').bind(id).all<FileRow>();
 return toForm(row,files.results.map(fileMeta),kind);
}
async function current(db:PortalDatabase,id:unknown,revision:unknown,kind:DocKind){
 if(!validId(id))throw new ScrapError('Formulário inválido.');
 const form=await getScrapForm(db,id,kind);
 if(!form)throw new ScrapError('Formulário não encontrado. Ele pode ter sido apagado; atualize a lista.',404);
 if(revision!==undefined&&form.revision!==revision)throw new ScrapError('Outra pessoa alterou este formulário. Atualize a lista antes de continuar.',409);
 return form;
}
function changed(result:{meta?:{changes?:number}}|undefined){
 if(!result?.meta?.changes)throw new ScrapError('Outra pessoa alterou este formulário. Atualize a lista antes de continuar.',409);
}

/* ---------------------------------------------------------------------- */
/* IDs digitais conhecidos                                                 */
/* ---------------------------------------------------------------------- */
/* Uma assinatura "válida" só prova que o PDF não mudou depois de assinado: qualquer
 * pessoa cria no Adobe um ID digital com o nome que quiser. Por isso, o PDF devolvido
 * pelo perfil Consulta (sem senha) só conta uma assinatura nova se o ID digital dela
 * já foi confirmado antes por Analista/ADM; senão ela fica "a confirmar" (pending) e o
 * formulário não avança até alguém conferir uma vez. Quem anexa com senha confirma. */
const PIN=/^[a-f0-9]{64}$/;
async function knownCertificates(db:PortalDatabase,certificates:string[]){
 const list=[...new Set(certificates.filter(value=>PIN.test(value)))];
 if(!list.length)return new Set<string>();
 const rows=await db.prepare("SELECT certificate FROM scrap_signers WHERE certificate IN (SELECT value FROM json_each(?))").bind(JSON.stringify(list)).all<{certificate:string}>()
  .catch(error=>{if(missingTable(error,'scrap_signers'))return {results:[] as {certificate:string}[]};throw error;});
 return new Set(rows.results.map(row=>row.certificate));
}
/** Grava como conhecidos os IDs digitais das assinaturas aceitas (INSERT OR IGNORE: 1 linha por ID novo). */
function pinStatements(db:PortalDatabase,signatures:ScrapSignature[],role:PortalRole,now:string){
 const seen=new Set<string>();
 return signatures.filter(signature=>accepted(signature)&&signature.certificate&&PIN.test(signature.certificate)&&!seen.has(signature.certificate)&&seen.add(signature.certificate))
  .map(signature=>db.prepare('INSERT OR IGNORE INTO scrap_signers(certificate,signer,confirmed_by,confirmed_at) VALUES(?,?,?,?)').bind(signature.certificate!,signature.signer.slice(0,120),role,now));
}
const PENDING_DETAIL='ID digital novo para o portal: a assinatura passa a contar quando o Analista ou o ADM confirmar este ID uma vez.';
const sameSignature=(a:ScrapSignature,b:ScrapSignature)=>a.field===b.field&&a.signer===b.signer&&(a.signedAt||'')===(b.signedAt||'');

/** Ano no horário de Brasília (o formulário de 31/12 à noite ainda é do ano). */
export function brazilYear(now:Date){
 const year=Number(new Intl.DateTimeFormat('en-US',{timeZone:'America/Sao_Paulo',year:'numeric'}).format(now));
 return Number.isInteger(year)?year:now.getUTCFullYear();
}
export async function createScrapForm(db:PortalDatabase,input:unknown,role:PortalRole,now=new Date(),kind:DocKind='scrap'){
 await scrapSchema(db);
 const id=await insertScrapDraft(db,input,role,now,kind);
 return (await getScrapForm(db,id,kind))!;
}

const qaLinks=schemaGate(db=>db.prepare(`CREATE TABLE IF NOT EXISTS scrap_qa_links(
 avaria_id INTEGER PRIMARY KEY, form_id TEXT NOT NULL UNIQUE, number TEXT NOT NULL, ra TEXT NOT NULL
)`).run());

export async function createScrapDraftFromQa(db:PortalDatabase,input:unknown,avaria:{id:number;ra:string}){
 await scrapSchema(db);
 await qaLinks.write(db);
 const readLink=()=>db.prepare('SELECT form_id AS id,number FROM scrap_qa_links WHERE avaria_id=?')
  .bind(avaria.id).first<{id:string;number:string}>();
 const linked=await readLink();
 if(linked)return linked;
 await insertScrapDraft(db,input,'BYD QA',new Date(),'scrap',avaria);
 const receipt=await readLink();
 if(!receipt)throw Error('O vínculo com o relatório de avaria não foi gravado.');
 return receipt;
}

async function insertScrapDraft(db:PortalDatabase,input:unknown,author:string,now:Date,kind:DocKind,avaria?:{id:number;ra:string}){
 const {forms,counters,prefix,sanitize}=KINDS[kind];
 // "source" só vem da importação de um PDF assinado.
 // Custo unitário sempre com duas casas, venha de onde vier.
 const data=roundPrices(valid(()=>(sanitize as (input:unknown)=>any)(input&&typeof input==='object'?{...(input as object),source:undefined}:input)));
 const year=brazilYear(now),stamp=now.toISOString(),id=crypto.randomUUID();
 const jsonData=JSON.stringify(data),lead=SCRAP_QUALITY_LEAD;
 const assignBySequence=kind==='scrap'&&year>=lead.year;
 const draftData=assignBySequence?"CASE WHEN seq>=? THEN json_set(?, '$.approvers.quality', ?) ELSE ? END":'?';
 const draftValues=assignBySequence?[year===lead.year?lead.sequence:1,jsonData,lead.name,jsonData]:[jsonData];
 // Reserva do número, rascunho e recibo do RA são gravados no mesmo lote transacional.
 const guard=avaria?' AND NOT EXISTS(SELECT 1 FROM scrap_qa_links WHERE avaria_id=?)':'';
 const guardValues=avaria?[avaria.id]:[];
 const statements=[
  db.prepare(`INSERT INTO ${counters}(year,seq)
    SELECT ?,(SELECT COALESCE(MAX(seq),0)+1 FROM ${forms} WHERE year=?) WHERE 1=1${guard}
    ON CONFLICT(year) DO UPDATE SET seq=${counters}.seq+1`).bind(year,year,...guardValues),
  db.prepare(`INSERT INTO ${forms}(id,number,year,seq,status,data,signatures,file_version,revision,created_by,created_at,updated_at)
    SELECT ?,'${prefix}-'||?||'-'||CASE WHEN seq<10000 THEN substr('0000'||seq,-4) ELSE seq END,?,seq,'draft',${draftData},'[]',0,1,?,?,?
    FROM ${counters} WHERE year=?${guard}`).bind(id,String(year),year,...draftValues,author,stamp,stamp,year,...guardValues),
 ];
 if(avaria)statements.push(db.prepare('INSERT INTO scrap_qa_links(avaria_id,form_id,number,ra) SELECT ?,id,number,? FROM scrap_forms WHERE id=?')
  .bind(avaria.id,avaria.ra,id));
 await db.batch(statements);
 return id;
}
export async function updateScrapDraft(db:PortalDatabase,id:unknown,revision:unknown,input:unknown,kind:DocKind='scrap'){
 await scrapSchema(db);
 const form=await current(db,id,revision,kind);
 // Formulário importado: os dados são a transcrição do PDF assinado e podem ser corrigidos.
 const transcription=isTranscription(form);
 if(form.status!=='draft'&&!transcription)throw new ScrapError('Este formulário já foi emitido para assinatura. Use Reabrir para corrigir.',409);
 const source=(form.data as {source?:string}).source;
 const raw=input&&typeof input==='object'?{...(input as object),source}:input;
 // Transcrição repete o PDF assinado; o que nasce no portal vai com duas casas no custo.
 const clean=valid(()=>(KINDS[kind].sanitize as (input:unknown)=>any)(raw)),sanitized=transcription?clean:roundPrices(clean);
 const data=kind==='scrap'&&form.status==='draft'?assignScrapQuality(sanitized,form.number):sanitized;
 const now=new Date().toISOString();
 const status:ScrapStatus=form.status==='draft'?'draft':statusFromSignatures(data,form.signatures,kind);
 const signedAt=status==='signed'?form.signedAt||now:null;
 changed(await db.prepare(`UPDATE ${KINDS[kind].forms} SET data=?,status=?,signed_at=?,revision=revision+1,updated_at=? WHERE id=? AND revision=? AND status=?`).bind(JSON.stringify(data),status,signedAt,now,form.id,form.revision,persistedStatuses.get(form)||form.status).run());
 return (await getScrapForm(db,form.id,kind))!;
}
/**
 * Recria Scrap Forms a partir do Excel "Baixar Excel" (lido na tela por
 * lib/scrap-sheet-import.ts), mantendo o número original (SCRAP-aaaa-nnnn).
 * Número que já existe no portal não é tocado. Cada um entra como rascunho, e
 * o contador do ano passa a continuar depois do maior número recriado.
 */
export async function importScrapSheet(db:PortalDatabase,input:unknown,role:PortalRole,now=new Date()){
 await scrapSchema(db);
 const list=Array.isArray((input as {forms?:unknown})?.forms)?(input as {forms:unknown[]}).forms:null;
 if(!list||!list.length)throw new ScrapError('A planilha não tem Scrap Forms para recriar.');
 if(list.length>500)throw new ScrapError('Envie no máximo 500 Scrap Forms por vez.');
 const created:string[]=[],existing:string[]=[],failed:{number:string;error:string}[]=[];
 const stamp=now.toISOString();
 for(const entry of list){
  const number=String((entry as {number?:unknown})?.number??'').trim().toUpperCase();
  const match=number.match(/^SCRAP-(\d{4})-(\d{4,})$/);
  if(!match){failed.push({number:number||'(sem número)',error:'Número inválido.'});continue;}
  const year=Number(match[1]),seq=Number(match[2]);
  let data;
  try{data=sanitizeFormData((entry as {data?:unknown}).data);}catch(e){failed.push({number,error:(e as Error).message});continue;}
  const taken=await db.prepare('SELECT 1 AS x FROM scrap_forms WHERE number=? OR (year=? AND seq=?) LIMIT 1').bind(number,year,seq).first();
  if(taken){existing.push(number);continue;}
  await db.batch([
   db.prepare(`INSERT INTO scrap_forms(id,number,year,seq,status,data,signatures,file_version,revision,created_by,created_at,updated_at) VALUES(?,?,?,?,'draft',?,'[]',0,1,?,?,?)`)
    .bind(crypto.randomUUID(),number,year,seq,JSON.stringify(data),role,stamp,stamp),
   db.prepare('INSERT INTO scrap_counters(year,seq) VALUES(?,?) ON CONFLICT(year) DO UPDATE SET seq=MAX(scrap_counters.seq,excluded.seq)').bind(year,seq),
  ]);
  created.push(number);
 }
 return {created,existing,failed};
}
/**
 * Qualquer PDF de Scrap Form ou FO.FI.C.007 (do Excel, de outro lugar, com ou
 * sem assinatura): ganha número do portal e o PDF fica guardado como versão 1.
 * Quem assinou no arquivo conta como assinado; sem assinatura, fica aguardando.
 */
export async function importScrapForm(db:PortalDatabase,payload:{data?:unknown;name?:unknown;pdf?:unknown;signatures?:unknown},role:PortalRole,kind:DocKind='scrap',now=new Date()){
 await scrapSchema(db);
 const {forms,counters,prefix,sanitize}=KINDS[kind];
 if(typeof payload.pdf!=='string')throw new ScrapError('Envie o PDF.');
 if(payload.pdf.length>Math.ceil(MAX_PDF_BYTES/3)*4+8)throw new ScrapError('O PDF passa de 1,5 MB e não cabe no portal.',413);
 const {clean,bytes}=decodeBase64(payload.pdf);
 if(bytes.length>MAX_PDF_BYTES)throw new ScrapError('O PDF passa de 1,5 MB e não cabe no portal.',413);
 if(!countBytes(bytes.subarray(0,1024),'%PDF-'))throw new ScrapError('O arquivo enviado não é um PDF.');
 const read=valid(()=>sanitizeSignatures(payload.signatures)).map(({pending,...signature})=>signature);
 // Quem assinou o PDF antigo conta como assinado, mesmo que o arquivo tenha sido regravado depois.
 const signatures=acceptOriginal(read);
 // O servidor não confia na palavra de quem envia: o PDF precisa trazer de fato
 // as assinaturas digitais informadas (cada uma tem seu /ByteRange no arquivo).
 // Sem isso, um envio fora da tela marcaria como assinado um PDF sem assinatura.
 if(signatures.length&&countBytes(bytes,'/ByteRange')<signatures.length)throw new ScrapError('O arquivo não tem as assinaturas informadas. Anexe de novo o PDF assinado.');
 const name=safeName(payload.name,'formulario-importado.pdf');
 const data=valid(()=>(sanitize as (input:unknown)=>any)({...(payload.data&&typeof payload.data==='object'?payload.data:{}),source:name}));
 const hash=await sha256(bytes);
 const repeated=await db.prepare('SELECT COALESCE((SELECT number FROM scrap_forms WHERE id=f.form_id),(SELECT number FROM cc_forms WHERE id=f.form_id)) AS number FROM scrap_files f WHERE f.sha256=? AND f.part=0 LIMIT 1').bind(hash).first<{number:string|null}>();
 if(repeated)throw new ScrapError(`Este PDF já está no portal${repeated.number?` (${repeated.number})`:''}.`,409);
 const status=statusFromSignatures(data,signatures,kind);
 const stamp=now.toISOString(),id=crypto.randomUUID(),year=brazilYear(now);
 const latest=signatures.map(signature=>signature.signedAt||'').sort().at(-1);
 const signedAt=status==='signed'?latest||stamp:null;
 const statements=[
  db.prepare(`INSERT INTO ${counters}(year,seq) VALUES(?,(SELECT COALESCE(MAX(seq),0)+1 FROM ${forms} WHERE year=?)) ON CONFLICT(year) DO UPDATE SET seq=${counters}.seq+1`).bind(year,year),
  db.prepare(`INSERT INTO ${forms}(id,number,year,seq,status,data,signatures,file_version,revision,created_by,created_at,updated_at,signed_at) SELECT ?,'${prefix}-'||?||'-'||CASE WHEN seq<10000 THEN substr('0000'||seq,-4) ELSE seq END,?,seq,?,?,?,1,1,?,?,?,? FROM ${counters} WHERE year=?`).bind(id,String(year),year,status,JSON.stringify(data),JSON.stringify(signatures),role,stamp,stamp,signedAt,year)
 ];
 for(let part=0;part*PART<clean.length;part++)
  statements.push(db.prepare('INSERT INTO scrap_files(form_id,version,part,kind,name,size,sha256,data,created_at,created_by) VALUES(?,?,?,?,?,?,?,?,?,?)').bind(id,1,part,'signed',name,bytes.length,hash,clean.slice(part*PART,(part+1)*PART),stamp,role));
 // Analista/ADM importou: os IDs digitais deste PDF passam a ser conhecidos.
 statements.push(...pinStatements(db,signatures,role,stamp));
 await db.batch(statements);
 return (await getScrapForm(db,id,kind))!;
}
/** Volta para rascunho: as assinaturas coletadas deixam de valer; os PDFs antigos ficam no histórico. */
export async function reopenScrapForm(db:PortalDatabase,id:unknown,revision:unknown,role:PortalRole='admin',kind:DocKind='scrap'){
 await scrapSchema(db);
 const form=await current(db,id,revision,kind);
 if(form.status==='draft')return form;
 if((persistedStatuses.get(form)||form.status)==='signed'&&role!=='admin')throw new ScrapError('Formulário já assinado por todos: somente o administrador pode reabrir.',403);
 changed(await db.prepare(`UPDATE ${KINDS[kind].forms} SET status='draft',signatures='[]',signed_at=NULL,sent_at=NULL,revision=revision+1,updated_at=? WHERE id=? AND revision=?`).bind(new Date().toISOString(),form.id,form.revision).run());
 return (await getScrapForm(db,form.id,kind))!;
}
/** Reposição (PR, data da PR, PO), centro de custo e documento SAP da baixa:
 * não vão no PDF e podem ser anotados depois que o formulário é emitido. */
export async function updateScrapPosting(db:PortalDatabase,id:unknown,revision:unknown,input:{costCenter?:unknown;sapDocument?:unknown;pr?:unknown;prDate?:unknown;po?:unknown},kind:DocKind='scrap'){
 await scrapSchema(db);
 const form=await current(db,id,revision,kind);
 if(form.status==='draft')throw new ScrapError('Gere o PDF do formulário antes de anotar PR, PO e baixa.',409);
 let data:unknown;
 if(kind==='cc'){
  data=valid(()=>sanitizeCcData({...form.data,sapDocument:input.sapDocument??form.data.sapDocument}));
 }else{
  const scrap=form.data as ScrapForm['data'];
  if(input.prDate!==undefined&&input.prDate!==''&&!isIsoDate(input.prDate))throw new ScrapError('Data da PR inválida.');
  const pick=(key:'costCenter'|'sapDocument'|'pr'|'prDate'|'po')=>input[key]??scrap[key];
  data=valid(()=>sanitizeFormData({...scrap,costCenter:pick('costCenter'),sapDocument:pick('sapDocument'),pr:pick('pr'),prDate:pick('prDate'),po:pick('po')}));
 }
 changed(await db.prepare(`UPDATE ${KINDS[kind].forms} SET data=?,revision=revision+1,updated_at=? WHERE id=? AND revision=?`).bind(JSON.stringify(data),new Date().toISOString(),form.id,form.revision).run());
 return (await getScrapForm(db,form.id,kind))!;
}
export async function markScrapSent(db:PortalDatabase,id:unknown,kind:DocKind='scrap'){
 await scrapSchema(db);
 const form=await current(db,id,undefined,kind);
 if(form.status!=='signed')throw new ScrapError('Só o PDF assinado por todos é marcado como enviado.',409);
 const now=new Date().toISOString();
 await db.prepare(`UPDATE ${KINDS[kind].forms} SET sent_at=? WHERE id=?`).bind(now,form.id).run();
 return {...form,sentAt:now};
}
export async function deleteScrapForm(db:PortalDatabase,id:unknown,revision:unknown,role:PortalRole,kind:DocKind='scrap'){
 await scrapSchema(db);
 const form=await current(db,id,revision,kind);
 const table=KINDS[kind].forms;
 if(role!=='admin'&&(form.status!=='draft'||form.files.length))throw new ScrapError('Somente o administrador pode apagar um formulário que já foi emitido.',403);
 const results=await db.batch([
  db.prepare(`DELETE FROM scrap_files WHERE form_id=? AND EXISTS(SELECT 1 FROM ${table} WHERE id=? AND revision=?)`).bind(form.id,form.id,form.revision),
  db.prepare(`DELETE FROM scrap_pdf_reviews WHERE form_id=? AND EXISTS(SELECT 1 FROM ${table} WHERE id=? AND revision=?)`).bind(form.id,form.id,form.revision),
  db.prepare(`DELETE FROM ${table} WHERE id=? AND revision=?`).bind(form.id,form.revision)
 ]);
 changed(results.at(-1));
 return {deleted:form.id,number:form.number};
}

function decodeBase64(value:string){
 let binary:string;
 // atob recusa qualquer caractere fora do base64.
 try{binary=atob(value);}catch{throw new ScrapError('Arquivo PDF inválido.');}
 if(!binary.length)throw new ScrapError('Arquivo PDF inválido.');
 const bytes=new Uint8Array(binary.length);
 for(let i=0;i<binary.length;i++)bytes[i]=binary.charCodeAt(i);
 return {clean:value,bytes};
}
/** Quantas vezes um trecho de texto aparece nos bytes (sem converter o arquivo inteiro). */
function countBytes(bytes:Uint8Array,text:string){
 // indexOf (nativo) acha o primeiro byte: pouco tempo de CPU mesmo em PDF grande.
 const needle=Array.from(text,char=>char.charCodeAt(0));let count=0;
 for(let i=bytes.indexOf(needle[0]);i>=0&&i+needle.length<=bytes.length;i=bytes.indexOf(needle[0],i+1)){
  let j=1;while(j<needle.length&&bytes[i+j]===needle[j])j++;
  if(j===needle.length){count++;i+=needle.length-1;}
 }
 return count;
}
async function sha256(bytes:Uint8Array){
 const digest=new Uint8Array(await crypto.subtle.digest('SHA-256',bytes.slice().buffer as ArrayBuffer));
 return Array.from(digest,byte=>byte.toString(16).padStart(2,'0')).join('');
}
const safeName=(value:unknown,fallback:string)=>{const name=String(value??'').replace(/[\u0000-\u001f\u007f\\/:*?"<>|]+/g,'-').replace(/\s+/g,' ').trim().slice(0,160);return /\.pdf$/i.test(name)?name:fallback;};

const PDF_REVIEW_COLUMNS='sha256,name,size,reason,created_at';
/** Guarda a devolução para o Analista/ADM sem promover o arquivo a uma versão do formulário. */
async function storePdfReview(db:PortalDatabase,form:DocForm,kind:DocKind,hash:string,clean:string,size:number,name:unknown,reason:string,role:PortalRole){
 const stamp=new Date().toISOString(),fileName=safeName(name,`${form.number}-para-conferencia.pdf`);
 const statements=[];
 for(let part=0;part*PART<clean.length;part++){
  statements.push(db.prepare(`INSERT OR IGNORE INTO scrap_pdf_reviews(form_id,sha256,part,name,size,reason,data,created_at,created_by) SELECT ?,?,?,?,?,?,?,?,? WHERE EXISTS(SELECT 1 FROM ${KINDS[kind].forms} WHERE id=?)`)
   .bind(form.id,hash,part,fileName,size,reason.slice(0,500),clean.slice(part*PART,(part+1)*PART),stamp,role,form.id));
 }
 await db.batch(statements);
 const stored=await db.prepare(`SELECT ${PDF_REVIEW_COLUMNS} FROM scrap_pdf_reviews WHERE form_id=? AND sha256=? AND part=0`).bind(form.id,hash).first<PdfReviewRow>();
 if(!stored)throw new ScrapError('Formulário não encontrado. Atualize a lista.',404);
 return pdfReviewMeta(stored);
}

export async function listScrapPdfReviews(db:PortalDatabase,id:unknown,kind:DocKind){
 if(!validId(id))throw new ScrapError('Formulário inválido.');
 await scrapReadSchema(db);
 const rows=await db.prepare(`SELECT ${PDF_REVIEW_COLUMNS} FROM scrap_pdf_reviews r WHERE r.form_id=? AND r.part=0 AND EXISTS(SELECT 1 FROM ${KINDS[kind].forms} WHERE id=r.form_id) AND NOT EXISTS(SELECT 1 FROM scrap_files f WHERE f.form_id=r.form_id AND f.sha256=r.sha256 AND f.part=0) ORDER BY r.created_at DESC`)
  .bind(id).all<PdfReviewRow>().catch(error=>{if(missingTable(error,'scrap_pdf_reviews'))return {results:[]};throw error;});
 return rows.results.map(pdfReviewMeta);
}

export async function readScrapPdfReview(db:PortalDatabase,id:unknown,hash:string){
 if(!validId(id)||!/^[a-f0-9]{64}$/.test(hash))throw new ScrapError('Arquivo inválido.');
 await scrapReadSchema(db);
 const {results}=await db.prepare('SELECT name,size,data FROM scrap_pdf_reviews WHERE form_id=? AND sha256=? ORDER BY part')
  .bind(id,hash).all<{name:string;size:number;data:string}>().catch(error=>{if(missingTable(error,'scrap_pdf_reviews'))return {results:[]};throw error;});
 if(!results.length)throw new ScrapError('Arquivo não encontrado.',404);
 const {bytes}=decodeBase64(results.map(row=>row.data).join(''));
 if(bytes.length!==Number(results[0].size)||await sha256(bytes)!==hash)throw new ScrapError('O arquivo guardado está incompleto.',500);
 return {bytes,name:results[0].name};
}

/** Confere a devolução contra a versão oficial sem confiar nos dados de assinatura do navegador. */
async function verifyScrapReturn(db:PortalDatabase,form:DocForm,bytes:Uint8Array,role:PortalRole,docType:DocKind){
 const {readScrapPdf,reviewScrapPdfReturn}=await import('../lib/scrap-pdf');
 const reading=await validPdf(()=>readScrapPdf(bytes,{legacy:true,kind:docType}));
 const previous=await readScrapFile(db,form.id,form.fileVersion);
 const {comparison,signatures:historical}=await validPdf(()=>reviewScrapPdfReturn(previous.bytes,bytes,reading,form.signatures,{number:form.number,kind:docType,pcpName:form.data.approvers.pcp,data:form.data}));
 // O PDF importado pode ter o número de origem, diferente do número que recebeu no portal.
 if(reading.formNumber&&reading.formNumber!==form.number&&reading.formNumber!==comparison.originalNumber)throw new ScrapError(`Envie o PDF assinado do formulário ${form.number}.`);
 if(!historical.length||historical.some(signature=>signature.check!=='valid'&&signature.check!=='imported'))throw new ScrapError('Envie o PDF com as assinaturas digitais válidas, salvo diretamente no Adobe. As aprovações importadas só podem continuar se o arquivo original estiver integralmente preservado.');
 if(historical.some(signature=>signature.check==='imported')&&!historical.some(signature=>signature.check==='valid'&&!form.signatures.some(old=>sameSignature(old,signature))))throw new ScrapError('A cópia preserva o histórico, mas ainda não tem uma nova assinatura digital válida. Assine o quadro pendente no Adobe antes de devolver.');
 if(!comparison.sameContent||comparison.extraAnnotations.length)throw new ScrapError('O PDF precisa manter os itens e valores do formulário. Anexe a versão que recebeu, com as assinaturas.');
 const read=valid(()=>sanitizeSignatures(historical));
 // Assinatura que já contava continua contando; assinatura nova por Consulta exige ID conhecido.
 const known=await knownCertificates(db,read.map(signature=>signature.certificate||''));
 const signatures=read.map(signature=>{
  if(!accepted(signature)||form.signatures.some(old=>accepted(old)&&sameSignature(old,signature)))return signature;
  if(role!=='viewer'||signature.certificate&&known.has(signature.certificate))return signature;
  return {...signature,pending:true,detail:PENDING_DETAIL};
 });
 const before=signatureProgress(form.data,form.signatures,docType);
 const after=signatureProgress(form.data,signatures,docType);
 const dropped=form.signatures.some(old=>(old.check==='valid'||old.check==='imported')&&!signatures.some(next=>next.field===old.field&&next.signer===old.signer));
 if((!after.signed.length&&!signatures.some(signature=>signature.pending))||dropped||before.signed.some(entry=>!after.signed.some(next=>next.slot.id===entry.slot.id&&next.signature!.signer===entry.signature!.signer)))throw new ScrapError('O PDF precisa preservar as assinaturas já recebidas. Baixe a versão atual, assine e envie novamente.');
 return signatures;
}

/** Emite uma versão, registra a devolução validada ou guarda o PDF separado para conferência. */
export async function uploadScrapPdf(db:PortalDatabase,payload:{id?:unknown;revision?:unknown;kind?:unknown;name?:unknown;pdf?:unknown;signatures?:unknown;keepForReview?:unknown},role:PortalRole,docType:DocKind='scrap'){
 if(role==='viewer'&&payload.kind!=='signed')throw new ScrapError('O perfil Consulta só pode devolver o PDF assinado.',403);
 await scrapSchema(db);
 const form=await current(db,payload.id,payload.revision,docType);
 const table=KINDS[docType].forms;
 const kind=payload.kind;
 if(kind!=='generated'&&kind!=='signed')throw new ScrapError('Tipo de arquivo inválido.');
 if(typeof payload.pdf!=='string')throw new ScrapError('Envie o PDF.');
 if(payload.pdf.length>Math.ceil(MAX_PDF_BYTES/3)*4+8)throw new ScrapError('O PDF passa de 1,5 MB, o limite do portal.',413);
 const {clean,bytes}=decodeBase64(payload.pdf);
 if(bytes.length>MAX_PDF_BYTES)throw new ScrapError('O PDF passa de 1,5 MB, o limite do portal.',413);
 if(!countBytes(bytes.subarray(0,1024),'%PDF-'))throw new ScrapError('O arquivo enviado não é um PDF.');
 const hash=await sha256(bytes);
 let status:ScrapStatus,signatures:ScrapSignature[]=[];
 if(kind==='generated'){
  if(form.status!=='draft')throw new ScrapError('Este formulário já foi emitido. Use Reabrir para gerar outro PDF.',409);
  if(bytes.length>600_000)throw new ScrapError('O PDF emitido pelo portal tem poucos KB: este arquivo não é o gerado aqui.');
  // O PDF emitido pelo portal grava o número do formulário em texto simples.
  if(!countBytes(bytes,`(${form.number})`))throw new ScrapError(`Este PDF não é do formulário ${form.number}.`);
  status='signing';
 }else{
  if(form.status==='draft')throw new ScrapError('Gere o PDF para assinatura antes de anexar a versão assinada.',409);
  const keepForReview=payload.keepForReview===true;
  const {isSigningContinuation,openScrapPdf,readScrapPdf}=await import('../lib/scrap-pdf');
  try{
   if(role==='viewer'||await validPdf(()=>isSigningContinuation(bytes))){
    const latest=form.files.find(file=>file.version===form.fileVersion);
    if(!latest)throw new ScrapError('Este formulário ainda não tem um PDF emitido.',409);
    if(latest.sha256===hash)return {form}; // Reenvio do mesmo arquivo não duplica o histórico.
    signatures=await verifyScrapReturn(db,form,bytes,role,docType);
   }else if(keepForReview){
    // Mantém a anexação manual do Analista/ADM, lendo as assinaturas no servidor.
    const reading=await validPdf(()=>readScrapPdf(bytes,{legacy:true,kind:docType}));
    signatures=valid(()=>sanitizeSignatures(acceptAttached(reading.signatures)));
   }else signatures=valid(()=>sanitizeSignatures(payload.signatures)).map(({pending,...signature})=>signature);
   // Cada assinatura conferida tem um /ByteRange no arquivo.
   const checked=signatures.filter(signature=>signature.check==='valid').length;
   if(countBytes(bytes,'/ByteRange')<checked)throw new ScrapError('O arquivo não tem as assinaturas informadas. Anexe de novo o PDF assinado.');
  }catch(error){
   if(!keepForReview||!(error instanceof ScrapError)||error.status!==400)throw error;
   await validPdf(()=>openScrapPdf(bytes));
   const pdfReview=await storePdfReview(db,form,docType,hash,clean,bytes.length,payload.name,error.message,role);
   return {form,pdfReview};
  }
  status=statusFromSignatures(form.data,signatures,docType);
 }
 const version=(form.files.reduce((max,file)=>Math.max(max,file.version),0))+1;
 const now=new Date().toISOString();
 const name=safeName(payload.name,`${form.number}-v${version}.pdf`);
 const guard=`EXISTS(SELECT 1 FROM ${table} WHERE id=? AND revision=?)`;
 const statements=[];
 for(let part=0;part*PART<clean.length;part++)
  statements.push(db.prepare(`INSERT INTO scrap_files(form_id,version,part,kind,name,size,sha256,data,created_at,created_by) SELECT ?,?,?,?,?,?,?,?,?,? WHERE ${guard}`).bind(form.id,version,part,kind,name,bytes.length,hash,clean.slice(part*PART,(part+1)*PART),now,role,form.id,form.revision));
 const signedAt=status==='signed'?(form.status==='signed'&&form.signedAt?form.signedAt:now):null;
 // Analista/ADM anexou o PDF: os IDs digitais aceitos passam a ser conhecidos.
 if(role!=='viewer')statements.push(...pinStatements(db,signatures,role,now));
 statements.push(db.prepare(`UPDATE ${table} SET status=?,signatures=?,file_version=?,signed_at=?,revision=revision+1,updated_at=? WHERE id=? AND revision=?`).bind(status,JSON.stringify(signatures),version,signedAt,now,form.id,form.revision));
 const results=await db.batch(statements);
 changed(results.at(-1));
 return {form:(await getScrapForm(db,form.id,docType))!};
}
/** Analista/ADM confirma o ID digital de uma assinatura "a confirmar": ela passa a contar,
 * o ID fica conhecido (as próximas assinaturas dele contam direto) e o status é recalculado. */
export async function confirmScrapSignature(db:PortalDatabase,id:unknown,revision:unknown,field:unknown,role:PortalRole,kind:DocKind='scrap'){
 if(role==='viewer')throw new ScrapError('Somente Analista ou Administrador confirma um ID digital.',403);
 await scrapSchema(db);
 const form=await current(db,id,revision,kind);
 if(typeof field!=='string'||!field||field.length>80)throw new ScrapError('Assinatura inválida.');
 const target=form.signatures.find(signature=>signature.field===field&&signature.pending);
 if(!target)throw new ScrapError('Esta assinatura já foi confirmada ou não existe mais. Atualize a lista.',409);
 const now=new Date().toISOString();
 // O mesmo ID digital pode ter assinado mais de um quadro deste PDF: todos passam a contar.
 const signatures=form.signatures.map(signature=>signature===target||(target.certificate&&signature.pending&&signature.certificate===target.certificate)
  ?(({pending,...rest})=>({...rest,detail:'Assinatura válida: o conteúdo não mudou depois de assinado. ID digital confirmado no portal.'}))(signature)
  :signature);
 const status=statusFromSignatures(form.data,signatures,kind);
 const signedAt=status==='signed'?form.signedAt||now:null;
 const table=KINDS[kind].forms;
 const results=await db.batch([
  ...pinStatements(db,signatures.filter(signature=>signature.certificate===target.certificate),role,now),
  db.prepare(`UPDATE ${table} SET status=?,signatures=?,signed_at=?,revision=revision+1,updated_at=? WHERE id=? AND revision=?`).bind(status,JSON.stringify(signatures),signedAt,now,form.id,form.revision)
 ]);
 changed(results.at(-1));
 // O mesmo ID digital esperando em outros formulários (dos dois tipos) passa a contar também.
 if(target.certificate&&PIN.test(target.certificate))await releaseCertificate(db,target.certificate,form.id,now);
 return (await getScrapForm(db,form.id,kind))!;
}
async function releaseCertificate(db:PortalDatabase,certificate:string,except:string,now:string){
 for(const docType of ['scrap','cc'] as const){
  const {forms}=KINDS[docType];
  const rows=await db.prepare(`SELECT ${COLUMNS} FROM ${forms} WHERE status='signing' AND id<>? AND signatures LIKE ?`).bind(except,`%${certificate}%`).all<Row>();
  for(const row of rows.results){
   const current=toForm(row,[],docType);
   if(!current.signatures.some(signature=>signature.pending&&signature.certificate===certificate))continue;
   const signatures=current.signatures.map(signature=>signature.pending&&signature.certificate===certificate?(({pending,...rest})=>({...rest,detail:'Assinatura válida: o conteúdo não mudou depois de assinado. ID digital confirmado no portal.'}))(signature):signature);
   const status=statusFromSignatures(current.data,signatures,docType);
   // Se outra pessoa mexeu no formulário agora, ele fica como está (revision protege).
   await db.prepare(`UPDATE ${forms} SET status=?,signatures=?,signed_at=?,revision=revision+1,updated_at=? WHERE id=? AND revision=?`).bind(status,JSON.stringify(signatures),status==='signed'?current.signedAt||now:null,now,current.id,current.revision).run();
  }
 }
}
export async function readScrapFile(db:PortalDatabase,id:unknown,version:unknown){
 await scrapReadSchema(db);
 if(!validId(id)||!Number.isSafeInteger(version)||Number(version)<1)throw new ScrapError('Arquivo inválido.');
 const rows=await db.prepare('SELECT part,data,name,size,sha256,kind FROM scrap_files WHERE form_id=? AND version=? ORDER BY part').bind(id,version).all<{part:number;data:string;name:string;size:number;sha256:string;kind:string}>();
 if(!rows.results.length)throw new ScrapError('Arquivo não encontrado.',404);
 const {bytes}=decodeBase64(rows.results.map(row=>row.data).join(''));
 if(bytes.length!==Number(rows.results[0].size))throw new ScrapError('O arquivo guardado está incompleto.',500);
 return {bytes,name:rows.results[0].name,sha256:rows.results[0].sha256,kind:rows.results[0].kind};
}

/** Descrição, classe (A/B/C) e unidade de cada P/N nas BOMs cadastradas. */
export async function lookupMaterials(db:PortalDatabase,raw:string){
 await ensureReadSchema(db);
 const codes=[...new Set(raw.split(',').map(code=>code.trim().toUpperCase()).filter(code=>/^[A-Z0-9.\-/]{3,40}$/.test(code)))].slice(0,20);
 const found:Record<string,{description:string;unit:string;boms:{bom:string;classification:string;description:string}[]}>={};
 if(!codes.length)return {materials:found};
 const add=(code:string,bom:string,row:any)=>{
  const entry=found[code]||(found[code]={description:'',unit:'',boms:[]});
  const description=String(row.description||'').trim(),classification=String(row.classification||'').trim().toUpperCase();
  if(!entry.description&&description)entry.description=description;
  if(!entry.unit&&row.unit)entry.unit=String(row.unit).trim();
  if(!entry.boms.some(item=>item.bom===bom))entry.boms.push({bom,classification:['A','B','C'].includes(classification)?classification:'',description});
 };
 const result=await db.prepare(`SELECT d.id,d.metadata,e.payload FROM entries e JOIN datasets d ON d.id=e.dataset AND d.generation=e.generation WHERE e.dataset LIKE 'consumo:%' AND (${codes.map(()=>'e.payload LIKE ?').join(' OR ')}) LIMIT 2000`).bind(...codes.map(code=>`%"material":${JSON.stringify(code)}%`)).all<{id:string;metadata:string;payload:string}>();
 for(const row of result.results){
  // Uma linha guarda um item (formato antigo) ou um bloco de itens.
  let meta:any={},items:any[]=[];try{meta=JSON.parse(row.metadata);items=entryRows(row.payload);}catch{continue;}
  for(const payload of items){
   const code=String(payload?.material||'').trim().toUpperCase();
   if(codes.includes(code))add(code,[meta.name,meta.revision].filter(Boolean).join(' — ')||row.id,payload);
  }
 }
 const seedId='consumo:bc22x-1268';
 if(!(await db.prepare('SELECT 1 AS present FROM datasets WHERE id=?').bind(seedId).first())){
  const seed=initial(seedId);
  for(const row of seed?.rows||[]){const code=String(row.material||'').trim().toUpperCase();if(codes.includes(code))add(code,`${seed!.name} — ${seed!.revision}`,row);}
 }
 return {materials:found};
}



/* ---------------------------------------------------------------------- */
/* Trazer do site antigo (outra conta Cloudflare)                          */
/* ---------------------------------------------------------------------- */
/* O ADM informa o endereço e a senha do portal antigo. Este Worker entra lá,
 * lê a lista e baixa cada versão de PDF, conferindo tamanho e SHA-256, e grava
 * aqui o formulário com o mesmo id, número, situação, assinaturas e histórico.
 * Um formulário por chamada (limite de subrequisições do Worker).
 * Aqui, só é substituído o que veio de importação e é cópia do antigo:
 *  - rascunho com o mesmo número recriado pelo Excel ("Recriado da planilha"), sem PDF;
 *  - formulário importado (Adicionar PDFs) cujo PDF é idêntico a uma versão do antigo.
 * Qualquer outro formulário com o mesmo número fica como está e volta como conflito. */
type RemoteForm={id:string;number:string;status:ScrapStatus;data:unknown;signatures:unknown;fileVersion:number;files:ScrapFileMeta[];revision:number;createdAt:string;updatedAt:string;createdBy:string;signedAt:string|null;sentAt:string|null};
function remoteOrigin(value:unknown){
 let url:URL;
 try{url=new URL(String(value||'').trim());}catch{throw new ScrapError('Endereço do site antigo inválido.');}
 if(url.protocol!=='https:'||!/^[a-z0-9-]+(\.[a-z0-9-]+)*\.workers\.dev$/i.test(url.hostname))throw new ScrapError('Use o endereço https://….workers.dev do site antigo.');
 return url.origin;
}
async function remoteLogin(origin:string,password:unknown){
 if(typeof password!=='string'||password.length<12||password.length>256)throw new ScrapError('Digite a senha de administrador do site antigo.');
 const response=await fetch(origin+'/auth/login',{method:'POST',redirect:'manual',headers:{Origin:origin,'Content-Type':'application/x-www-form-urlencoded'},body:new URLSearchParams({password}).toString()});
 const cookies=(response.headers.getSetCookie?.()||[response.headers.get('Set-Cookie')||'']).map(value=>value.split(';')[0]).filter(value=>/^[^=\s]+=.+/.test(value));
 if(response.status===429)throw new ScrapError('O site antigo bloqueou por muitas tentativas. Aguarde 15 minutos.',429);
 if(response.status>=400||!cookies.length)throw new ScrapError('O site antigo recusou a senha.',400);
 return cookies.join('; ');
}
async function remoteList(origin:string,cookie:string,kind:DocKind){
 const response=await fetch(`${origin}/api/scrap-forms${kind==='cc'?'?doc=cc':''}`,{headers:{Cookie:cookie,Accept:'application/json'}});
 if(!response.ok)throw new ScrapError(`O site antigo não entregou a lista (${response.status}).`,502);
 const body=await response.json() as {forms?:RemoteForm[]};
 if(!Array.isArray(body.forms))throw new ScrapError('Resposta inesperada do site antigo.',502);
 return body.forms;
}
export async function migrateList(db:PortalDatabase,input:{origin?:unknown;password?:unknown}){
 await scrapSchema(db);
 const origin=remoteOrigin(input.origin),cookie=await remoteLogin(origin,input.password);
 const out:{kind:DocKind;number:string;status:ScrapStatus;versions:number;state:'new'|'replace'|'same'|'conflict'}[]=[];
 for(const kind of ['scrap','cc'] as DocKind[]){
  const forms=await remoteList(origin,cookie,kind);
  for(const form of forms){
   const plan=await migrationPlan(db,form,kind);
   out.push({kind,number:form.number,status:form.status,versions:form.files.length,state:plan.state});
  }
 }
 return {origin,forms:out};
}
async function migrationPlan(db:PortalDatabase,form:RemoteForm,kind:DocKind){
 const {forms}=KINDS[kind];
 const same=await db.prepare(`SELECT id FROM ${forms} WHERE id=?`).bind(form.id).first<{id:string}>();
 if(same)return {state:'same' as const,remove:[] as string[]};
 const remove=new Set<string>();
 const byNumber=await db.prepare(`SELECT id,status,data,file_version FROM ${forms} WHERE number=?`).bind(form.number).first<{id:string;status:string;data:string;file_version:number}>();
 if(byNumber){
  const sheetDraft=byNumber.status==='draft'&&!Number(byNumber.file_version)&&/Recriado da planilha/.test(byNumber.data);
  if(!sheetDraft)return {state:'conflict' as const,remove:[]};
  remove.add(byNumber.id);
 }
 const hashes=form.files.map(file=>file.sha256).filter(value=>/^[a-f0-9]{64}$/.test(value));
 if(hashes.length){
  const copies=await db.prepare(`SELECT DISTINCT t.id,t.data FROM scrap_files f JOIN ${forms} t ON t.id=f.form_id WHERE f.part=0 AND f.sha256 IN (${hashes.map(()=>'?').join(',')})`).bind(...hashes).all<{id:string;data:string}>();
  for(const row of copies.results){
   // Só o que entrou por "Adicionar PDFs" (tem a origem do arquivo); nada emitido aqui.
   if(!/"source"\s*:\s*"[^"]/.test(row.data))return {state:'conflict' as const,remove:[]};
   remove.add(row.id);
  }
 }
 return {state:remove.size?'replace' as const:'new' as const,remove:[...remove]};
}
export async function migrateForm(db:PortalDatabase,input:{origin?:unknown;password?:unknown;number?:unknown;doc?:unknown},role:PortalRole){
 await scrapSchema(db);
 const kind=docKind(input.doc),{forms,counters,prefix}=KINDS[kind];
 const number=String(input.number||'').trim().toUpperCase();
 const match=number.match(new RegExp(`^${prefix}-(\\d{4})-(\\d{4,})$`));
 if(!match)throw new ScrapError('Número inválido.');
 const origin=remoteOrigin(input.origin),cookie=await remoteLogin(origin,input.password);
 const form=(await remoteList(origin,cookie,kind)).find(entry=>entry.number===number);
 if(!form)throw new ScrapError(`${number} não está no site antigo.`,404);
 if(!validId(form.id))throw new ScrapError('Resposta inesperada do site antigo.',502);
 const plan=await migrationPlan(db,form,kind);
 if(plan.state==='same')return {number,state:'same'};
 if(plan.state==='conflict')return {number,state:'conflict'};
 const data=valid(()=>(KINDS[kind].sanitize as (input:unknown)=>any)(form.data));
 const signatures=valid(()=>sanitizeSignatures(form.signatures));
 const files:{meta:ScrapFileMeta;clean:string;bytes:number}[]=[];
 for(const meta of [...form.files].sort((a,b)=>a.version-b.version)){
  const response=await fetch(`${origin}/api/scrap-forms?file=${form.id}&version=${meta.version}`,{headers:{Cookie:cookie}});
  if(!response.ok)throw new ScrapError(`${number}: o site antigo não entregou a versão ${meta.version} (${response.status}).`,502);
  const bytes=new Uint8Array(await response.arrayBuffer());
  if(bytes.length!==Number(meta.size)||await sha256(bytes)!==meta.sha256)throw new ScrapError(`${number}: a versão ${meta.version} veio diferente do site antigo; nada foi gravado.`,502);
  files.push({meta,clean:bytesToBase64(bytes),bytes:bytes.length});
 }
 const status:ScrapStatus=['draft','signing','signed'].includes(form.status)?form.status:'draft';
 const stamp=new Date().toISOString(),year=Number(match[1]),seq=Number(match[2]);
 const statements=[];
 for(const id of plan.remove){
  statements.push(db.prepare('DELETE FROM scrap_files WHERE form_id=?').bind(id));
  statements.push(db.prepare(`DELETE FROM ${forms} WHERE id=?`).bind(id));
 }
 statements.push(db.prepare(`INSERT INTO ${forms}(id,number,year,seq,status,data,signatures,file_version,revision,created_by,created_at,updated_at,signed_at,sent_at) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?)`)
  .bind(form.id,number,year,seq,status,JSON.stringify(data),JSON.stringify(signatures),Number(form.fileVersion)||files.length,Number(form.revision)||1,String(form.createdBy||role).slice(0,80),form.createdAt||stamp,form.updatedAt||stamp,status==='signed'?form.signedAt||stamp:null,form.sentAt||null));
 for(const {meta,clean,bytes} of files)
  for(let part=0;part*PART<clean.length;part++)
   statements.push(db.prepare('INSERT INTO scrap_files(form_id,version,part,kind,name,size,sha256,data,created_at,created_by) VALUES(?,?,?,?,?,?,?,?,?,?)')
    .bind(form.id,meta.version,part,meta.kind==='generated'?'generated':'signed',safeName(meta.name,`${number}-v${meta.version}.pdf`),bytes,meta.sha256,clean.slice(part*PART,(part+1)*PART),meta.createdAt||stamp,String(meta.createdBy||role).slice(0,80)));
 // O contador segue o maior número que existe aqui: as cópias apagadas (números novos dados
 // pelo "Adicionar PDFs") não deixam buraco no próximo Scrap Form.
 statements.push(db.prepare(`INSERT OR IGNORE INTO ${counters}(year,seq) VALUES(?,?)`).bind(year,seq));
 statements.push(db.prepare(`UPDATE ${counters} SET seq=(SELECT MAX(seq) FROM ${forms} WHERE year=?) WHERE year=?`).bind(year,year));
 statements.push(...pinStatements(db,signatures,role,stamp));
 await db.batch(statements);
 return {number,state:plan.state==='replace'?'replaced':'created',removed:plan.remove.length};
}
