import {requestJson} from './api.ts';
import {decodeAnaSource,clearAnaCache} from './ana-client.ts';
import {anaReader} from './ana-columns.ts';
import {buildAnaBomCheck} from './ana-bom.ts';
import {clearAutomaticCache,readAnaBomConsumption} from './automatic-client.ts';
import {kob1Cut,kob1CutWarning} from './kob1-limit.ts';
import type {Dataset,Row} from './materials.ts';

/** Each manual refresh reads the current registration and all three source channels. */
export async function readBomAnaCheck(id:string,files?:{kob:Row[];zpp:Row[]}){
 clearAnaCache();clearAutomaticCache();
 const base=await requestJson('/api/data?id='+encodeURIComponent(id)) as Dataset;
 if(base?.id!==id||!Array.isArray(base.rows)||!base.ops?.length)throw Error('A BOM selecionada não retornou seus materiais e OPs. Atualize o cadastro.');
 const times:Record<'KOB1'|'ZPP009',string>={KOB1:'',ZPP009:''},warnings:string[]=[];
 async function source(name:'KOB1'|'ZPP009'){
  if(files){times[name]=new Date().toISOString();return files[name==='KOB1'?'kob':'zpp'];}
  const response=await fetch('/api/ana-source?sheet='+name,{signal:AbortSignal.timeout(45_000),cache:'no-store'});
  const text=await response.text();
  if(!response.ok){let message=`Não foi possível ler ${name}.`;try{message=JSON.parse(text).error||message;}catch{}throw Error(message);}
  times[name]=response.headers.get('X-Source-Read-At')||new Date().toISOString();
  const rows=decodeAnaSource(text,response.headers.get('X-Source-Format'),name);
  anaReader(rows,name);
  if(!rows.some(row=>Object.values(row).some(value=>value!==null&&String(value).trim()!=='')))throw Error(`A aba ${name} está vazia.`);
  return rows;
 }
 const [kob,zpp,mb51]=await Promise.allSettled([source('KOB1'),source('ZPP009'),readAnaBomConsumption(base)]);
 if(kob.status==='rejected')throw kob.reason;
 if(zpp.status==='rejected')throw zpp.reason;
 if(mb51.status==='rejected')warnings.push(`MB51 não atualizada: ${mb51.reason instanceof Error?mb51.reason.message:'falha na leitura'}. As quantidades MB51 ficam em branco.`);
 const synced=mb51.status==='fulfilled'?mb51.value:null;
 const result=buildAnaBomCheck(kob.value,zpp.value,base,synced),d=result.diagnostics;
 const cut=kob1Cut(kob.value);if(cut)warnings.push(kob1CutWarning(cut));
 const duplicates=result.rows.reduce((total,row)=>total+(row.kobEvidence?.duplicates||0),0);
 if(duplicates)warnings.push(`KOB1: ${duplicates} cópias idênticas do mesmo documento foram ignoradas na soma. Veja as linhas nos detalhes do material.`);
 if(d.kobWithoutOrder||d.zppWithoutOrder)warnings.push(`${d.kobWithoutOrder+d.zppWithoutOrder} linhas com material sem OP ficaram fora do cálculo.`);
 if(d.invalidQuantities)warnings.push(`${d.invalidQuantities} quantidades inválidas nas extrações precisam de conferência.`);
 const missingUnit=result.rows.filter(row=>row.portal?.issues.some(issue=>issue.startsWith('UM básica não informada na MB51.'))).length;
 if(missingUnit)warnings.push(`A MB51 lida não informa UM básica em ${missingUnit} pares OP/material. O líquido 261−262 está visível para conferência. Inclua UM básica/UMB no export SAP e atualize a aba MB51 do Sheets para validar a unidade contra a KOB1.`);
 if(result.bomScope.kobOrders<result.orders.length)warnings.push(`KOB1 contém materiais de ${result.bomScope.kobOrders} das ${result.orders.length} OPs cadastradas. Confira o filtro, o período e o limite de linhas do export SAP.`);
 if(result.bomScope.zppOrders<result.orders.length)warnings.push(`ZPP009 contém componentes de ${result.bomScope.zppOrders} das ${result.orders.length} OPs cadastradas.`);
 return {...result,sourceReadAt:{...times,MB51:synced?.updatedAt||''},readAt:new Date().toISOString(),warnings};
}
