import {parseLocalMb51} from './local-mb51-file.ts';
import type {Dataset} from './materials.ts';
self.onmessage=async(event:MessageEvent<{data:ArrayBuffer;base:Dataset;filename:string}>)=>{
 try{const {data,base,filename}=event.data;const {dataset,movements}=await parseLocalMb51(data,base,filename);self.postMessage({dataset,movements});}
 catch(error){self.postMessage({error:(error as Error).message});}
};
