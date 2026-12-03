import type {PortalDatabase} from './database';
import type {PortalRole} from './auth';
import {schemaGate} from './schema-gate';
const schema=schemaGate(db=>db.batch([
 db.prepare("CREATE TABLE IF NOT EXISTS ana_notes(seq INTEGER PRIMARY KEY AUTOINCREMENT,id TEXT NOT NULL UNIQUE,op TEXT NOT NULL,material TEXT NOT NULL DEFAULT '',text TEXT NOT NULL,author_role TEXT NOT NULL,created_at TEXT NOT NULL)"),
 db.prepare('CREATE INDEX IF NOT EXISTS ana_notes_op_seq ON ana_notes(op,seq)')
]));
const json=(value:unknown,status=200)=>Response.json(value,{status,headers:{'Cache-Control':'no-store','X-Content-Type-Options':'nosniff'}});
const validOp=(value:unknown):value is string=>typeof value==='string'&&/^[A-Z0-9][A-Z0-9._-]{0,39}$/.test(value);
const validMaterial=(value:unknown):value is string=>typeof value==='string'&&/^[A-Z0-9._/-]{0,80}$/.test(value);
type Note={seq:number;id:string;op:string;material:string;text:string;author_role:string;created_at:string};
/** Append-only, idempotent notes. No last-writer overwrite of another analyst. */
export async function anaNotesRoute(req:Request,db:PortalDatabase,role:PortalRole){
 if(!db)return json({error:'Banco de dados não configurado.'},503);
 const url=new URL(req.url),canWrite=role==='admin'||role==='analyst';
 if(req.method!=='GET'&&req.method!=='POST')return json({error:'Método não permitido.'},405);
 if(req.method==='POST'&&!canWrite)return json({error:'O perfil Consulta pode ler observações. Use o acesso de Analista ou Administrador para escrever.'},403);
 if(req.method==='POST'&&(req.headers.get('origin')!==url.origin||req.headers.get('sec-fetch-site')==='cross-site'))return json({error:'Origem inválida.'},403);
 // Ler não depende de gravar (sem cota de gravação do D1, as notas continuam visíveis).
 await (req.method==='GET'?schema.read:schema.write)(db);
 if(req.method==='GET'){
  if(url.searchParams.has('ops')){
   let ops:unknown;try{ops=JSON.parse(url.searchParams.get('ops')||'');}catch{return json({error:'Informe uma lista de OPs válida.'},400);}
   if(!Array.isArray(ops)||!ops.length||ops.length>100||ops.some(op=>!validOp(op))||new Set(ops).size!==ops.length)return json({error:'Informe até 100 OPs válidas por leitura.'},400);
   const scope=JSON.stringify(ops),after=Number(url.searchParams.get('after')||0);
   const current=await db.prepare('SELECT COALESCE(MAX(seq),0) AS revision FROM ana_notes WHERE op IN (SELECT value FROM json_each(?))').bind(scope).first<{revision:number}>();
   const revision=url.searchParams.has('snapshot')?Number(url.searchParams.get('snapshot')):current?.revision||0;
   if(!Number.isSafeInteger(after)||after<0||!Number.isSafeInteger(revision)||revision<0||revision>(current?.revision||0)||after>revision)return json({error:'Página inválida.'},400);
   const result=await db.prepare('SELECT * FROM ana_notes WHERE op IN (SELECT value FROM json_each(?)) AND seq>? AND seq<=? ORDER BY seq ASC LIMIT 201').bind(scope,after,revision).all<Note>();
   const notes=result.results.slice(0,200);
   return json({notes,revision,canWrite,nextAfter:result.results.length>200?notes.at(-1)!.seq:null});
  }
  const op=url.searchParams.get('op')||'',material=url.searchParams.get('material')||'';
  if(!validOp(op)||!validMaterial(material))return json({error:'Informe uma OP e material válidos.'},400);
  const before=Number(url.searchParams.get('before')||0);
  if(!Number.isSafeInteger(before)||before<0)return json({error:'Página inválida.'},400);
  const scope="op=? AND (?='' OR material=?)";
  const current=await db.prepare('SELECT COALESCE(MAX(seq),0) AS revision FROM ana_notes WHERE '+scope).bind(op,material,material).first<{revision:number}>();
  const revision=current?.revision||0;
  if(!before&&url.searchParams.has('revision')&&Number(url.searchParams.get('revision'))===revision)return json({unchanged:true,revision,canWrite});
  const result=await db.prepare('SELECT * FROM ana_notes WHERE '+scope+' AND (?=0 OR seq<?) ORDER BY seq DESC LIMIT 51').bind(op,material,material,before,before).all<Note>();
  const notes=result.results.slice(0,50);
  return json({notes,revision,canWrite,nextBefore:result.results.length>50?notes.at(-1)!.seq:null});
 }
 if(!req.headers.get('content-type')?.startsWith('application/json'))return json({error:'Formato inválido.'},415);
 // 4.000 caracteres de texto + até 100 OPs na réplica cabem com folga em 64 KB.
 if(Number(req.headers.get('content-length')||0)>64000)return json({error:'Observação muito grande.'},413);
 const reader=req.body?.getReader();if(!reader)return json({error:'Envio vazio.'},400);
 const chunks:string[]=[],decoder=new TextDecoder();let size=0;
 while(true){const {done,value}=await reader.read();if(done)break;size+=value.length;if(size>64000){await reader.cancel();return json({error:'Observação muito grande.'},413);}chunks.push(decoder.decode(value,{stream:true}));}
 chunks.push(decoder.decode());
 let data:Record<string,unknown>;try{data=JSON.parse(chunks.join(''));}catch{return json({error:'Formato inválido.'},400);}
 if(!data||!validOp(data.op)||!validMaterial(data.material)||typeof data.text!=='string'||!data.text.trim()||data.text.length>4000||typeof data.id!=='string'||!/^[a-f0-9-]{36}$/i.test(data.id))return json({error:'Informe a OP e uma observação de até 4.000 caracteres.'},400);
 // Réplica: a mesma observação em outras OPs (mesmo material), cada uma com o próprio id.
 const replicate=data.replicate===undefined?[]:data.replicate;
 if(!Array.isArray(replicate)||replicate.length>100||replicate.some(item=>!item||typeof item!=='object'||!validOp((item as {op?:unknown}).op)||typeof (item as {id?:unknown}).id!=='string'||!/^[a-f0-9-]{36}$/i.test((item as {id:string}).id)))return json({error:'Replique a observação para até 100 OPs.'},400);
 const targets=(replicate as {op:string;id:string}[]).map(item=>({op:item.op,id:item.id}));
 if(new Set(targets.map(item=>item.op)).size!==targets.length||targets.some(item=>item.op===data.op)||new Set([data.id,...targets.map(item=>item.id)]).size!==targets.length+1)return json({error:'A réplica tem OPs repetidas.'},400);
 const text=data.text.trim(),now=new Date().toISOString();
 await db.prepare('INSERT INTO ana_notes(id,op,material,text,author_role,created_at) VALUES(?,?,?,?,?,?) ON CONFLICT(id) DO NOTHING').bind(data.id,data.op,data.material,text,role,now).run();
 const note=await db.prepare('SELECT * FROM ana_notes WHERE id=?').bind(data.id).first<Note>();
 if(!note||note.op!==data.op||note.material!==data.material||note.text!==text)return json({error:'Este envio já foi usado para outra observação. Reabra o formulário.'},409);
 if(targets.length){
  // Uma instrução só (json_each), qualquer que seja o número de OPs: cabe no limite de consultas do D1.
  const list=JSON.stringify(targets);
  await db.prepare("INSERT INTO ana_notes(id,op,material,text,author_role,created_at) SELECT json_extract(value,'$.id'),json_extract(value,'$.op'),?,?,?,? FROM json_each(?) WHERE true ON CONFLICT(id) DO NOTHING").bind(data.material,text,role,now,list).run();
  const stored=await db.prepare("SELECT id,op,material,text FROM ana_notes WHERE id IN (SELECT json_extract(value,'$.id') FROM json_each(?))").bind(list).all<{id:string;op:string;material:string;text:string}>();
  const byId=new Map(targets.map(item=>[item.id,item.op]));
  if(stored.results.length!==targets.length||stored.results.some(row=>byId.get(row.id)!==row.op||row.material!==data.material||row.text!==text))return json({error:'Este envio já foi usado para outra observação. Reabra o formulário.'},409);
 }
 return json({note,replicated:targets.length,canWrite},200);
}

export async function emailNotesByIds(db:PortalDatabase,ids:string[]){
 await schema.read(db);
 const result=await db.prepare('SELECT * FROM ana_notes WHERE id IN (SELECT value FROM json_each(?)) ORDER BY seq').bind(JSON.stringify(ids)).all<Note>();
 return result.results;
}

