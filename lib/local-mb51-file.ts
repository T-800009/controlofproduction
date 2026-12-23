import type {Dataset,Row} from './materials.ts';
import {localDataset,localMovements} from './local-mb51.ts';
import {openWorkbook} from './workbook-file.ts';

/** Keep the large SAP workbook and its millions of cells inside a dedicated
 * worker; only the joined, active BOM is returned to the page. */
export async function parseLocalMb51(data:ArrayBuffer,base:Dataset,filename:string):Promise<{dataset:Dataset;movements:Row[]}>{
 const x=await import('xlsx');
 const book=openWorkbook(x.read,new Uint8Array(data),{raw:true,cellDates:false,cellHTML:false,cellFormula:false,cellText:false,dense:true});
 const moves=localMovements(book.SheetNames,name=>x.utils.sheet_to_json<unknown[]>(book.Sheets[name],{header:1,raw:true,blankrows:false,defval:null,range:0}),base.ops);
 return {dataset:localDataset(base,moves,filename),movements:moves};
}
export async function readLocalMb51(data:ArrayBuffer,base:Dataset,filename:string):Promise<{dataset:Dataset;movements:Row[]}>{
 if(typeof Worker==='undefined')return parseLocalMb51(data,base,filename);
 let worker:Worker;
 try{worker=new Worker(new URL('./local-mb51-file-worker.ts',import.meta.url),{type:'module'});}
 catch{return parseLocalMb51(data,base,filename);}
 // Strip old movement evidence from the input; the new import replaces it.
 const registered=base.registeredBomRows||base.rows;
 const seed={...base,rows:registered,registeredBomRows:undefined,mb51Evidence:undefined,mb51OrderCoverage:undefined,scrap:undefined,sapPlanning:undefined};
 try{return await new Promise<{dataset:Dataset;movements:Row[]}>((resolve,reject)=>{
  const timer=setTimeout(()=>reject(Error('A MB51 demorou mais de 3 minutos para abrir. Exporte como CSV ou filtre o SAP pelas OPs da BOM ativa.')),180000);
  worker.onmessage=event=>{clearTimeout(timer);event.data?.dataset?resolve({dataset:event.data.dataset,movements:event.data.movements||[]}):reject(Error(event.data?.error||'Falha na importação da MB51.'));};
  worker.onerror=event=>{event.preventDefault?.();clearTimeout(timer);reject(Error('Não foi possível processar a MB51. Tente exportar o mesmo relatório SAP em CSV ou somente as OPs da BOM ativa.'));};
  try{worker.postMessage({data,base:seed,filename},[data]);}catch(error){clearTimeout(timer);reject(error);}
 });}finally{worker.terminate();}
}
