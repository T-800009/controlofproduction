/**
 * OPs que já estão na linha: o BOM × VIN lido pelo robô. Para cada BOM, o último
 * chassi que entrou e todas as OPs até ele. Vínculo previsto fica marcado: serve
 * para o consumo na MIGO, nunca para apontar o ônibus na CO11N.
 */
import {bomVinReport} from './bom-vin.ts';
import type {ChassisRow} from './chassis.ts';
import type {Row} from './materials.ts';

export type LineOrder={op:string;vin:string;state:'line'|'out';entry:string;exit:string;forecast:boolean};
export type LineBom={dataset:string;name:string;lot:string;last:LineOrder|null;orders:LineOrder[]};
export type LineSnapshot={at:string;controlAt:string;controlFile:string;boms:LineBom[]};
type Bom={id:string;name:string;revision:string;model?:string;ops?:string[]};

export function lineBoms(boms:Bom[],control:ChassisRow[],coois:Row[]):LineBom[]{
  return boms.map(bom=>{
    const report=bomVinReport(bom,control,coois,{forecast:true});
    const rows=report.rows.filter(row=>row.op&&row.chassis&&(row.state==='line'||row.state==='out'))
      // Ordem da linha: entrada e, no empate, a sequência do controle. Sem entrada anotada, vale a saída.
      .sort((a,b)=>(a.chassis!.entry||a.chassis!.exit).localeCompare(b.chassis!.entry||b.chassis!.exit)||a.chassis!.seq-b.chassis!.seq);
    const orders=rows.map((row):LineOrder=>({op:row.op!,vin:row.chassis!.vin,state:row.state as 'line'|'out',entry:row.chassis!.entry,exit:row.chassis!.exit,forecast:!!row.forecast}));
    return {dataset:bom.id,name:`${bom.name} ${bom.revision}`.trim(),lot:report.lot,last:orders.at(-1)||null,orders};
  }).filter(bom=>bom.orders.length);
}
