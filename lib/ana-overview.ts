import type {AnaRecord} from './ana-check.ts';
export type AnaOrderFlag='balanced'|'posted_pending'|'pending'|'excess'|'review'|'incomplete';
export const orderFlagLabels:Record<AnaOrderFlag,string>={balanced:'Sem diferenças',posted_pending:'Apontada · KOB1 abaixo da ZPP009',pending:'KOB1 abaixo da ZPP009',excess:'KOB1 acima da ZPP009',review:'Conferir dados',incomplete:'Base incompleta'};
/** Cores da tela (tema claro/escuro, app/theme.css). Só para a tela: e-mails têm cores próprias. */
export const orderFlagColors:Record<AnaOrderFlag,string>={balanced:'var(--w-success)',posted_pending:'var(--w-warning)',pending:'var(--w-danger)',excess:'var(--w-purple)',review:'var(--w-text-3)',incomplete:'var(--w-status-idle)'};
export const orderFlagOrder:AnaOrderFlag[]=['posted_pending','pending','excess','review','balanced','incomplete'];
export type AnaOrderOverview={op:string;total:number;complete:number;shortage:number;excess:number;review:number;incomplete:number;reported:boolean;confirmation:string;cooisStatus:string;flag:AnaOrderFlag};
/** One linear pass. OP flags always use every component, never just table filters. */
export function anaOrderOverview(rows:AnaRecord[],expectedOps:readonly string[]=[]):AnaOrderOverview[]{
 const map=new Map<string,AnaOrderOverview>();
 for(const row of rows){
  let entry=map.get(row.op);
  if(!entry){entry={op:row.op,total:0,complete:0,shortage:0,excess:0,review:0,incomplete:0,reported:row.cooisReported,confirmation:row.cooisConfirmation,cooisStatus:row.cooisStatus,flag:'review'};map.set(row.op,entry);}
  entry.total++;entry[row.status]++;entry.reported ||= row.cooisReported;
 }
 for(const op of expectedOps){if(!map.has(op))map.set(op,{op,total:0,complete:0,shortage:0,excess:0,review:0,incomplete:0,reported:false,confirmation:'Sem linhas nas extrações KOB1/ZPP009',cooisStatus:'',flag:'incomplete'});}
 for(const item of map.values())item.flag=!item.total||item.incomplete?'incomplete':item.reported&&item.shortage?'posted_pending':item.shortage?'pending':item.review?'review':item.excess?'excess':'balanced';
 return [...map.values()].sort((a,b)=>orderFlagOrder.indexOf(a.flag)-orderFlagOrder.indexOf(b.flag)||a.op.localeCompare(b.op));
}

