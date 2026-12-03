import {normalize,type Dataset,type Row} from './materials.ts';
import {addFixedBomItems} from './bom-additions.ts';

/** A BOM normal vale para todas as OPs. Inclusões manuais têm destino explícito. */
export function rowAppliesToOp(row:Row,op:string):boolean{
 return !Array.isArray(row.applicableOps)||row.applicableOps.includes(String(op));
}

export const opItemMaterialKey=(value:unknown)=>normalize(String(value??'').trim().replace(/\.0+$/,''));
export const validOpItemMaterial=(value:unknown):value is string=>typeof value==='string'&&/^[A-Za-z0-9][A-Za-z0-9._/ -]{0,59}$/.test(value.trim());

export type OpItemReference={description:string;unit:string;classification:string;quantity:number|null};
export type OpItemPreview={id:string;name:string;revision:string;version:string;updatedAt:string;material:string;presentOps:string[];missingOps:string[];reference:OpItemReference|null};

/** Existência é vínculo com a OP; consumo zero ou desconhecido continua sendo existência. */
export function inspectOpItem(data:Dataset,material:string):OpItemPreview{
 const ops=[...new Set((data.ops||[]).map(String))];
 const matching=addFixedBomItems(data.rows,ops).filter(row=>opItemMaterialKey(row.material)===opItemMaterialKey(material));
 const presentOps=ops.filter(op=>matching.some(row=>rowAppliesToOp(row,op)));
 const present=new Set(presentOps);
 const referenceRows=matching.filter(row=>rowAppliesToOp(row,presentOps[0]||''));
 const first=referenceRows[0]||matching[0];
 const required=referenceRows.map(row=>row.required);
 const quantity=required.length&&required.every(value=>typeof value==='number'&&Number.isFinite(value)&&value>0)?required.reduce((total,value)=>total+value,0):null;
 return {id:data.id,name:data.name,revision:data.revision,version:data.version||'new',updatedAt:data.updatedAt||'',material:String(first?.material||material).trim(),presentOps,missingOps:ops.filter(op=>!present.has(op)),reference:first?{description:String(first.description||''),unit:String(first.unit||''),classification:String(first.classification||''),quantity}:null};
}
