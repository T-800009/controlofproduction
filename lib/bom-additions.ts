import {normalize,type Row} from './materials.ts';

/**
 * Componentes pertencem à previsão da própria OP. Não há inclusão universal:
 * um valor fixo não pode substituir a ZPP009 nem criar demanda em outra revisão.
 */
export const FIXED_BOM_ITEMS:readonly {material:string;description:string;unit:string;classification:string;required:number;item:string}[]=[];

const code=(value:unknown)=>normalize(String(value??'').trim().replace(/\.0+$/,''));

/** Adds configured per-OP components without duplicating a line already in the BOM. */
export function addFixedBomItems(rows:Row[],ops:string[]):Row[]{
 const known=new Set(rows.map(row=>code(row.material)).filter(Boolean));
 const result=[...rows];
 for(const item of FIXED_BOM_ITEMS){
  if(known.has(code(item.material)))continue;
  result.push({id:`fixed:${item.material}`,...item,consumption:Object.fromEntries(ops.map(op=>[String(op),null]))});
  known.add(code(item.material));
 }
 return result;
}

