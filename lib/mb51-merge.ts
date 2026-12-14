/**
 * Junta várias leituras da MB51 (arquivo importado, retrato do conector SAP,
 * aba MB51 do Google Sheets) numa só lista, sem contar o mesmo lançamento
 * duas vezes.
 *
 * Um lançamento do SAP nunca muda depois de gravado (o estorno é outro
 * documento, 262), então a união de todas as leituras é sempre a visão mais
 * completa: o que está só no arquivo novo entra, o que está só na planilha
 * antiga também, e o que está nas duas conta uma vez pelo Doc.material +
 * Item + ano.
 */
import type {Row} from './materials.ts';
import {mb51Columns} from './mb51-columns.ts';

export type Mb51Part={rows:Row[];label:string};
export type Mb51Merge={rows:Row[];perSource:{label:string;rows:number;added:number;error?:string}[];withoutDocument:number};

const text=(value:unknown)=>value===null||value===undefined?'':String(value).trim();
const clean=(value:unknown)=>text(value).replace(/\.0+$/,'');

/** Linhas de qualquer leitura com os nomes de coluna únicos da MB51. */
export function canonicalMb51(rows:Row[]):Row[]{
 if(!rows.length)return [];
 const headers=[...new Set(rows.slice(0,50).flatMap(row=>Object.keys(row)))];
 const columns=mb51Columns(headers);
 const out:Row[]=[];
 for(const row of rows){
  const next:Row={};
  for(const column of columns)next[column.name]=row[headers[column.index]]??null;
  if(!text(next.Ordem)||!text(next.Material))continue;
  out.push(next);
 }
 return out;
}

function yearOf(row:Row){
 const explicit=clean(row['Ano doc.material']);
 if(/^\d{4}$/.test(explicit))return explicit;
 for(const field of ['Data de lançamento','Data do documento']){
  const value=row[field];
  if(value instanceof Date&&!Number.isNaN(value.getTime()))return String(value.getFullYear());
  if(typeof value==='number'&&value>20000&&value<80000)return new Date((Math.floor(value)-25569)*86400000).toISOString().slice(0,4);
  const match=text(value).match(/(?:^|\D)(20\d{2})(?:\D|$)/);
  if(match)return match[1];
 }
 return '';
}

/** Documento SAP de uma linha (vazio quando a exportação não traz Doc.material/Item). */
export function documentKey(row:Row){
 const document=clean(row['Doc.material']),item=clean(row['Item doc.material']).replace(/^0+(?=\d)/,'');
 return document&&item?`${document}|${item}|${yearOf(row)}`:'';
}

/**
 * A primeira leitura da lista tem prioridade para linhas sem nº de documento
 * (não há como reconhecer repetição nelas); as demais só somam documentos que
 * ainda não apareceram.
 */
export function mergeMb51(parts:Mb51Part[]):Mb51Merge{
 const seen=new Set<string>(),rows:Row[]=[],perSource:Mb51Merge['perSource']=[];
 let withoutDocument=0,docless=false;
 for(const part of parts){
  let canonical:Row[];
  try{canonical=canonicalMb51(part.rows);}
  catch(error){perSource.push({label:part.label,rows:0,added:0,error:(error as Error).message});continue;}
  let added=0;
  const partHasDocless=canonical.some(row=>!documentKey(row));
  const keys=new Set<string>();
  for(const row of canonical){
   const key=documentKey(row);
   if(!key){
    // Sem documento: só da primeira leitura que tiver linhas assim.
    if(docless)continue;
    rows.push(row);added++;withoutDocument++;continue;
   }
   // Only documents already brought by an EARLIER reading are skipped here;
   // repeats inside one reading go on to the join, which counts identical
   // copies and flags a document repeated with different values.
   if(seen.has(key))continue;
   keys.add(key);rows.push(row);added++;
  }
  for(const key of keys)seen.add(key);
  if(partHasDocless)docless=true;
  perSource.push({label:part.label,rows:canonical.length,added});
 }
 return {rows,perSource,withoutDocument};
}
