import {localMovements} from './local-mb51.ts';
import type {Row} from './materials.ts';
import {fileMovements} from './mb51-file.ts';
import {openWorkbook} from './workbook-file.ts';

/** Só os movimentos das OPs pedidas, de todas as BOMs, sem montar nenhuma tela. */
export async function parseMovements(data:ArrayBuffer,orders:string[]):Promise<Row[]>{
 const x=await import('xlsx');
 const book=openWorkbook(x.read,new Uint8Array(data),{raw:true,cellDates:false,cellHTML:false,cellFormula:false,cellText:false,dense:true});
 return fileMovements(localMovements(book.SheetNames,name=>x.utils.sheet_to_json<unknown[]>(book.Sheets[name],{header:1,raw:true,blankrows:false,defval:null,range:0}),orders));
}
/** A planilha grande abre fora da tela, para ela não travar. */
export async function readMovements(data:ArrayBuffer,orders:string[]):Promise<Row[]>{
 if(typeof Worker==='undefined')return parseMovements(data,orders);
 const worker=new Worker(new URL('./mb51-file-worker.ts',import.meta.url),{type:'module'});
 try{return await new Promise<Row[]>((resolve,reject)=>{
  const timer=setTimeout(()=>reject(Error('A MB51 demorou mais de 3 minutos para abrir. Exporte só as OPs em aberto e tente de novo.')),180000);
  worker.onmessage=event=>{clearTimeout(timer);Array.isArray(event.data?.movements)?resolve(event.data.movements):reject(Error(event.data?.error||'Não foi possível ler a MB51.'));};
  worker.onerror=event=>{event.preventDefault?.();clearTimeout(timer);reject(Error('Não foi possível ler a MB51. Abra no Excel, salve como .xlsx e envie de novo.'));};
  worker.postMessage({data,orders},[data]);
 });}finally{worker.terminate();}
}
