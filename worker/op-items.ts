import type {PortalDatabase} from './database';
import type {PortalRole} from './auth';
import {sameOrigin} from './auth';
import {ensureReadSchema,ensureSchema,read,save} from './storage';
import {inspectOpItem,validOpItemMaterial} from '../lib/op-items';
import {normalize,type Dataset} from '../lib/materials';

const json=(value:unknown,status=200)=>Response.json(value,{status,headers:{'Cache-Control':'no-store','X-Content-Type-Options':'nosniff'}});
const stale='A BOM foi alterada desde a verificação. Verifique as OPs novamente antes de adicionar.';

async function readBody(req:Request){
 const limit=65_536;
 if(Number(req.headers.get('content-length')||0)>limit)throw Error('SIZE');
 const reader=req.body?.getReader();if(!reader)throw Error('JSON');
 const chunks:string[]=[];const decoder=new TextDecoder();let size=0;
 while(true){const {value,done}=await reader.read();if(done)break;size+=value.length;if(size>limit){await reader.cancel();throw Error('SIZE');}chunks.push(decoder.decode(value,{stream:true}));}
 chunks.push(decoder.decode());return JSON.parse(chunks.join(''));
}

/** Consulta a BOM persistida; adicionar exige uma verificação da mesma versão. */
export async function opItemsRoute(req:Request,db:PortalDatabase,role:PortalRole){
 if(!db)return json({error:'Banco de dados não configurado.'},503);
 const url=new URL(req.url),id=url.searchParams.get('id')||'';
 if(!/^consumo:.{1,190}$/.test(id))return json({error:'BOM inválida.'},400);
 if(req.method!=='GET'&&req.method!=='POST')return json({error:'Método não permitido.'},405);
 if(req.method==='POST'){
  if(role!=='admin')return json({error:'Somente o administrador pode adicionar itens às OPs.'},403);
  if(!sameOrigin(req))return json({error:'Origem inválida.'},403);
  if(!req.headers.get('content-type')?.startsWith('application/json'))return json({error:'Formato inválido.'},415);
 }
 let body:any;
 if(req.method==='POST'){
  try{body=await readBody(req);}catch(error){return json({error:(error as Error).message==='SIZE'?'Use até 64 KB por inclusão.':'Formato inválido.'},(error as Error).message==='SIZE'?413:400);}
  if(!body||typeof body!=='object'||Array.isArray(body)||body.id!==id)return json({error:'BOM inválida.'},400);
 }
 const material=req.method==='GET'?url.searchParams.get('material'):body.material;
 if(!validOpItemMaterial(material))return json({error:'Informe um código de material válido, com até 60 caracteres.'},400);
 await ensureReadSchema(db);
 const data=await read(db,id);
 if(!data)return json({error:'BOM não encontrada. Atualize a lista.'},404);
 const preview=inspectOpItem(data,material.trim());
 if(req.method==='GET')return json({preview,canEdit:role==='admin'});
 if(body.version!==preview.version||body.updatedAt!==preview.updatedAt)return json({error:stale,code:'OP_ITEMS_STALE',preview},409);
 if(!Array.isArray(body.ops)||!body.ops.length||body.ops.length>1000||body.ops.some((op:unknown)=>typeof op!=='string'||!/^\d{8,18}$/.test(op)||!data.ops?.includes(op)))return json({error:'Selecione OPs pertencentes à BOM atual.'},400);
 const selected=[...new Set<string>(body.ops)];
 const description=typeof body.description==='string'?body.description.trim():'';
 const unit=typeof body.unit==='string'?body.unit.trim().toUpperCase():'';
 const classification=typeof body.classification==='string'?body.classification.trim().toUpperCase():'';
 if(!description||description.length>240)return json({error:'Informe a descrição do material, com até 240 caracteres.'},400);
 if(!/^[A-Z0-9%²³._/-]{1,12}$/.test(unit))return json({error:'Informe uma unidade de medida válida, como PCS ou KG.'},400);
 if(preview.reference?.unit&&normalize(unit)!==normalize(preview.reference.unit))return json({error:'Use a mesma unidade de medida cadastrada para este material na BOM.'},400);
 if(!['A','B','C'].includes(classification))return json({error:'Informe a classe A, B ou C.'},400);
 if(typeof body.quantity!=='number'||!Number.isFinite(body.quantity)||body.quantity<=0||body.quantity>1_000_000_000)return json({error:'Informe uma quantidade por OP maior que zero.'},400);
 const missing=new Set(preview.missingOps),addedOps=selected.filter(op=>missing.has(op)),existingOps=selected.filter(op=>!missing.has(op));
 if(!addedOps.length)return json({data,preview,addedOps,existingOps});
 const row={id:'op-item:'+crypto.randomUUID(),material:preview.material,description,unit,classification,required:body.quantity,applicableOps:addedOps,consumption:Object.fromEntries((data.ops||[]).map(op=>[op,null])),item:'INCLUSÃO MANUAL POR OP',addedBy:role,addedAt:new Date().toISOString()};
 let saved:Dataset;
 try{await ensureSchema(db);saved=await save(db,{...data,rows:[...data.rows,row]},preview.updatedAt);}
 catch(error){if(/Outra atualização|Recarregue/.test((error as Error).message))return json({error:stale,code:'OP_ITEMS_STALE'},409);throw error;}
 return json({data:saved,preview:inspectOpItem(saved,preview.material),addedOps,existingOps});
}
