import {buildAnaCheck,type AnaRecord} from './ana-check.ts';
import type {Row} from './materials.ts';

export function anaIndependentLabel(row:AnaRecord){
 if(row.status==='incomplete')return 'Base incompleta';
 if(row.status==='review')return 'Conferir quantidade / unidade';
 if(row.difference===0)return 'Sem diferenças';
 if(!row.actualSeen||row.actual===0)return 'Sem consumo';
 if(!row.bomSeen||row.bom===0)return 'Consumo sem BOM';
 return row.difference!<0?'Consumo menor que BOM':'Consumo maior que BOM';
}
/** Ana's Check Final: sum each source by OP + material, then KOB1 minus BOM QTY.
 * No other portal dataset, order roster, stock, scrap or completion status participates.
 */
export function buildIndependentCheck(kob:Row[],zpp:Row[]){
 const result=buildAnaCheck(kob,zpp);
 return {...result,rows:result.rows.map(row=>({...row,statusLabel:anaIndependentLabel(row)}))};
}
