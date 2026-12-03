import {anaColumns,type AnaSource} from './ana-columns.ts';
import {buildIndependentCheck} from './ana-independent.ts';
import type {Row} from './materials.ts';

export function anaUploadRows(matrix:unknown[][],source:AnaSource):Row[]{
 let start=-1;
 for(let i=0;i<Math.min(matrix.length,100);i++){
  try{anaColumns(matrix[i]||[],source);start=i;break;}catch{}
 }
 if(start<0)throw Error(`${source}: cabeçalho não encontrado. Exporte com os nomes originais das colunas SAP.`);
 const headers=matrix[start].map(value=>String(value??'').trim());
 const columns=anaColumns(headers,source);
 const rows=matrix.slice(start+1).map(line=>Object.fromEntries(columns.map(column=>[column.name,line[column.index]??null])));
 if(!rows.some(row=>Object.values(row).some(value=>value!==null&&String(value).trim()!=='')))throw Error(`${source}: arquivo sem dados.`);
 return rows;
}
export function anaUploadedCheck(kob:Row[],zpp:Row[]){
 const summary=buildIndependentCheck(kob,zpp);
 if(!summary.rows.length)throw Error('Os arquivos não contêm componentes com OP. Confira as abas selecionadas.');
 const d=summary.diagnostics,warnings=['Conferência independente dos arquivos KOB1 e ZPP009 enviados nesta sessão. Nenhuma outra fonte participa do cálculo.'];
 if(d.kobWithoutOrder||d.zppWithoutOrder)warnings.push(`${d.kobWithoutOrder+d.zppWithoutOrder} linhas com material sem OP ficaram fora da conferência. Confira o início dos grupos SAP.`);
 if(d.invalidQuantities)warnings.push(`${d.invalidQuantities} quantidades inválidas estão sinalizadas para conferência.`);
 return {...summary,warnings,readAt:new Date().toISOString()};
}

