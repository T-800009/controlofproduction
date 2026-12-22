// BOM × VIN no servidor: o robô precisa saber a última OP da linha sem ninguém com o site aberto.
import type {PortalDatabase} from './database';
import {missingTable,schemaGate} from './schema-gate';
import {list} from './storage';
import {readChassisControl} from './chassis';
import {lineBoms,type LineSnapshot} from '../lib/line-orders.ts';
import {migoDepot} from '../lib/stock-updater.ts';
import type {Row} from '../lib/materials.ts';

/** Resposta de /api/coois (automaticCoois), pronta para ler. */
export type CooisReader=()=>Promise<Response>;
const schema=schemaGate(db=>db.batch([db.prepare('CREATE TABLE IF NOT EXISTS line_orders(id INTEGER PRIMARY KEY NOT NULL,payload TEXT NOT NULL)')]));

export async function cooisRows(response:Response):Promise<Row[]>{
  const text=await response.text();
  if(!response.ok){let message='Não foi possível ler a COOIS.';try{message=JSON.parse(text).error||message;}catch{}throw Error(message);}
  let matrix:unknown[][];
  if(response.headers.get('X-Source-Format')==='sheets-api')matrix=JSON.parse(text).valueRanges?.[0]?.values||[];
  else{
    const match=text.match(/setResponse\(([\s\S]*)\);?\s*$/),table=match?JSON.parse(match[1]).table:null;
    if(!table)throw Error('O Google não devolveu a COOIS.');
    matrix=[table.cols.map((c:any)=>c.label||c.id),...table.rows.map((r:any)=>table.cols.map((_:unknown,i:number)=>r.c[i]?.v??null))];
  }
  const [headers,...values]=matrix;
  if(!headers)throw Error('A COOIS está sem cabeçalho.');
  return values.filter(row=>row.some(value=>value!==null&&value!=='')).map(row=>Object.fromEntries(headers.map((header,i)=>[String(header),row[i]??null])) as Row);
}
export async function refreshLineOrders(db:PortalDatabase,coois:CooisReader):Promise<LineSnapshot>{
  const control=await readChassisControl(db);
  if(!control)throw Error('Importe o controle de produção na aba BOM × VIN.');
  const boms=(await list(db)).filter((bom:any)=>bom.version!=='seed'&&Array.isArray(bom.ops)&&bom.ops.length&&migoDepot(`${bom.name} ${bom.revision}`));
  const rows=await cooisRows(await coois());
  const snapshot:LineSnapshot={at:new Date().toISOString(),controlAt:control.importedAt,controlFile:control.fileName,boms:lineBoms(boms,control.rows,rows)};
  await schema.write(db);
  await db.prepare('INSERT INTO line_orders(id,payload) VALUES(1,?) ON CONFLICT(id) DO UPDATE SET payload=excluded.payload').bind(JSON.stringify(snapshot)).run();
  return snapshot;
}
export async function readLineOrders(db:PortalDatabase):Promise<LineSnapshot|null>{
  await schema.read(db);
  const row=await db.prepare('SELECT payload FROM line_orders WHERE id=1').first<{payload:string}>().catch(error=>{if(missingTable(error,'line_orders'))return null;throw error;});
  return row?JSON.parse(row.payload):null;
}
