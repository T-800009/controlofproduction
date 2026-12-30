import type {DatabaseStatement,PortalDatabase} from './database';
import seed from '../data/seed.json';
import {type Dataset,validateRows} from '../lib/materials';
import {stockModule} from '../lib/stock-modules';
import {isOpStatus,type OpStatus,type OpStatuses} from '../lib/op-status';
import {validatePlanRows,validPlanUnits} from '../lib/oebom';
import {missingTable,schemaGate} from './schema-gate';
import {packChunks,chunkItems} from './chunks';
import type {PostoRow} from '../lib/posto-a-posto';
/*
 * Cota do Cloudflare D1 (plano grátis): 100 mil linhas gravadas por dia, somando
 * todos os bancos da conta. Cada índice conta 1 linha a mais por gravação.
 * Por isso as linhas das bases ficam em blocos (entries) e as marcações OK em
 * páginas (manual_check_pages): marcar 30 mil itens passou de ~90 mil gravações
 * para algumas centenas, e importar uma BOM, de ~3 mil para poucas dezenas.
 */
const schema=schemaGate(async db=>{
 await db.batch([
  db.prepare('CREATE TABLE IF NOT EXISTS datasets (id TEXT PRIMARY KEY NOT NULL,generation TEXT NOT NULL,metadata TEXT NOT NULL,updated_at TEXT NOT NULL)'),
  db.prepare('CREATE TABLE IF NOT EXISTS entries (dataset TEXT NOT NULL,generation TEXT NOT NULL,id TEXT NOT NULL,payload TEXT NOT NULL,PRIMARY KEY(dataset,generation,id))'),
  // Formato antigo das marcações (uma linha por item): só é lido até a BOM receber a primeira alteração.
  db.prepare('CREATE TABLE IF NOT EXISTS manual_checks (dataset TEXT NOT NULL,row_key TEXT NOT NULL,marked_by TEXT NOT NULL,updated_at TEXT NOT NULL,PRIMARY KEY(dataset,row_key))'),
  db.prepare('CREATE TABLE IF NOT EXISTS manual_check_pages (dataset TEXT NOT NULL,page TEXT NOT NULL,marks TEXT NOT NULL,total INTEGER NOT NULL DEFAULT 0,updated_at TEXT NOT NULL,PRIMARY KEY(dataset,page))'),
  // Keep a tiny revision for each dataset so viewers can poll for a change
  // without downloading every marked row repeatedly.
  db.prepare('CREATE TABLE IF NOT EXISTS manual_check_state (dataset TEXT PRIMARY KEY NOT NULL,revision INTEGER NOT NULL,updated_at TEXT NOT NULL)'),
  db.prepare("CREATE TABLE IF NOT EXISTS op_statuses (dataset TEXT NOT NULL,op TEXT NOT NULL,status TEXT NOT NULL CHECK(status IN ('not_started','waiting','complete')),updated_at TEXT NOT NULL,PRIMARY KEY(dataset,op))"),
  db.prepare('CREATE TABLE IF NOT EXISTS op_status_state (dataset TEXT PRIMARY KEY NOT NULL,revision INTEGER NOT NULL,updated_at TEXT NOT NULL)')
 ]);
 // Índices repetidos (a chave primária já atende estas buscas): cada um custava 1 gravação a mais por linha.
 await db.batch([db.prepare('DROP INDEX IF EXISTS entries_generation'),db.prepare('DROP INDEX IF EXISTS manual_checks_dataset')]).catch(()=>{});
});
/** Antes de gravar: a estrutura precisa existir. */
export const ensureSchema=(db:PortalDatabase)=>schema.write(db);
/** Antes de ler: não depende de gravação (sem cota de gravação, a consulta continua). */
export const ensureReadSchema=(db:PortalDatabase)=>schema.read(db);

/* ---------------------------------------------------------------------- */
/* Marcações OK (ADM)                                                      */
/* ---------------------------------------------------------------------- */
/* Uma linha por OP e grupo (4 grupos por OP) com as chaves marcadas em JSON:
 * {"op|material|unidade":["admin","2026-10-14T…"]}. Marcar 1 item grava 1 linha;
 * marcar uma OP inteira, até 4. A página CHECK_MARKER indica que as marcações
 * do formato antigo (manual_checks) desta BOM já foram copiadas para as páginas.
 */
const CHECK_MARKER='|paginas';
const CHECK_GROUPS=4;
/** Itens por envio. Em páginas, o custo depende das OPs tocadas, não do número de itens. */
export const CHECK_LIMIT=20_000;
/** Cada comando leva no máximo ~600 mil caracteres de JSON (o D1 aceita até 2 MB por valor). */
const PATCH_BYTES=600_000;
type Mark=[string,string];
type Patch=Map<string,Record<string,Mark|null>>;
/** Página de uma chave: a OP + um grupo fixo (0–3) pelo resto da chave. Não mude esta conta: as marcações salvas dependem dela. */
export function checkPage(key:string){
 const cut=key.indexOf('|'),op=cut<0?'':key.slice(0,cut),rest=cut<0?key:key.slice(cut+1);
 let hash=0x811c9dc5;
 for(let i=0;i<rest.length;i++)hash=Math.imul(hash^rest.charCodeAt(i),0x01000193)>>>0;
 // Os bits altos do FNV-1a misturam bem (os baixos dependem só dos bits baixos de cada letra).
 return `${op}#${Math.floor(hash/2**32*CHECK_GROUPS)}`;
}
function addToPatch(patch:Patch,key:string,mark:Mark|null){
 const page=checkPage(key);
 (patch.get(page)||patch.set(page,{}).get(page)!)[key]=mark;
}
/** Comandos que aplicam o patch: cria as páginas que vão receber marcações e mescla o JSON (json_patch: null tira a chave). */
function patchStatements(db:PortalDatabase,dataset:string,patch:Patch,now:string,onlyBeforeMigration=false):DatabaseStatement[]{
 const guard=onlyBeforeMigration?' AND NOT EXISTS(SELECT 1 FROM manual_check_pages WHERE dataset=? AND page=?)':'';
 const guardValues=onlyBeforeMigration?[dataset,CHECK_MARKER]:[];
 const statements:DatabaseStatement[]=[];
 const created=[...patch].filter(([,marks])=>Object.values(marks).some(mark=>mark!==null)).map(([page])=>page);
 if(created.length)statements.push(db.prepare(`INSERT OR IGNORE INTO manual_check_pages(dataset,page,marks,total,updated_at) SELECT ?,value,'{}',0,? FROM json_each(?) WHERE true${guard}`).bind(dataset,now,JSON.stringify(created),...guardValues));
 let part:[string,Record<string,Mark|null>][]=[],size=0;
 const flush=()=>{
  if(!part.length)return;
  statements.push(db.prepare(`UPDATE manual_check_pages AS p SET marks=json_patch(p.marks,c.patch),total=(SELECT COUNT(*) FROM json_each(json_patch(p.marks,c.patch))),updated_at=? FROM (SELECT json_extract(value,'$[0]') AS page,json_extract(value,'$[1]') AS patch FROM json_each(?)) AS c WHERE p.dataset=? AND p.page=c.page${guard}`).bind(now,JSON.stringify(part),dataset,...guardValues));
  part=[];size=0;
 };
 for(const entry of patch){
  const bytes=JSON.stringify(entry).length;
  if(part.length&&size+bytes>PATCH_BYTES)flush();
  part.push(entry);size+=bytes;
 }
 flush();
 return statements;
}
/** A tabela de páginas nasce com esta versão. Publicada num dia sem cota de gravação, ela só é
 * criada depois da renovação: até lá, a leitura segue com as marcações do formato antigo. */
const missingPages=(error:unknown)=>missingTable(error,'manual_check_pages');
async function pageRows(db:PortalDatabase,dataset:string){
 try{return (await db.prepare('SELECT page,marks FROM manual_check_pages WHERE dataset=?').bind(dataset).all<{page:string;marks:string}>()).results;}
 catch(error){if(missingPages(error))return [];throw error;}
}
async function isPaged(db:PortalDatabase,dataset:string){
 try{return !!(await db.prepare('SELECT 1 AS present FROM manual_check_pages WHERE dataset=? AND page=?').bind(dataset,CHECK_MARKER).first());}
 catch(error){if(missingPages(error))return false;throw error;}
}
/** Primeira alteração de uma BOM do formato antigo: copia as marcações para as páginas, na mesma transação da alteração. */
async function migrationStatements(db:PortalDatabase,dataset:string,now:string):Promise<DatabaseStatement[]>{
 if(await isPaged(db,dataset))return [];
 const legacy=await db.prepare('SELECT row_key,marked_by,updated_at FROM manual_checks WHERE dataset=?').bind(dataset).all<{row_key:string;marked_by:string;updated_at:string}>();
 const patch:Patch=new Map();
 for(const row of legacy.results)addToPatch(patch,row.row_key,[row.marked_by||'admin',row.updated_at||now]);
 // Se outra gravação converteu a BOM antes, o marcador já existe e a cópia não se repete.
 return [...patchStatements(db,dataset,patch,now,true),db.prepare('INSERT OR IGNORE INTO manual_check_pages(dataset,page,marks,total,updated_at) VALUES(?,?,?,0,?)').bind(dataset,CHECK_MARKER,'{}',now)];
}
/** Chaves marcadas da BOM. As páginas são lidas como texto e só as chaves entram na resposta. */
async function readMarkKeys(db:PortalDatabase,dataset:string){
 const pages=await pageRows(db,dataset);
 const checks:Record<string,true>={};let count=0;
 const add=(key:string)=>{if(!checks[key]){checks[key]=true;count++;}};
 if(!pages.some(page=>page.page===CHECK_MARKER)){
  const legacy=await db.prepare('SELECT row_key FROM manual_checks WHERE dataset=?').bind(dataset).all<{row_key:string}>();
  for(const row of legacy.results)add(row.row_key);
 }
 for(const page of pages){
  if(page.page===CHECK_MARKER)continue;
  const marks=JSON.parse(page.marks) as Record<string,unknown>;
  for(const key in marks)if(Array.isArray(marks[key]))add(key);
 }
 return {checks,count};
}
/** Quantas marcações a BOM tem (páginas: soma das páginas; formato antigo: uma linha por item). */
async function markCount(db:PortalDatabase,dataset:string,paged?:boolean){
 if(paged??await isPaged(db,dataset))return Number((await db.prepare('SELECT COALESCE(SUM(total),0) AS count FROM manual_check_pages WHERE dataset=? AND page<>?').bind(dataset,CHECK_MARKER).first<{count:number}>())?.count||0);
 return Number((await db.prepare('SELECT COUNT(*) AS count FROM manual_checks WHERE dataset=?').bind(dataset).first<{count:number}>())?.count||0);
}

async function manualCheckState(db:PortalDatabase,dataset:string){
 const state=await db.prepare('SELECT revision,updated_at FROM manual_check_state WHERE dataset=?').bind(dataset).first<{revision:number;updated_at:string}>();
 if(state)return {revision:Number(state.revision)||0,updatedAt:state.updated_at||''};
 // Preserve marks made by a previous version that did not have the revision
 // table. They are visible on the first read and migrated on the next write.
 const legacy=await db.prepare('SELECT COUNT(*) AS count,MAX(updated_at) AS updatedAt FROM manual_checks WHERE dataset=?').bind(dataset).first<{count:number;updatedAt:string|null}>();
 return {revision:Number(legacy?.count||0)>0?1:0,updatedAt:legacy?.updatedAt||''};
}

/** Todas as marcações da BOM (só as chaves: a tela não usa quem/quando). */
export async function listManualChecks(db:PortalDatabase,dataset:string){
 const {checks,count}=await readMarkKeys(db,dataset);
 const state=await manualCheckState(db,dataset);
 return {checks,count,revision:state.revision,updatedAt:state.updatedAt};
}

export async function manualChecksStatus(db:PortalDatabase,dataset:string){
 const current=await db.prepare('SELECT revision,updated_at FROM manual_check_state WHERE dataset=?').bind(dataset).first<{revision:number;updated_at:string}>();
 const state=current?{revision:Number(current.revision)||0,updatedAt:current.updated_at||''}:await manualCheckState(db,dataset);
 return {...state,count:await markCount(db,dataset)};
}

/** Polling only needs the revision. Never count all marked rows on each tick. */
export async function manualChecksRevision(db:PortalDatabase,dataset:string){
 const state=await db.prepare('SELECT revision FROM manual_check_state WHERE dataset=?').bind(dataset).first<{revision:number}>();
 if(state)return Number(state.revision)||0;
 // Older datasets may have marks but no revision row. An indexed existence
 // lookup preserves that initial snapshot without scanning/counting it.
 const legacy=await db.prepare('SELECT 1 AS present FROM manual_checks WHERE dataset=? LIMIT 1').bind(dataset).first();
 return legacy?1:0;
}

/** Nova revisão das marcações (quem acompanha relê a lista). Uma BOM antiga sem revisão começa em 2:
 * a leitura anterior já mostrava as marcações antigas como revisão 1. */
async function bumpStatement(db:PortalDatabase,dataset:string,now:string){
 const hasState=await db.prepare('SELECT 1 AS present FROM manual_check_state WHERE dataset=?').bind(dataset).first();
 const legacyRows=hasState?false:Boolean(await db.prepare('SELECT 1 AS present FROM manual_checks WHERE dataset=? LIMIT 1').bind(dataset).first());
 return db.prepare('INSERT INTO manual_check_state(dataset,revision,updated_at) VALUES(?,?,?) ON CONFLICT(dataset) DO UPDATE SET revision=manual_check_state.revision+1,updated_at=excluded.updated_at').bind(dataset,legacyRows?2:1,now);
}

export async function updateManualChecks(db:PortalDatabase,dataset:string,keys:string[],checked:boolean,markedBy:'admin'|'viewer'='admin'){
 const unique=[...new Set(keys.map(key=>String(key).trim()).filter(key=>key.length>0&&key.length<=500))];
 if(unique.length>CHECK_LIMIT)throw Error(`Marque no máximo ${CHECK_LIMIT.toLocaleString('pt-BR')} itens por vez.`);
 const now=new Date().toISOString();
 const patch:Patch=new Map();
 for(const key of unique)addToPatch(patch,key,checked?[markedBy,now]:null);
 // Uma transação: cópia do formato antigo (se ainda não foi feita), a alteração e a nova revisão.
 const bump=await bumpStatement(db,dataset,now);
 await db.batch([...await migrationStatements(db,dataset,now),...patchStatements(db,dataset,patch,now),bump]);
 // A write response only needs the new revision. Returning every marked row
 // here made one checkbox click grow with the whole history of the dataset.
 return {...await manualChecksStatus(db,dataset),changed:unique.length,checked};
}
/** Tira todas as marcações da BOM: apaga as páginas (as linhas do formato antigo ficam ignoradas pelo marcador). */
export async function clearManualChecks(db:PortalDatabase,dataset:string){
 const now=new Date().toISOString();
 const bump=await bumpStatement(db,dataset,now);
 await db.batch([
  db.prepare('DELETE FROM manual_check_pages WHERE dataset=? AND page<>?').bind(dataset,CHECK_MARKER),
  db.prepare('INSERT OR IGNORE INTO manual_check_pages(dataset,page,marks,total,updated_at) VALUES(?,?,?,0,?)').bind(dataset,CHECK_MARKER,'{}',now),
  bump
 ]);
}
/** Última MB51 (do robô ou enviada em arquivo) e último depósito da rodada (1500): o BOM × OP aberto relê sozinho quando mudam. */
export async function sapReadTimes(db:PortalDatabase):Promise<{mb51At:string;stockAt:string}>{
 const rows=await db.prepare('SELECT id,updated_at FROM datasets WHERE id IN (?,?,?)').bind(SAP_MB51_ID,MB51_FILE_ID,'1500').all<{id:string;updated_at:string}>();
 const at=(id:string)=>rows.results.find(row=>row.id===id)?.updated_at||'';
 return {mb51At:[at(SAP_MB51_ID),at(MB51_FILE_ID)].sort().at(-1)!,stockAt:at('1500')};
}
export async function opStatusRevision(db:PortalDatabase,dataset:string){
 const row=await db.prepare('SELECT revision FROM op_status_state WHERE dataset=?').bind(dataset).first<{revision:number}>();
 return Number(row?.revision||0);
}
export async function listOpStatuses(db:PortalDatabase,dataset:string){
 const [rows,state]=await db.batch([
  db.prepare('SELECT op,status,updated_at FROM op_statuses WHERE dataset=? ORDER BY op').bind(dataset),
  db.prepare('SELECT revision FROM op_status_state WHERE dataset=?').bind(dataset)
 ]);
 const statuses:OpStatuses={};
 for(const row of rows.results as {op:string;status:OpStatus;updated_at:string}[])statuses[row.op]={status:row.status,updatedAt:row.updated_at};
 return {statuses,revision:Number((state.results[0] as any)?.revision||0)};
}
/** "Tudo OK": muda o status de várias OPs da mesma BOM numa única transação
 * (uma revisão só), sem gravar uma marcação por material. */
export async function updateOpStatuses(db:PortalDatabase,dataset:string,ops:unknown,status:OpStatus){
 if(!isOpStatus(status)||!Array.isArray(ops)||!ops.length||ops.length>1000||ops.some(op=>typeof op!=='string'||!/^\d{8,18}$/.test(op)))throw Error('Status ou OPs inválidos.');
 const source=await read(db,dataset);
 const unique=[...new Set(ops as string[])];
 const foreign=unique.filter(op=>!source?.ops?.includes(op));
 if(foreign.length)throw Error(`${foreign.length} OP(s) não pertencem à BOM selecionada.`);
 const now=new Date().toISOString();
 // Multi-row statements (25 OPs = 100 parameters, the D1 per-query limit) keep
 // the whole change in a handful of statements and one transaction.
 const statements=[];
 for(let i=0;i<unique.length;i+=25){
  const chunk=unique.slice(i,i+25);
  statements.push(db.prepare(`INSERT INTO op_statuses(dataset,op,status,updated_at) VALUES ${chunk.map(()=>'(?,?,?,?)').join(',')} ON CONFLICT(dataset,op) DO UPDATE SET status=excluded.status,updated_at=excluded.updated_at`).bind(...chunk.flatMap(op=>[dataset,op,status,now])));
 }
 statements.push(db.prepare('INSERT INTO op_status_state(dataset,revision,updated_at) VALUES(?,1,?) ON CONFLICT(dataset) DO UPDATE SET revision=op_status_state.revision+1,updated_at=excluded.updated_at').bind(dataset,now));
 await db.batch(statements);
 return listOpStatuses(db,dataset);
}
export async function updateOpStatus(db:PortalDatabase,dataset:string,op:string,status:OpStatus){
 if(!isOpStatus(status)||!/^\d{8,18}$/.test(op))throw Error('Status ou OP inválidos.');
 const source=await read(db,dataset);
 if(!source?.ops?.includes(op))throw Error('Esta OP não pertence à BOM selecionada.');
 const now=new Date().toISOString();
 await db.batch([
  db.prepare('INSERT INTO op_statuses(dataset,op,status,updated_at) VALUES(?,?,?,?) ON CONFLICT(dataset,op) DO UPDATE SET status=excluded.status,updated_at=excluded.updated_at').bind(dataset,op,status,now),
  db.prepare('INSERT INTO op_status_state(dataset,revision,updated_at) VALUES(?,1,?) ON CONFLICT(dataset) DO UPDATE SET revision=op_status_state.revision+1,updated_at=excluded.updated_at').bind(dataset,now)
 ]);
 return listOpStatuses(db,dataset);
}
export function initial(id:string):Dataset|null{
 if(id==='consumo:bc22x-1268')return {...seed.models[0],id,version:'seed',updatedAt:'2026-09-02'};
 if(id==='7000')return {id,name:'Depósito 7000',revision:'',source:'BOM BC22X · aba 7000',updatedAt:'2026-09-02',version:'seed',rows:seed.stock};
 const stock=stockModule(id);
 if(stock)return {id,name:stock.name,revision:'',source:'Aguardando primeira leitura',rows:[],version:'seed'};
 return null;
}
export async function list(db:PortalDatabase){
 const result=await db.prepare('SELECT id,metadata,updated_at,generation FROM datasets WHERE id LIKE ?').bind('consumo:%').all<any>();
 const {rows,...base}=seed.models[0];const map=new Map<string,any>([['consumo:bc22x-1268',{...base,id:'consumo:bc22x-1268',version:'seed'}]]);
 for(const r of result.results){const meta=JSON.parse(r.metadata);if(meta.deleted===true)map.delete(r.id);else map.set(r.id,{...meta,id:r.id,version:r.generation,updatedAt:r.updated_at});}return [...map.values()];
}
/** BOMs do plano (OEBOM): só os metadados, sem as linhas. */
export async function listPlans(db:PortalDatabase){
 const result=await db.prepare('SELECT id,metadata,updated_at,generation FROM datasets WHERE id LIKE ?').bind('plano:%').all<any>();
 return result.results.map(r=>({...JSON.parse(r.metadata),id:r.id,version:r.generation,updatedAt:r.updated_at})).sort((a,b)=>String(a.name).localeCompare(String(b.name)));
}
/** Muda só os ônibus restantes de uma BOM do plano, sem reenviar as linhas. */
export async function updatePlanUnits(db:PortalDatabase,id:string,units:unknown){
 if(!/^plano:[a-z0-9-]{1,120}$/.test(id))throw new DatasetRemovalError('BOM do plano inválida.',400);
 if(!validPlanUnits(units))throw new DatasetRemovalError('Informe os ônibus restantes (número inteiro, 0 ou mais).',400);
 const old=await db.prepare('SELECT generation,metadata FROM datasets WHERE id=?').bind(id).first<{generation:string;metadata:string}>();
 if(!old)throw new DatasetRemovalError('BOM do plano não encontrada. Atualize a lista.',404);
 let meta:Record<string,unknown>={};try{meta=JSON.parse(old.metadata);}catch{}
 const now=new Date().toISOString();
 const result=await db.prepare('UPDATE datasets SET metadata=?,updated_at=? WHERE id=? AND generation=?').bind(JSON.stringify({...meta,units}),now,id,old.generation).run();
 if(!result.meta?.changes)throw new DatasetRemovalError('Esta BOM foi alterada durante a gravação. Recarregue a página.',409);
 return {...meta,id,units,version:old.generation,updatedAt:now};
}
/* Linhas de uma base (BOM, plano ou depósito): em blocos de até ~90 KB (worker/chunks.ts).
 * As bases gravadas antes ficam com um item por linha e continuam legíveis. */
export {packChunks as packEntries,chunkItems as entryRows};
/** Quantos itens a base guarda (blocos contam seus itens), sem trazer as linhas para o Worker. */
const ENTRY_COUNT="COALESCE(SUM(CASE WHEN json_type(payload)='array' THEN json_array_length(payload) ELSE 1 END),0)";
export async function read(db:PortalDatabase,id:string):Promise<Dataset|null>{
 // One SQL statement reads metadata and rows from the same committed generation.
 const result=await db.prepare('SELECT d.metadata,d.generation,d.updated_at,e.payload FROM datasets d LEFT JOIN entries e ON e.dataset=d.id AND e.generation=d.generation WHERE d.id=? ORDER BY CAST(e.id AS INTEGER)').bind(id).all<any>();
 if(!result.results.length)return initial(id);const d=result.results[0],metadata=JSON.parse(d.metadata);
 if(metadata.deleted===true)return null;
 const saved={...metadata,id,version:d.generation,updatedAt:d.updated_at,rows:result.results.filter(r=>r.payload!==null).flatMap(r=>chunkItems(r.payload))};
 if(id==='consumo:bc22x-1268'){try{validateRows(saved.rows,'consumo');}catch{const fallback=initial(id)!;return {...fallback,version:d.generation,source:fallback.source+' · estrutura recuperada do Excel enviado'};}}
 return saved;
}
export async function save(db:PortalDatabase,d:Dataset,expectedUpdatedAt?:string){
 const kind=d.id?.startsWith('consumo:')?'consumo':d.id?.startsWith('plano:')?'plano':d.id;
 if((kind!=='consumo'&&kind!=='plano'&&!stockModule(kind))||d.id.length>200||typeof d.name!=='string'||!d.name.trim()||d.name.length>200||!Array.isArray(d.rows))throw Error('Dados incompletos ou módulo inválido.');
 if(kind==='plano'){
  // BOM do plano (OEBOM): quantidade por ônibus × ônibus restantes, sem OPs.
  if(!/^plano:[a-z0-9-]{1,120}$/.test(d.id))throw Error('Identificador da BOM do plano inválido.');
  if(!validPlanUnits(d.units))throw Error('Informe os ônibus restantes (número inteiro, 0 ou mais).');
  validatePlanRows(d.rows);
 }else validateRows(d.rows,kind);
 const meta={id:d.id,name:d.name,revision:d.revision||'',ops:kind==='plano'?[]:d.ops||[],source:d.source||'',...(stockModule(kind)&&d.stockOrigin==='sap-agent'?{stockOrigin:'sap-agent' as const,stockJobId:d.stockJobId,...(d.received?{received:true}:{}),...(d.readAt?{readAt:d.readAt}:{})}:{}),reviewRequired:!!d.reviewRequired,sheetId:d.sheetId,sheetName:d.sheetName,...(kind==='plano'?{units:d.units,model:String(d.model||''),dwb:String(d.dwb||'')}:{})};
 return persistSnapshot(db,d,meta,expectedUpdatedAt);
}

export const SAP_MB51_ID='sap:mb51';

/** Called only after the paired SAP worker's MB51 has passed scope validation. */
export function saveSapMb51(db:PortalDatabase,rows:Dataset['rows'],orders:string[],jobId:string,version?:string){
 const metadata={id:SAP_MB51_ID,name:'MB51',revision:'',ops:orders,source:'SAP · MB51 · BR02',stockJobId:jobId};
 return persistSnapshot(db,{...metadata,rows,version},metadata);
}

/** MB51 enviada em arquivo pelo ADM, compactada, separada da do robô. */
export const MB51_FILE_ID='sap:mb51-arquivo';
export function saveMb51File(db:PortalDatabase,parts:string[],readAt:string,count:number,version:string){
 const metadata={id:MB51_FILE_ID,name:'MB51',revision:'',source:'MB51 enviada em arquivo',readAt,count};
 return persistSnapshot(db,{...metadata,rows:parts.map(data=>({data})),version},metadata);
}

/** Layout separado da BOM para conservar o consumo e as conferências. */
export function savePostoLayout(db:PortalDatabase,project:Pick<Dataset,'id'|'name'|'revision'>,rows:PostoRow[],fileName:string,sheet:string,version:string){
 const meta={id:'posto:'+project.id,name:project.name,revision:project.revision,source:fileName,sheetName:sheet};
 return persistSnapshot(db,{...meta,rows,version},meta);
}

async function persistSnapshot<T extends Omit<Dataset,'rows'>>(db:PortalDatabase,d:Dataset,meta:T,expectedUpdatedAt?:string){
 const rows=d.rows;
 const old=await db.prepare('SELECT generation,updated_at FROM datasets WHERE id=?').bind(d.id).first<{generation:string;updated_at:string}>();
 if((old?.generation??(initial(d.id)?'seed':'new'))!==(d.version??'new'))throw Error('Outra atualização foi salva. Atualize a página antes de importar novamente.');
 if(expectedUpdatedAt!==undefined&&(old?.updated_at??initial(d.id)?.updatedAt??'')!==expectedUpdatedAt)throw Error('Outra atualização foi salva. Verifique as OPs novamente.');
 const generation=crypto.randomUUID(),now=new Date().toISOString();
 const chunks=packChunks(rows);
 try {
  // Até 10 blocos (~900 KB) por envio ao banco.
  for(let i=0;i<chunks.length;i+=10)await db.batch(chunks.slice(i,i+10).map((payload,j)=>db.prepare('INSERT INTO entries(dataset,generation,id,payload) VALUES(?,?,?,?)').bind(d.id,generation,String(i+j),payload)));
  const result=old?await db.prepare('UPDATE datasets SET generation=?,metadata=?,updated_at=? WHERE id=? AND generation=?'+(expectedUpdatedAt===undefined?'':' AND updated_at=?')).bind(generation,JSON.stringify(meta),now,d.id,old.generation,...(expectedUpdatedAt===undefined?[]:[expectedUpdatedAt])).run():await db.prepare('INSERT OR IGNORE INTO datasets(id,generation,metadata,updated_at) VALUES(?,?,?,?)').bind(d.id,generation,JSON.stringify(meta),now).run();
  if(!result.meta.changes)throw Error('Outra atualização foi salva. Recarregue antes de continuar.');
 }catch(e){
  // Never delete a generation that may already have been committed.
  await db.prepare('DELETE FROM entries WHERE dataset=? AND generation=? AND NOT EXISTS(SELECT 1 FROM datasets WHERE id=? AND generation=?)').bind(d.id,generation,d.id,generation).run().catch(()=>{});throw e;
 }
 // Remove only the exact previous snapshot; concurrent writers stay intact.
 if(old)await db.prepare('DELETE FROM entries WHERE dataset=? AND generation=?').bind(d.id,old.generation).run().catch(()=>{});
 return {...meta,rows,version:generation,updatedAt:now};
}
/** A referência embutida mantém seu nome; exclusão usa um marcador persistente. */
export const PROTECTED_BOMS=new Set(['consumo:bc22x-1268']);
export class DatasetRemovalError extends Error{constructor(message:string,readonly status:number){super(message);}}
/** Apaga uma BOM cadastrada e tudo o que pertence somente a ela (linhas, status
 * das OPs e marcações OK), numa única transação. Depósitos, outras BOMs, notas
 * da Ana e o SAP não são alterados. A versão impede apagar uma BOM que outra
 * pessoa acabou de substituir. */
export async function removeDataset(db:PortalDatabase,id:string,version:string){
 if(!/^consumo:.{1,190}$/.test(id)&&!/^plano:[a-z0-9-]{1,120}$/.test(id))throw new DatasetRemovalError('Somente BOMs cadastradas podem ser apagadas.',400);
 const old=await db.prepare('SELECT generation,metadata FROM datasets WHERE id=?').bind(id).first<{generation:string;metadata:string}>();
 const builtIn=PROTECTED_BOMS.has(id),fallback=!old&&builtIn?initial(id):null;
 let meta:Record<string,any>=old?JSON.parse(old.metadata):fallback||{};
 if(meta.deleted===true||!old&&!fallback)throw new DatasetRemovalError('BOM não encontrada. Ela pode ter sido apagada por outra pessoa; atualize a lista.',404);
 const previous=old?.generation||'seed';
 if(!version||previous!==version)throw new DatasetRemovalError('Esta BOM foi alterada depois que você a abriu. Recarregue a página antes de apagar.',409);
 // Para o resumo: itens da base e marcações OK (páginas ou formato antigo).
 const items=fallback?fallback.rows.length:Number((await db.prepare(`SELECT ${ENTRY_COUNT} AS count FROM entries WHERE dataset=? AND generation=?`).bind(id,previous).first<{count:number}>())?.count||0);
 const paged=await isPaged(db,id),checks=await markCount(db,id,paged);
 // Dependent rows are removed only if the dataset row itself was removed in this
 // same transaction (NOT EXISTS), so a version conflict deletes nothing.
 // Keep a small tombstone for the built-in BOM, otherwise the package would
 // recreate it on the next read. A failed version lease cleans up nothing.
 const tombstone=crypto.randomUUID(),now=new Date().toISOString();
 const gone=builtIn?'EXISTS(SELECT 1 FROM datasets WHERE id=? AND generation=?)':'NOT EXISTS(SELECT 1 FROM datasets WHERE id=?)';
 const guard=builtIn?[id,tombstone]:[id];
 const removal=builtIn
  ?old
   ?db.prepare('UPDATE datasets SET generation=?,metadata=?,updated_at=? WHERE id=? AND generation=?').bind(tombstone,JSON.stringify({id,deleted:true}),now,id,previous)
   :db.prepare('INSERT OR IGNORE INTO datasets(id,generation,metadata,updated_at) VALUES(?,?,?,?)').bind(id,tombstone,JSON.stringify({id,deleted:true}),now)
  :db.prepare('DELETE FROM datasets WHERE id=? AND generation=?').bind(id,previous);
 const results=await db.batch([
  removal,
  db.prepare(`DELETE FROM entries WHERE dataset=? AND ${gone}`).bind(id,...guard),
  db.prepare(`DELETE FROM manual_checks WHERE dataset=? AND ${gone}`).bind(id,...guard),
  db.prepare(`DELETE FROM manual_check_pages WHERE dataset=? AND ${gone}`).bind(id,...guard),
  db.prepare(`DELETE FROM manual_check_state WHERE dataset=? AND ${gone}`).bind(id,...guard),
  db.prepare(`DELETE FROM op_statuses WHERE dataset=? AND ${gone}`).bind(id,...guard),
  db.prepare(`DELETE FROM op_status_state WHERE dataset=? AND ${gone}`).bind(id,...guard),
 ]);
 if(!results[0]?.meta?.changes)throw new DatasetRemovalError('Esta BOM foi alterada durante a exclusão. Recarregue a página.',409);
 // Peças KIT/removidas e motivos do robô (as tabelas só existem depois da primeira marcação).
 for(const table of ['part_flags','op_status_auto'])await db.prepare(`DELETE FROM ${table} WHERE dataset=? AND ${gone}`).bind(id,...guard).run().catch(()=>{});
 return {deleted:id,name:meta.name||'',revision:meta.revision||'',rows:items,checks,statuses:Number(results[5]?.meta?.changes||0)};
}
/** Corrige nome/revisão de uma BOM cadastrada sem reenviar as linhas. */
export async function updateDatasetMeta(db:PortalDatabase,id:string,version:string,changes:{name?:unknown;revision?:unknown;ops?:unknown}){
 if(!/^consumo:.{1,190}$/.test(id))throw new DatasetRemovalError('Somente BOMs cadastradas podem ser renomeadas.',400);
 if(PROTECTED_BOMS.has(id))throw new DatasetRemovalError('A BOM de referência do pacote não pode ser renomeada.',400);
 const name=String(changes.name??'').trim(),revision=String(changes.revision??'').trim();
 if(!name||name.length>120||revision.length>120)throw new DatasetRemovalError('Informe o modelo (até 120 caracteres) e a revisão (até 120 caracteres).',400);
 let ops:string[]|undefined;
 if(changes.ops!==undefined){
  if(!Array.isArray(changes.ops)||changes.ops.some(op=>typeof op!=='string'||!/^\d{8,18}$/.test(op.trim())))throw new DatasetRemovalError('Informe as OPs com 8 a 18 dígitos.',400);
  ops=[...new Set((changes.ops as string[]).map(op=>op.trim()))];
  if(!ops.length||ops.length>1000)throw new DatasetRemovalError('A BOM precisa ter entre 1 e 1.000 OPs.',400);
 }
 const old=await db.prepare('SELECT generation,metadata FROM datasets WHERE id=?').bind(id).first<{generation:string;metadata:string}>();
 if(!old)throw new DatasetRemovalError('BOM não encontrada. Ela pode ter sido apagada; atualize a lista.',404);
 if(!version||old.generation!==version)throw new DatasetRemovalError('Esta BOM foi alterada depois que você a abriu. Recarregue a página.',409);
 let meta:Record<string,unknown>={};try{meta=JSON.parse(old.metadata);}catch{}
 const next={...meta,name,revision,...(ops?{ops}:{})},now=new Date().toISOString();
 const result=await db.prepare('UPDATE datasets SET metadata=?,updated_at=? WHERE id=? AND generation=?').bind(JSON.stringify(next),now,id,old.generation).run();
 if(!result.meta?.changes)throw new DatasetRemovalError('Esta BOM foi alterada durante a gravação. Recarregue a página.',409);
 return {id,name,revision,ops:(next as {ops?:string[]}).ops||[],version:old.generation,updatedAt:now};
}



