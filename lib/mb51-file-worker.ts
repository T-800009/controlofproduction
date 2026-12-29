import {parseMovements} from './mb51-file-read.ts';
self.onmessage=async(event:MessageEvent<{data:ArrayBuffer;orders:string[]}>)=>{
 try{self.postMessage({movements:await parseMovements(event.data.data,event.data.orders)});}
 catch(error){self.postMessage({error:(error as Error).message});}
};
