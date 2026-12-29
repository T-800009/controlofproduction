/**
 * MB51 que o ADM envia pela tela Situação das OPs. Fica guardada no site, separada da MB51 do
 * robô, e entra na mesma união de leituras do BOM × OP. O estorno de consumo extra não a usa:
 * ele só confia no que o robô leu no SAP.
 */
import {base64ToBytes,bytesToBase64} from './base64.ts';
import type {Row} from './materials.ts';
import {canonicalMb51,documentKey,mergeMb51} from './mb51-merge.ts';
import {orderKey,sapKey} from './mb51-evidence.ts';
import {START_MATERIALS} from './op-auto-status.ts';

export const FILE_LABEL='Arquivo enviado';
export const FILE_FORMAT='portal-mb51-gz';
export const FILE_MAX_ROWS=120_000,FILE_PART=80_000,FILE_MAX_PARTS=100;
const COLUMNS=['Ordem','Material','Texto breve material','Quantidade','Tipo de movimento','Centro','UM básica','Depósito','Data do documento','Data de lançamento','Doc.material','Ano doc.material','Item doc.material','Nome do usuário'];
const NEEDED=['Centro','Doc.material','Item doc.material'];
const text=(value:unknown)=>String(value??'').trim();

/** Só consumo (261/262) de BR02 e com documento: sem o número do documento não dá para saber o que é repetido. */
export function fileMovements(source:Row[]):Row[]{
  const rows=canonicalMb51(source);
  if(!rows.length)throw Error('A MB51 não tem movimento de nenhuma OP cadastrada no site. Confira as ordens e o período da exportação.');
  const absent=NEEDED.filter(name=>!(name in rows[0]));
  if(absent.length)throw Error(`A MB51 precisa trazer ${absent.join(' e ')}. Inclua no layout do SAP e exporte de novo.`);
  const useful=rows.filter(row=>['261','262'].includes(text(row['Tipo de movimento']).replace(/\.0+$/,''))&&sapKey(row.Centro)==='br02'&&documentKey(row));
  if(!useful.length)throw Error('A MB51 não tem consumo (261 ou 262) de BR02 nas OPs do site.');
  return useful;
}
const byOrder=(rows:readonly Row[])=>{
  const orders=new Map<string,Row[]>();
  for(const row of rows){const op=orderKey(row.Ordem);const list=orders.get(op);if(list)list.push(row);else orders.set(op,[row]);}
  return orders;
};
/**
 * OPs que o arquivo trouxe inteiras: tudo o que o site já sabia delas está nele. Uma exportação filtrada por
 * material ou período só soma; ela não prova que falta peça, então não tira o verde de ninguém.
 */
export function wholeOrders(file:readonly Row[],known:readonly Row[]):string[]{
  const before=byOrder(known),whole:string[]=[];
  for(const [op,rows] of byOrder(file)){
    const keys=new Set(rows.map(documentKey)),old=before.get(op);
    if(old?old.every(row=>{const key=documentKey(row);return !key||keys.has(key);}):new Set(rows.map(row=>sapKey(row.Material))).size>=START_MATERIALS)whole.push(op);
  }
  return whole.sort();
}
/** Junta com o que já tinha sido enviado, sem repetir documento. Passou do limite, saem as OPs mais antigas de fora do arquivo novo. */
export function joinUploads(file:Row[],previous:Row[],known:ReadonlySet<string>):Row[]{
  const {rows}=mergeMb51([{rows:file,label:'novo'},{rows:previous.filter(row=>known.has(orderKey(row.Ordem))),label:'anterior'}]);
  if(rows.length<=FILE_MAX_ROWS)return rows;
  const orders=byOrder(rows),kept:Row[]=[],fresh=new Set(file.map(row=>orderKey(row.Ordem)));
  for(const op of [...orders.keys()].sort((a,b)=>Number(fresh.has(b))-Number(fresh.has(a))||b.localeCompare(a))){
    const list=orders.get(op)!;
    if(kept.length+list.length>FILE_MAX_ROWS){if(fresh.has(op))throw Error('A MB51 tem lançamentos demais para um envio. Exporte só as OPs em aberto.');break;}
    for(const row of list)kept.push(row);
  }
  return kept;
}

/** Compactada no navegador: dezenas de milhares de linhas viram um envio pequeno, e o servidor não precisa abrir. */
export async function packMovements(rows:readonly Row[]):Promise<string[]>{
  const columns=COLUMNS.filter(name=>rows.some(row=>row[name]!=null&&row[name]!==''));
  const body=JSON.stringify({columns,rows:rows.map(row=>columns.map(name=>row[name]??null))});
  const bytes=new Uint8Array(await new Response(new Blob([body]).stream().pipeThrough(new CompressionStream('gzip'))).arrayBuffer());
  const base64=bytesToBase64(bytes),parts:string[]=[];
  for(let i=0;i<base64.length;i+=FILE_PART)parts.push(base64.slice(i,i+FILE_PART));
  if(parts.length>FILE_MAX_PARTS)throw Error('A MB51 tem lançamentos demais para um envio. Exporte só as OPs em aberto.');
  return parts;
}
export async function unpackMovements(parts:readonly string[],ops?:readonly string[]):Promise<Row[]>{
  const bytes=base64ToBytes(parts.join(''));
  const {columns,rows}=JSON.parse(await new Response(new Blob([bytes]).stream().pipeThrough(new DecompressionStream('gzip'))).text()) as {columns:string[];rows:unknown[][]};
  if(!Array.isArray(columns)||!Array.isArray(rows))throw Error('A MB51 enviada está incompleta. Envie o arquivo de novo.');
  const allowed=ops&&new Set(ops.map(orderKey)),at=columns.indexOf('Ordem');
  return (allowed?rows.filter(row=>allowed.has(orderKey(row[at]))):rows).map(row=>Object.fromEntries(columns.map((name,index)=>[name,row[index]])));
}
