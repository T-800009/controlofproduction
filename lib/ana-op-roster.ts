import type { AnaSummary } from './ana-check.ts';
import { OP_STATUS_LABELS, type OpStatus, type OpStatuses } from './op-status.ts';
export const rosterOp=(v:unknown)=>String(v??'').trim().replace(/\.0+$/,'').replace(/^0+(?=\d)/,'').toUpperCase();
export type AnaRosterRow={op:string;status:OpStatus|null;label:string;registered:boolean;inKob:boolean;inZpp:boolean;hasRows:boolean;coverage:'both'|'missing_kob'|'missing_zpp'|'missing_both';monitored:boolean};
/** The registration/operational roster is not the same thing as rows available in SAP exports. */
export function anaExpectedOps(registered:readonly string[]|null,statuses:OpStatuses){
 if(registered===null)return null;
 return [...new Set([...registered.map(rosterOp),...Object.entries(statuses).filter(([,v])=>v.status==='waiting'||v.status==='complete').map(([op])=>rosterOp(op))].filter(Boolean))].sort();
}
export function anaOpRoster(summary:AnaSummary|null,registered:readonly string[]|null,statuses:OpStatuses,confirmed:boolean):AnaRosterRow[]{
 const expected=anaExpectedOps(registered,statuses),registeredSet=new Set((registered||[]).map(rosterOp)),states=new Map(Object.entries(statuses).map(([op,state])=>[rosterOp(op),state]));
 const coverage=new Map((summary?.orderCoverage||[]).map(c=>[rosterOp(c.op),c]));
 const ops=expected||[...new Set((summary?.orders||[]).map(rosterOp))].sort();
 return ops.map(op=>{const c=coverage.get(op),state=confirmed&&registered!==null?(states.get(op)?.status||'not_started'):null;return {op,status:state,label:state?OP_STATUS_LABELS[state]:'Status não confirmado',registered:registeredSet.has(op),inKob:!!c?.kobMaterials,inZpp:!!c?.zppMaterials,hasRows:!!c&&(c.kobMaterials>0||c.zppMaterials>0),coverage:c?.kobMaterials&&c.zppMaterials?'both':c?.kobMaterials?'missing_zpp':c?.zppMaterials?'missing_kob':'missing_both',monitored:state==='waiting'||state==='complete'};});
}
