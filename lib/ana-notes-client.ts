import type {AnaNote} from './ana-notes.ts';
import {responseError} from './api.ts';

/** Bounded pages and a server snapshot prevent missing history or mixing OPs. */
export async function readEmailNotes(ops:string[],signal:AbortSignal):Promise<AnaNote[]>{
 const notes=new Map<string,AnaNote>(),orders=[...new Set(ops)].sort();
 for(let start=0;start<orders.length;start+=100){
  const scope=orders.slice(start,start+100);let after=0,snapshot:number|undefined;
  do{
   const params=new URLSearchParams({ops:JSON.stringify(scope),after:String(after)});
   if(snapshot!==undefined)params.set('snapshot',String(snapshot));
   const response=await fetch('/api/ana-notes?'+params,{signal});
   const data:any=await response.json();
   if(!response.ok)throw responseError(response,data,'Não foi possível carregar os esclarecimentos.');
   if(!Array.isArray(data.notes)||!Number.isSafeInteger(data.revision)||data.revision<0)throw Error('A leitura dos esclarecimentos está incompleta. Tente novamente.');
   snapshot??=data.revision;
   if(data.revision!==snapshot||data.notes.some((note:AnaNote)=>!scope.includes(note.op)||!Number.isSafeInteger(note.seq)||note.seq<=after||note.seq>snapshot!))throw Error('A leitura dos esclarecimentos está incompleta. Tente novamente.');
   for(const note of data.notes)notes.set(note.id,note);
   if(data.nextAfter===null||data.nextAfter===undefined)break;
   if(!Number.isSafeInteger(data.nextAfter)||data.nextAfter<=after)throw Error('A leitura dos esclarecimentos está incompleta. Tente novamente.');
   after=data.nextAfter;
  }while(true);
 }
 return [...notes.values()].sort((a,b)=>a.seq-b.seq);
}

export async function reviseEmailNotes(ids:string[],signal:AbortSignal):Promise<{revisions:Record<string,string>;unchanged:string[]}>{
 const response=await fetch('/api/ana-explanations',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({ids}),signal});
 const data:any=await response.json();
 if(!response.ok)throw responseError(response,data,'Não foi possível revisar a redação.');
 if(!data.revisions||typeof data.revisions!=='object'||ids.some(id=>typeof data.revisions[id]!=='string'))throw Error('A revisão dos esclarecimentos está incompleta.');
 return data;
}
