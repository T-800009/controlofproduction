import type {Row} from './materials.ts';

export type ProductionDepot='7000'|'7001';
export const PRODUCTION_DEPOTS=[
 {id:'7000',label:'Linha 1 · BC12 · Depósito 7000'},
 {id:'7001',label:'Linha 2 · BC10 / BC22 · Depósito 7001'},
] as const;

/** The selected BOM identifies its factory. Shared part descriptions never do. */
export function productionDepot(bom:{name?:string;model?:string}):ProductionDepot{
 return /(?:^|[^a-z0-9])bc[\s_-]*(?:10|22)(?=[^0-9]|$)/i.test(`${bom.model||''} ${bom.name||''}`)?'7001':'7000';
}

export function rowProductionBalance(row:Row):number|null{
 const value=Object.hasOwn(row,'sProduction')?row.sProduction:row.s7000;
 return typeof value==='number'&&Number.isFinite(value)?value:null;
}

export function rowProductionDepot(row:Row):ProductionDepot{
 return row.stockDepot==='7001'?'7001':'7000';
}
