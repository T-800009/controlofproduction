import {readAutomatic,readConsumptionMany,readAnaMigos,readPcpMigos,clearAutomaticCache} from './automatic-client';
self.onmessage=async(event:MessageEvent)=>{
 const {id,base,bases,clear,migoPairs,pcpOrder}=event.data;
 if(clear){clearAutomaticCache();return;}
 try{self.postMessage({id,data:pcpOrder?await readPcpMigos(pcpOrder):migoPairs?await readAnaMigos(migoPairs):bases?await readConsumptionMany(bases):await readAutomatic(base)});}
 catch(error){self.postMessage({id,error:(error as Error).message});}
};

