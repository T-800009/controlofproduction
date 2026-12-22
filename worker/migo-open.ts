// O que a MIGO deixou em falta em cada OP. Gravado no fim da MIGO, ANTES da MB51 e dos
// depósitos, para o BOM × OP mostrar a falta na hora. Uma linha por BOM + OP.
import type {PortalDatabase} from './database';
import type {MigoOpenOrder} from '../lib/stock-updater';
import {missingTable,schemaGate} from './schema-gate';

const schema=schemaGate(db=>db.prepare('CREATE TABLE IF NOT EXISTS migo_open(dataset TEXT NOT NULL,op TEXT NOT NULL,payload TEXT NOT NULL,updated_at TEXT NOT NULL,PRIMARY KEY(dataset,op))').run());
type Stored={op:string;payload:string;updated_at:string};

export async function listMigoOpen(db:PortalDatabase,dataset:string):Promise<Record<string,MigoOpenOrder>>{
 await schema.read(db);
 const result=await db.prepare('SELECT op,payload,updated_at FROM migo_open WHERE dataset=?').bind(dataset).all<Stored>()
  .catch(error=>{if(missingTable(error,'migo_open'))return {results:[] as Stored[]};throw error;});
 return Object.fromEntries(result.results.map(row=>[row.op,{at:row.updated_at,...JSON.parse(row.payload)} as MigoOpenOrder]));
}
/** Várias OPs por comando: o D1 limita a quantidade de consultas por pedido. */
export async function saveMigoOpen(db:PortalDatabase,dataset:string,orders:Record<string,Omit<MigoOpenOrder,'at'>>,at:string){
 const entries=Object.entries(orders);if(!entries.length)return;
 await schema.write(db);
 const statements=[];
 for(let i=0;i<entries.length;i+=20){
  const chunk=entries.slice(i,i+20);
  statements.push(db.prepare(`INSERT INTO migo_open(dataset,op,payload,updated_at) VALUES ${chunk.map(()=>'(?,?,?,?)').join(',')} ON CONFLICT(dataset,op) DO UPDATE SET payload=excluded.payload,updated_at=excluded.updated_at`)
   .bind(...chunk.flatMap(([op,order])=>[dataset,op,JSON.stringify(order),at])));
 }
 await db.batch(statements);
}
/** GET /api/migo-open?id=<BOM>: todos que abrem a BOM veem. */
export async function migoOpenRoute(req:Request,db:PortalDatabase){
 const json=(value:unknown,status=200)=>Response.json(value,{status,headers:{'Cache-Control':'no-store','X-Content-Type-Options':'nosniff'}});
 if(req.method!=='GET')return json({error:'Método não permitido.'},405);
 if(!db)return json({error:'Banco de dados não configurado.'},503);
 const dataset=new URL(req.url).searchParams.get('id')||'';
 if(!/^consumo:.{1,190}$/.test(dataset))return json({error:'BOM inválida.'},400);
 return json({orders:await listMigoOpen(db,dataset)});
}
