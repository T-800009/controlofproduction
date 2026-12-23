/**
 * A KOB1 traz por padrão no máximo 5.000 lançamentos. Um arquivo com exatamente esse
 * número (ou um múltiplo, quando alguém ajustou o limite) quase sempre está cortado, e
 * o que ficou de fora aparece como "Sem consumo".
 */
import type {Row} from './materials.ts';

const STEP=5000;
const filled=(value:unknown)=>value!==null&&value!==undefined&&String(value).trim()!=='';
/** Quantidade de lançamentos quando a leitura parece cortada; senão, null. A linha de total não conta. */
export function kob1Cut(rows:readonly Row[]):number|null{
 const count=rows.filter(row=>filled(row.Ordem)||filled(row.Material)).length;
 return count>0&&count%STEP===0?count:null;
}
export const KOB1_CUT_PREFIX='A KOB1 parece cortada';
export const kob1CutWarning=(count:number)=>`${KOB1_CUT_PREFIX}: tem exatamente ${count.toLocaleString('pt-BR')} lançamentos, um limite do SAP. O que ficou de fora aparece como sem consumo. Na KOB1, aumente o número máximo de ocorrências ou filtre pelas OPs e exporte de novo.`;
