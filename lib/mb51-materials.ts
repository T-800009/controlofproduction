import type {Dataset,Row} from './materials.ts';
import {movementKey,orderKey,sapKey} from './mb51-evidence.ts';

/** All BOM pairs, plus materials posted to these orders that are outside their BOM.
 * Extra SAP postings are read-only: they never become Warehouse demand. */
export function mb51MaterialRows(data:Dataset,bomRows:Row[],removedMaterials:string[]=[]):Row[]{
 const present=new Set(bomRows.map(row=>movementKey(row.material,row.op)));
 const removed=new Set(removedMaterials.map(sapKey));
 const orders=new Map((data.ops||[]).map(op=>[orderKey(op),op]));
 const searchText=new Map(Object.entries(data.mb51Evidence||{}).map(([key,evidence])=>[key,evidence.documents.map(doc=>[doc.document,doc.year,doc.item,doc.type,doc.depot,doc.date,doc.user].join(' ')).join(' ')]));
 const searchable=(row:Row)=>({...row,mb51Search:[row.material,row.description,row.op,searchText.get(movementKey(row.material,row.op))].join(' ').toLowerCase()});
 const rows=bomRows.map(row=>searchable({...row,mb51Only:false}));
 for(const [key,evidence] of Object.entries(data.mb51Evidence||{})){
  if(present.has(key))continue;
  const [materialKey,opKey]=JSON.parse(key) as [string,string];
  const op=orders.get(orderKey(evidence.op||opKey)),material=evidence.material||materialKey;
  if(!op||removed.has(sapKey(material)))continue;
  rows.push(searchable({id:'mb51:'+key,material,op,description:evidence.description||'',unit:evidence.units.length===1?evidence.units[0]:'',classification:'',required:null,pending:null,consumed:evidence.issue?null:evidence.net,consumedWithScrap:evidence.issue?null:evidence.net,completion:'review',mb51Only:true}));
 }
 return rows;
}
