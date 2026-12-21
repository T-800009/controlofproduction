// Contagens do Inventário (7000/7001) guardadas no banco: celular, PC e colegas veem a mesma contagem.
// Uma linha por depósito + material; apagar a contagem apaga a linha.
import type {PortalDatabase} from './database';
import type {PortalRole} from './auth';
import {sameOrigin} from './auth';
import {missingTable,schemaGate} from './schema-gate';

const schema=schemaGate(db=>db.prepare('CREATE TABLE IF NOT EXISTS inventory_counts(item_key TEXT PRIMARY KEY NOT NULL,counted REAL NOT NULL,counted_by TEXT NOT NULL,counted_at TEXT NOT NULL)').run());
const json=(value:unknown,status=200)=>Response.json(value,{status,headers:{'Cache-Control':'no-store','X-Content-Type-Options':'nosniff'}});
/** Chave do inventário: "7000|12060467-00". */
const validKey=(value:unknown):value is string=>typeof value==='string'&&/^700[01]\|[A-Za-z0-9][A-Za-z0-9._/ -]{0,59}$/.test(value);
type Stored={item_key:string;counted:number;counted_by:string;counted_at:string};
export type InventoryCounts=Record<string,{counted:number;at:string;by:string}>;

async function list(db:PortalDatabase):Promise<{counts:InventoryCounts;revision:string}>{
 const result=await db.prepare('SELECT item_key,counted,counted_by,counted_at FROM inventory_counts').all<Stored>();
 const counts:InventoryCounts={};let revision='';
 for(const row of result.results){counts[row.item_key]={counted:Number(row.counted),at:row.counted_at,by:row.counted_by};if(row.counted_at>revision)revision=row.counted_at;}
 return {counts,revision:revision+'#'+result.results.length};
}
const roleLabel=(role:PortalRole)=>role==='admin'?'ADM':role==='analyst'?'Analista':'Consulta';

/** GET: todos leem. POST/PUT {key,counted|null}: grava ou apaga uma contagem. DELETE: ADM limpa tudo. */
export async function inventoryCountsRoute(req:Request,db:PortalDatabase,role:PortalRole){
 if(!db)return json({error:'Banco de dados não configurado.'},503);
 const canEdit=role!=='viewer';
 if(req.method==='GET'){
  await schema.read(db);
  const data=await list(db).catch(error=>{if(missingTable(error,'inventory_counts'))return {counts:{},revision:'#0'};throw error;});
  const since=new URL(req.url).searchParams.get('revision');
  if(since&&since===data.revision)return json({unchanged:true,revision:data.revision,canEdit,canClear:role==='admin'});
  return json({...data,canEdit,canClear:role==='admin'});
 }
 if(!sameOrigin(req))return json({error:'Origem inválida.'},403);
 if(req.method==='DELETE'){
  if(role!=='admin')return json({error:'Somente o administrador apaga todas as contagens.'},403);
  await schema.write(db);
  await db.prepare('DELETE FROM inventory_counts').run();
  return json({...await list(db),canEdit,canClear:true});
 }
 if(req.method!=='PUT'&&req.method!=='POST')return json({error:'Método não permitido.'},405);
 if(!canEdit)return json({error:'Entre com a senha para anotar contagens.'},403);
 if(!req.headers.get('content-type')?.startsWith('application/json'))return json({error:'Formato inválido.'},415);
 if(Number(req.headers.get('content-length')||0)>2000)return json({error:'Dados inválidos.'},413);
 let body:{key?:unknown;counted?:unknown};
 try{body=await req.json();}catch{return json({error:'Formato inválido.'},400);}
 if(!validKey(body?.key))return json({error:'Material inválido.'},400);
 const counted=body.counted;
 if(counted!==null&&(typeof counted!=='number'||!Number.isFinite(counted)||counted<0||counted>1e9))return json({error:'Quantidade inválida.'},400);
 await schema.write(db);
 if(counted===null)await db.prepare('DELETE FROM inventory_counts WHERE item_key=?').bind(body.key).run();
 else await db.prepare('INSERT INTO inventory_counts(item_key,counted,counted_by,counted_at) VALUES(?,?,?,?) ON CONFLICT(item_key) DO UPDATE SET counted=excluded.counted,counted_by=excluded.counted_by,counted_at=excluded.counted_at')
  .bind(body.key,counted,roleLabel(role),new Date().toISOString()).run();
 return json({...await list(db),canEdit,canClear:role==='admin'});
}
