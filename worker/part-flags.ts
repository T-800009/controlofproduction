// Peças da BOM marcadas pelo ADM: KIT (não vira pedido ao 2000) e Removida (fora da BOM nesta conferência).
// Uma linha por BOM + material; sem marcação nenhuma, a linha é apagada.
import type {PortalDatabase} from './database';
import type {PortalRole} from './auth';
import {sameOrigin} from './auth';
import {missingTable,schemaGate} from './schema-gate';

const schema=schemaGate(db=>db.prepare('CREATE TABLE IF NOT EXISTS part_flags(dataset TEXT NOT NULL,material TEXT NOT NULL,kit INTEGER NOT NULL DEFAULT 0,removed INTEGER NOT NULL DEFAULT 0,updated_at TEXT NOT NULL,PRIMARY KEY(dataset,material))').run());
const json=(value:unknown,status=200)=>Response.json(value,{status,headers:{'Cache-Control':'no-store','X-Content-Type-Options':'nosniff'}});
const validDataset=(value:unknown):value is string=>typeof value==='string'&&/^consumo:.{1,190}$/.test(value);
const validMaterial=(value:unknown):value is string=>typeof value==='string'&&/^[A-Za-z0-9][A-Za-z0-9._/ -]{0,59}$/.test(value.trim());
type Stored={material:string;kit:number;removed:number;updated_at:string};
async function list(db:PortalDatabase,dataset:string){
 const result=await db.prepare('SELECT material,kit,removed,updated_at FROM part_flags WHERE dataset=? ORDER BY material').bind(dataset).all<Stored>();
 return result.results.map(row=>({material:row.material,kit:!!row.kit,removed:!!row.removed,updatedAt:row.updated_at}));
}
/** Sem a tabela, a BOM ainda não tem peça marcada. */
export async function readPartFlags(db:PortalDatabase,dataset:string){
 await schema.read(db);
 return list(db,dataset).catch(error=>{if(missingTable(error,'part_flags'))return [];throw error;});
}

/** GET: todos leem. POST: só o ADM marca KIT ou remove/restaura a peça. */
export async function partFlagsRoute(req:Request,db:PortalDatabase,role:PortalRole){
 if(!db)return json({error:'Banco de dados não configurado.'},503);
 const url=new URL(req.url),dataset=url.searchParams.get('id')||'';
 if(!validDataset(dataset))return json({error:'BOM inválida.'},400);
 const canEdit=role==='admin';
 // Ler não depende de gravar (sem cota de gravação do D1, as marcações continuam visíveis).
 if(req.method==='GET'){
  return json({flags:await readPartFlags(db,dataset),canEdit});
 }
 if(req.method!=='POST')return json({error:'Método não permitido.'},405);
 if(!canEdit)return json({error:'Somente o administrador marca KIT ou remove peças da BOM.'},403);
 if(!sameOrigin(req))return json({error:'Origem inválida.'},403);
 if(!req.headers.get('content-type')?.startsWith('application/json'))return json({error:'Formato inválido.'},415);
 if(Number(req.headers.get('content-length')||0)>4000)return json({error:'Dados inválidos.'},413);
 let body:{id?:unknown;material?:unknown;kit?:unknown;removed?:unknown};
 try{body=await req.json();}catch{return json({error:'Formato inválido.'},400);}
 if(body?.id!==dataset||!validMaterial(body.material))return json({error:'Informe a BOM e o material.'},400);
 if((body.kit!==undefined&&typeof body.kit!=='boolean')||(body.removed!==undefined&&typeof body.removed!=='boolean')||(body.kit===undefined&&body.removed===undefined))return json({error:'Dados inválidos.'},400);
 const material=String(body.material).trim();
 await schema.write(db);
 const current=await db.prepare('SELECT kit,removed FROM part_flags WHERE dataset=? AND material=?').bind(dataset,material).first<{kit:number;removed:number}>();
 const kit=body.kit===undefined?!!current?.kit:body.kit,removed=body.removed===undefined?!!current?.removed:body.removed;
 if(!kit&&!removed)await db.prepare('DELETE FROM part_flags WHERE dataset=? AND material=?').bind(dataset,material).run();
 else await db.prepare('INSERT INTO part_flags(dataset,material,kit,removed,updated_at) VALUES(?,?,?,?,?) ON CONFLICT(dataset,material) DO UPDATE SET kit=excluded.kit,removed=excluded.removed,updated_at=excluded.updated_at')
  .bind(dataset,material,kit?1:0,removed?1:0,new Date().toISOString()).run();
 return json({flags:await list(db,dataset),canEdit});
}
