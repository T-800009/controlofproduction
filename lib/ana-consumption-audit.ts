import {anaMigoKey,type AnaMigos,type AnaMigoEvidence} from './ana-migos.ts';
import type {AnaRecord} from './ana-check.ts';
export type AnaConsumptionAudit={posted:number;withoutKob:number;reversed:number;uncertain:number;compared:number;different:number};
export function hasMB51Posting(ev:AnaMigoEvidence|undefined){return !!ev?.consumptionCount;}
/** Parallel documentary channels: never replace a KOB1 quantity with MB51. */
export function anaConsumptionAudit(rows:AnaRecord[],migos:AnaMigos|null){
 const map=new Map<string,AnaConsumptionAudit>();
 for(const row of rows){let s=map.get(row.op);if(!s){s={posted:0,withoutKob:0,reversed:0,uncertain:0,compared:0,different:0};map.set(row.op,s);}const ev=migos?.evidence[anaMigoKey(row.op,row.material)];if(!hasMB51Posting(ev))continue;
  s.posted++;if(!row.actualSeen)s.withoutKob++;
  if(ev!.net===null)s.uncertain++;
  else {if(ev!.net===0)s.reversed++;if(row.actual!==null){s.compared++;if(Math.abs(ev!.net-row.actual)>1e-6)s.different++;}}
 }
 return map;
}
