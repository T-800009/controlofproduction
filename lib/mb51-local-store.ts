/**
 * Guarda no navegador as MB51 importadas pelo botão "Adicionar MB51", para que
 * continuem valendo depois de recarregar a página ou clicar em Atualizar dados.
 * Cada importação soma à anterior (sem repetir documentos).
 */
import type {Row} from './materials.ts';
import {mergeMb51} from './mb51-merge.ts';

const DB='wbyd-mb51',STORE='uploads',KEY='union';
export type StoredMb51={rows:Row[];files:string[];savedAt:string};

function open():Promise<IDBDatabase>{
 return new Promise((resolve,reject)=>{
  if(typeof indexedDB==='undefined')return reject(Error('Armazenamento do navegador indisponível.'));
  const request=indexedDB.open(DB,1);
  request.onupgradeneeded=()=>request.result.createObjectStore(STORE);
  request.onsuccess=()=>resolve(request.result);
  request.onerror=()=>reject(request.error||Error('Armazenamento do navegador indisponível.'));
 });
}
async function run<T>(mode:IDBTransactionMode,work:(store:IDBObjectStore)=>IDBRequest):Promise<T>{
 const db=await open();
 try{return await new Promise<T>((resolve,reject)=>{const request=work(db.transaction(STORE,mode).objectStore(STORE));request.onsuccess=()=>resolve(request.result as T);request.onerror=()=>reject(request.error);});}
 finally{db.close();}
}

export async function loadLocalMb51():Promise<StoredMb51|null>{
 try{const value=await run<StoredMb51|undefined>('readonly',store=>store.get(KEY));return value&&Array.isArray(value.rows)?value:null;}
 catch{return null;}
}

/** Soma a nova exportação às já guardadas e devolve o total guardado. */
export async function addLocalMb51(rows:Row[],file:string):Promise<StoredMb51>{
 const previous=await loadLocalMb51();
 const merged=mergeMb51([{rows,label:file},...(previous?[{rows:previous.rows,label:'anteriores'}]:[])]);
 const value:StoredMb51={rows:merged.rows,files:[file,...(previous?.files||[]).filter(name=>name!==file)].slice(0,20),savedAt:new Date().toISOString()};
 await run('readwrite',store=>store.put(value,KEY));
 return value;
}

export async function clearLocalMb51(){
 try{await run('readwrite',store=>store.delete(KEY));}catch{/* nada guardado */}
}
