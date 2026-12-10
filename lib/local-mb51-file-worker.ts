import {parseLocalMb51} from './local-mb51-file.ts';
import type {Dataset} from './materials.ts';
self.onmessage=async(event:MessageEvent<{data:ArrayBuffer;base:Dataset;filename:string}>)=>{
 try{const {data,base,filename}=event.data;const dataset=await parseLocalMb51(data,base,filename);self.postMessage({dataset});}
 catch(error){self.postMessage({error:(error as Error).message});}
};
