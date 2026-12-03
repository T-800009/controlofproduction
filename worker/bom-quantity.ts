import type {PortalDatabase} from './database';
import {sameOrigin,type PortalRole} from './auth';
import {ensureReadSchema,ensureSchema,read,save} from './storage';
import {addFixedBomItems} from '../lib/bom-additions';
import {consolidateBomRows} from '../lib/report';
import {rowAppliesToOp,validOpItemMaterial} from '../lib/op-items';
import {applyBomQuantity,bomQuantityForOp,bomQuantityKey,validBomQuantity,validBomDescription,type BomQuantityChange,type BomQuantityPreview} from '../lib/bom-quantity';
import type {Dataset,Row} from '../lib/materials';

const json=(value:unknown,status=200)=>Response.json(value,{status,headers:{'Cache-Control':'no-store','X-Content-Type-Options':'nosniff'}});
const stale='A BOM foi alterada. Confira os valores atualizados antes de salvar a correção.';
async function bodyLimited(req:Request){
 const limit=8192;
 if(Number(req.headers.get('content-length')||0)>limit)throw Error('SIZE');
 const reader=req.body?.getReader();if(!reader)throw Error('JSON');
 const decoder=new TextDecoder();let text='',size=0;
 while(true){const {value,done}=await reader.read();if(done)break;size+=value.length;if(size>limit){await reader.cancel();throw Error('SIZE');}text+=decoder.decode(value,{stream:true});}
 return JSON.parse(text+decoder.decode());
}
function inspect(data:Dataset,material:string,unit:string,op:string){
 const key=bomQuantityKey({material,unit}),rows=addFixedBomItems(data.rows,data.ops||[]).filter(row=>bomQuantityKey(row)===key);
 const ops=[...new Set((data.ops||[]).map(String))].filter(value=>rows.some(row=>rowAppliesToOp(row,value)));
 if(!ops.includes(op))return null;
 const consolidated=consolidateBomRows(rows.filter(row=>rowAppliesToOp(row,op)),[op]);
 if(consolidated.length!==1)return null;
 const row=consolidated[0];
 const history=[...new Map(rows.flatMap(row=>(row.bomQuantityHistory||[]) as BomQuantityChange[]).map(change=>[change.id,change])).values()];
 const preview:BomQuantityPreview={id:data.id,name:data.name,revision:data.revision,version:data.version||'new',updatedAt:data.updatedAt||'',material:String(row.material),description:String(applyBomQuantity(row,op).description||''),originalDescription:String(row.description||''),unit:String(row.unit||''),op,original:row.required,quantity:bomQuantityForOp(row,op),ops,history:history.slice(-20).reverse()};
 return {preview,rows};
}

/** Changes only the BOM reference. No SAP movement or shared OK mark is written. */
export async function bomQuantityRoute(req:Request,db:PortalDatabase,role:PortalRole){
 if(!db)return json({error:'Banco de dados não configurado.'},503);
 if(req.method!=='GET'&&req.method!=='POST')return json({error:'Método não permitido.'},405);
 const url=new URL(req.url),id=url.searchParams.get('id')||'';
 if(!/^consumo:.{1,190}$/.test(id))return json({error:'BOM inválida.'},400);
 let body:any;
 if(req.method==='POST'){
  if(role!=='admin')return json({error:'Somente o administrador pode editar os materiais da BOM.'},403);
  if(!sameOrigin(req))return json({error:'Origem inválida.'},403);
  if(!req.headers.get('content-type')?.startsWith('application/json'))return json({error:'Formato inválido.'},415);
  try{body=await bodyLimited(req);}catch(error){return json({error:(error as Error).message==='SIZE'?'Use até 8 KB por correção.':'Formato inválido.'},(error as Error).message==='SIZE'?413:400);}
  if(!body||typeof body!=='object'||Array.isArray(body)||body.id!==id)return json({error:'BOM inválida.'},400);
 }
 const material=req.method==='GET'?url.searchParams.get('material'):body.material;
 const unit=req.method==='GET'?url.searchParams.get('unit'):body.unit;
 const op=req.method==='GET'?url.searchParams.get('op'):body.op;
 if(!validOpItemMaterial(material)||typeof unit!=='string'||!unit.trim()||unit.length>24||typeof op!=='string'||!/^\d{8,18}$/.test(op))return json({error:'Informe o material, a unidade e a OP da quantidade.'},400);
 await ensureReadSchema(db);
 const data=await read(db,id);if(!data)return json({error:'BOM não encontrada. Atualize a lista.'},404);
 const found=inspect(data,material.trim(),unit.trim(),op);
 if(!found)return json({error:'O material e a unidade não pertencem a esta OP da BOM.'},400);
 const {preview}=found;
 if(req.method==='GET')return json({preview,canEdit:role==='admin'});
 if(body.version!==preview.version||body.updatedAt!==preview.updatedAt)return json({error:stale,code:'BOM_QUANTITY_STALE',preview},409);
 const hasQuantity=Object.hasOwn(body,'quantity'),hasDescription=Object.hasOwn(body,'description');
 if(!hasQuantity&&!hasDescription)return json({error:'Informe a quantidade ou a descrição para corrigir.'},400);
 if(hasQuantity&&!validBomQuantity(body.quantity))return json({error:'Informe uma quantidade válida, igual ou maior que zero.'},400);
 if(hasDescription&&!validBomDescription(body.description))return json({error:'Informe uma descrição com até 240 caracteres.'},400);
 const description=hasDescription?body.description.trim():undefined;
 if(body.scope!=='op'&&body.scope!=='bom')return json({error:'Escolha se a correção vale para esta OP ou para todas as OPs da BOM.'},400);
 if(body.reason!==undefined&&(typeof body.reason!=='string'||body.reason.length>500))return json({error:'Use até 500 caracteres no motivo da correção.'},400);
 const ops:string[]=body.scope==='op'?[op]:preview.ops;
 const previous=ops.map(value=>{
  const row=consolidateBomRows(found.rows.filter(row=>rowAppliesToOp(row,value)),[value])[0];
  return {op:value,quantity:bomQuantityForOp(row,value),...(hasDescription?{description:String(applyBomQuantity(row,value).description||'')}:{})};
 });
 const changed=previous.filter(item=>(hasQuantity&&item.quantity!==body.quantity)||(hasDescription&&item.description!==description));
 if(!changed.length)return json({data,preview,changedOps:[]});
 const change:BomQuantityChange={id:crypto.randomUUID(),material:preview.material,unit:preview.unit,
  ...(hasQuantity&&changed.some(item=>item.quantity!==body.quantity)?{quantity:body.quantity}:{}),
  ...(hasDescription&&changed.some(item=>item.description!==description)?{description}:{}),
  reason:body.reason?.trim()||'',scope:body.scope,ops:changed.map(item=>item.op),previous:changed,at:new Date().toISOString(),by:role};
 const key=bomQuantityKey(preview);let historyAdded=false;
 const sourceRows=[...data.rows];
 if(!sourceRows.some(row=>bomQuantityKey(row)===key))sourceRows.push(...found.rows);
 const rows:Row[]=sourceRows.map(row=>{
  if(bomQuantityKey(row)!==key)return row;
  const selected=change.ops.filter(value=>rowAppliesToOp(row,value));if(!selected.length)return row;
  const overrides={...row.bomQuantityOverrides};
  for(const value of selected)overrides[value]={...overrides[value],...(hasQuantity?{quantity:body.quantity}:{}),...(hasDescription?{description}:{}),changeId:change.id};
  const next:Row={...row,bomQuantityOverrides:overrides};
  if(!historyAdded){next.bomQuantityHistory=[...(row.bomQuantityHistory||[]),change];historyAdded=true;}
  return next;
 });
 let saved:Dataset;
 try{await ensureSchema(db);saved=await save(db,{...data,rows},preview.updatedAt);}
 catch(error){if(/Outra atualização|Recarregue/.test((error as Error).message))return json({error:stale,code:'BOM_QUANTITY_STALE'},409);throw error;}
 return json({data:saved,preview:inspect(saved,preview.material,preview.unit,op)!.preview,changedOps:change.ops});
}
