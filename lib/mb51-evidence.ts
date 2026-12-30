import {normalize} from './materials.ts';
export const sapKey=(value:unknown)=>normalize(String(value??'').trim().replace(/\.0+$/,''));
export const orderKey=(value:unknown)=>sapKey(value).replace(/^0+(?=\d)/,'');
export const movementKey=(material:unknown,op:unknown)=>JSON.stringify([sapKey(material),orderKey(op)]);
export const unitKey=(value:unknown)=>{const unit=sapKey(value);return ['pc','pcs','pce','ea','un','und'].includes(unit)?'pcs':['l','lt','lto','ltr'].includes(unit)?'l':unit;};
export function mb51DepotKey(value:unknown){
 const depot=sapKey(value);
 if(['scrapprocess','1500scrapprocess','scrapprocess1500'].includes(depot))return '1500';
 return /^\d+$/.test(depot)?depot.replace(/^0+(?=\d)/,''):depot;
}
export type MovementEvidence={
 material?:string;op?:string;description?:string;
 issued:number;reversed:number;net:number;count:number;duplicates:number;issue:string;
 depots:string[];units:string[];documents:{document:string;year:string;item:string;type:string;quantity:number|null;unit?:string;depot:string;date:string;user?:string}[];
};
export function movementDate(value:string){const parts=value.match(/^Date\((\d{4}),(\d+),(\d+)/);return parts?`${parts[3].padStart(2,'0')}/${String(Number(parts[2])+1).padStart(2,'0')}/${parts[1]}`:value;}
/** Dia do lançamento em AAAA-MM-DD, nos formatos do SAP, do Google e do Excel. Vazio quando não reconhece. */
export function movementDay(value:unknown):string{
 const text=String(value??'').trim(),google=/^Date\((\d{4}),\s*(\d+),\s*(\d+)/.exec(text),iso=/^(\d{4})-(\d{2})-(\d{2})/.exec(text),br=/^(\d{1,2})[./](\d{1,2})[./](\d{4})/.exec(text);
 if(typeof value==='number'&&value>20000&&value<80000)return new Date((Math.floor(value)-25569)*86400000).toISOString().slice(0,10);
 const parts=google?[google[1],Number(google[2])+1,google[3]]:iso?iso.slice(1):br?[br[3],br[2],br[1]]:null;
 return parts?parts.map((part,index)=>String(part).padStart(index?2:4,'0')).join('-'):'';
}
export function documentYear(value:unknown){const s=String(value??'');return s.match(/^(?:Date\()?((?:19|20)\d{2})[,-]/)?.[1]||s.match(/\b((?:19|20)\d{2})\b/)?.[1]||'';}

