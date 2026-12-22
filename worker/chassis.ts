// Controle de produção do Rogério (chassi, lote e datas da linha), importado pelo ADM.
// A importação nova substitui a anterior. Os chassis ficam em blocos de até ~90 KB
// (chassis_parts) e chassis_control guarda o resumo; controles importados antes desta
// versão têm a lista inteira em chassis_control.payload e continuam legíveis.
import type {PortalDatabase} from './database';
import type {PortalRole} from './auth';
import {sameOrigin} from './auth';
import {CHASSIS_LIMITS,DATE,DATE_TIME,SAP_OP,unpack,withManualLinks,type ManualLink,type PackedChassis} from '../lib/chassis';
import {missingTable,schemaGate} from './schema-gate';
import {chunkItems,packChunks} from './chunks';

const schema=schemaGate(db=>db.batch([
 db.prepare("CREATE TABLE IF NOT EXISTS chassis_control(id TEXT PRIMARY KEY NOT NULL CHECK(id='controle'),file_name TEXT NOT NULL,total INTEGER NOT NULL,payload TEXT NOT NULL,imported_at TEXT NOT NULL)"),
 db.prepare('CREATE TABLE IF NOT EXISTS chassis_parts(part INTEGER PRIMARY KEY NOT NULL,payload TEXT NOT NULL)')
]));
const manualSchema=schemaGate(db=>db.batch([db.prepare('CREATE TABLE IF NOT EXISTS chassis_manual_links(vin TEXT PRIMARY KEY NOT NULL,op TEXT UNIQUE NOT NULL,lot TEXT NOT NULL,model TEXT NOT NULL,line TEXT NOT NULL,reason TEXT NOT NULL,confirmed_at TEXT NOT NULL)')]));
const PARTS='parts:';
const json=(value:unknown,status=200)=>Response.json(value,{status,headers:{'Cache-Control':'no-store','X-Content-Type-Options':'nosniff'}});
/** 20 mil chassis cabem com folga; acima disso a planilha não é o controle. */
const MAX_BYTES=2_500_000;
const TEXT=new RegExp(`^[\\p{L}\\p{N} ._/()&+#-]{0,${CHASSIS_LIMITS.text}}$`,'u');
function validRow(row:unknown):row is PackedChassis{
 if(!Array.isArray(row)||row.length<7||row.length>9)return false;
 const [seq,vin,model,lot,line,entry,exit,sapOp,exitAt]=row;
 return Number.isSafeInteger(seq)&&seq>=0&&seq<10_000_000&&typeof vin==='string'&&vin.length>=4&&TEXT.test(vin)&&[model,lot,line].every(value=>typeof value==='string'&&TEXT.test(value))
  &&typeof entry==='string'&&(entry===''||DATE_TIME.test(entry))&&typeof exit==='string'&&(exit===''||DATE.test(exit))
  &&(row.length===7||(typeof sapOp==='string'&&(SAP_OP.test(sapOp)||(row.length===9&&sapOp===''))))
  &&(row.length<9||(typeof exitAt==='string'&&DATE_TIME.test(exitAt)));
}
async function readBody(req:Request){
 if(Number(req.headers.get('content-length')||0)>MAX_BYTES)return null;
 const reader=req.body?.getReader();if(!reader)return undefined;
 const chunks:string[]=[],decoder=new TextDecoder();let size=0;
 while(true){const {value,done}=await reader.read();if(done)break;size+=value.length;if(size>MAX_BYTES){await reader.cancel();return null;}chunks.push(decoder.decode(value,{stream:true}));}
 chunks.push(decoder.decode());
 return JSON.parse(chunks.join('')) as unknown;
}
type Stored={file_name:string;total:number;payload:string;imported_at:string};
async function readManualLinks(db:PortalDatabase){
 await manualSchema.read(db);
 return (await db.prepare('SELECT vin,op,lot,model,line,reason,confirmed_at FROM chassis_manual_links').all<ManualLink>().catch(error=>{if(missingTable(error,'chassis_manual_links'))return {results:[] as ManualLink[]};throw error;})).results;
}
async function readStoredRows(db:PortalDatabase){
 const row=await db.prepare('SELECT file_name,total,payload,imported_at FROM chassis_control WHERE id=?').bind('controle').first<Stored>().catch(error=>{if(missingTable(error,'chassis_control'))return null;throw error;});
 if(!row)return null;
 const rows:PackedChassis[]=row.payload.startsWith(PARTS)?(await db.prepare('SELECT payload FROM chassis_parts ORDER BY part').all<{payload:string}>()).results.flatMap(part=>chunkItems(part.payload)) as PackedChassis[]:JSON.parse(row.payload);
 if(rows.length!==Number(row.total))throw Error('Controle em atualização. Recarregue e tente novamente.');
 return {row,rows};
}

/** Controle com os vínculos manuais, para as contas feitas no servidor. */
export async function readChassisControl(db:PortalDatabase){
 await schema.read(db);
 const stored=await readStoredRows(db);
 return stored?{importedAt:stored.row.imported_at,fileName:stored.row.file_name,rows:withManualLinks(stored.rows.map(unpack),await readManualLinks(db))}:null;
}

/** GET: qualquer perfil lê (o e-mail do GRÁFICO usa). POST: só o ADM substitui o controle. */
export async function chassisRoute(req:Request,db:PortalDatabase,role:PortalRole){
 if(!db)return json({error:'Banco de dados não configurado.'},503);
 const canImport=role==='admin';
 if(req.method==='GET'){
  await schema.read(db);
  // Sem a tabela (nunca importado e o banco sem cota para criá-la): ainda não há controle.
  const row=await db.prepare('SELECT file_name,total,payload,imported_at FROM chassis_control WHERE id=?').bind('controle').first<Stored>().catch(error=>{if(missingTable(error,'chassis_control'))return null;throw error;});
  if(!row)return json({canImport,control:null});
  let rows:unknown[]=row.payload.startsWith(PARTS)?[]:JSON.parse(row.payload);
  if(row.payload.startsWith(PARTS)){
   const parts=await db.prepare('SELECT payload FROM chassis_parts ORDER BY part').all<{payload:string}>();
   rows=parts.results.flatMap(part=>chunkItems(part.payload));
   if(rows.length!==Number(row.total))return json({error:'O controle de produção está sendo substituído agora. Tente de novo em alguns segundos.'},409);
  }
  const manualLinks=await readManualLinks(db);
  return json({canImport,control:{fileName:row.file_name,total:Number(row.total)||0,importedAt:row.imported_at,rows,...(manualLinks.length?{manualLinks}: {})}});
 }
 if(req.method!=='POST')return json({error:'Método não permitido.'},405);
 if(!canImport)return json({error:'Somente o administrador importa o controle de produção.'},403);
 if(!sameOrigin(req))return json({error:'Origem inválida.'},403);
 if(!req.headers.get('content-type')?.startsWith('application/json'))return json({error:'Formato inválido.'},415);
 let body:unknown;
 try{body=await readBody(req);}catch{return json({error:'Formato inválido.'},400);}
 if(body===null)return json({error:'O controle passa de 2,5 MB. Envie só a aba Controle de Chassi.'},413);
 const input=body as {fileName?:unknown;rows?:unknown;action?:unknown;vin?:unknown;op?:unknown;reason?:unknown;importedAt?:unknown};
 if(input?.action==='link'||input?.action==='unlink'){
  await schema.read(db);const stored=await readStoredRows(db);
  if(!stored||input.importedAt!==stored.row.imported_at)return json({error:'O controle foi atualizado. Recarregue antes de confirmar o vínculo.'},409);
  if(typeof input.vin!=='string'||!stored.rows.some(row=>row[1]===input.vin))return json({error:'VIN não localizado no controle atual.'},400);
  await manualSchema.write(db);
  if(input.action==='unlink'){
   await db.prepare('DELETE FROM chassis_manual_links WHERE vin=?').bind(input.vin).run();return json({ok:true});
  }
  const vin=stored.rows.find(row=>row[1]===input.vin)!;
  const op=String(input.op??'').trim(),reason=String(input.reason??'').trim();
  if(!SAP_OP.test(op)||reason.length<5||reason.length>300)return json({error:'Informe OP SAP completa e motivo da confirmação (5 a 300 caracteres).'},400);
  if(vin[7]&&vin[7]!==op||stored.rows.some(row=>row[1]!==vin[1]&&row[7]===op))return json({error:'Existe vínculo explícito diferente no controle original. Corrija a fonte antes de continuar.'},409);
  const previous=await readManualLinks(db);
  if(previous.some(link=>link.op===op&&link.vin!==vin[1]||link.vin===vin[1]&&link.op!==op))return json({error:'OP ou VIN já confirmado manualmente. Remova o vínculo anterior primeiro.'},409);
  await db.prepare('INSERT INTO chassis_manual_links(vin,op,lot,model,line,reason,confirmed_at) VALUES(?,?,?,?,?,?,?) ON CONFLICT(vin) DO UPDATE SET reason=excluded.reason,confirmed_at=excluded.confirmed_at WHERE chassis_manual_links.op=excluded.op').bind(vin[1],op,vin[3],vin[2],vin[4],reason,new Date().toISOString()).run();
  return json({ok:true});
 }
 if(!input||!Array.isArray(input.rows))return json({error:'Dados inválidos.'},400);
 if(!input.rows.length)return json({error:'O arquivo não tem chassis. Confira a aba Controle de Chassi.'},400);
 if(input.rows.length>CHASSIS_LIMITS.rows)return json({error:`Use até ${CHASSIS_LIMITS.rows.toLocaleString('pt-BR')} chassis por controle.`},400);
 const bad=input.rows.findIndex(row=>!validRow(row));
 if(bad>=0)return json({error:`Linha ${bad+1} do controle inválida. Confira chassi, lote, datas e OP SAP.`},400);
 const vins=new Set((input.rows as PackedChassis[]).map(row=>row[1]));
 if(vins.size!==input.rows.length)return json({error:'O mesmo chassi aparece duas vezes no controle.'},400);
 const fileName=String(input.fileName??'').split(/[\\/]/).pop()!.replace(/[\u0000-\u001f\u007f]/g,'').slice(0,160)||'controle.xlsx';
 const importedAt=new Date().toISOString();
 await schema.write(db);
 // Uma transação: os blocos novos substituem os antigos junto com o resumo.
 const parts=packChunks(input.rows);
 await db.batch([
  db.prepare('DELETE FROM chassis_parts'),
  ...parts.map((payload,part)=>db.prepare('INSERT INTO chassis_parts(part,payload) VALUES(?,?)').bind(part,payload)),
  db.prepare('INSERT INTO chassis_control(id,file_name,total,payload,imported_at) VALUES(?,?,?,?,?) ON CONFLICT(id) DO UPDATE SET file_name=excluded.file_name,total=excluded.total,payload=excluded.payload,imported_at=excluded.imported_at')
   .bind('controle',fileName,input.rows.length,PARTS+parts.length,importedAt)
 ]);
 return json({canImport,control:{fileName,total:input.rows.length,importedAt}});
}
