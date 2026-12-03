import type {AnaKob1Posting} from './ana-check.ts';
import {documentYear,mb51DepotKey,type MovementEvidence} from './mb51-evidence.ts';

type SignedTotals={issued:number;reversed:number};
type ScrapMatch={quantity:number|null;documents:string[]};

function documentRef(document:string,year:string){
 const id=document.trim().replace(/\.0+$/,'').replace(/^0+(?=\d)/,'');
 const fiscalYear=year.trim().replace(/\.0+$/,'');
 return /^\d+$/.test(id)&&/^\d{4}$/.test(fiscalYear)?id+' / '+fiscalYear:'';
}
function addQuantity(totals:SignedTotals,quantity:number){
 if(quantity<0)totals.reversed+=quantity;
 else totals.issued+=quantity;
}
const round=(value:number)=>Math.round(value*1e9)/1e9;

/** The evidence and KOB1 postings are already scoped to one OP and material.
 * Reconcile each scrap document's issues and reversals independently. CO items
 * need not have the same numbers as the material document items in the MB51. */
export function matchAnaScrapProcess(evidence:MovementEvidence|undefined,postings:readonly AnaKob1Posting[]):ScrapMatch|undefined{
 const scrap=evidence?.documents.filter(doc=>mb51DepotKey(doc.depot)==='1500');
 if(!evidence||!scrap?.length)return undefined;
 const pending:ScrapMatch={quantity:null,documents:[]};
 if(evidence.issue)return pending;

 const references=new Map<string,{mb51:SignedTotals;kob1:SignedTotals}>();
 let quantity=0;
 for(const doc of scrap){
  const ref=documentRef(doc.document,doc.year);
  if(!ref||doc.quantity===null)return pending;
  if(!references.has(ref))references.set(ref,{mb51:{issued:0,reversed:0},kob1:{issued:0,reversed:0}});
  quantity+=doc.quantity;
 }
 for(const doc of evidence.documents){
  const totals=references.get(documentRef(doc.document,doc.year));
  if(!totals)continue;
  if(!doc.item.trim()||!mb51DepotKey(doc.depot)||doc.quantity===null)return pending;
  addQuantity(totals.mb51,doc.quantity);
 }
 for(const posting of postings){
  const totals=references.get(documentRef(posting.reference,posting.year||documentYear(posting.date)));
  if(!totals)continue;
  if(posting.quantity===null)return pending;
  addQuantity(totals.kob1,posting.quantity);
 }
 for(const {mb51,kob1} of references.values()){
  if(round(mb51.issued-kob1.issued)!==0||round(mb51.reversed-kob1.reversed)!==0)return pending;
 }
 return {quantity:round(quantity),documents:[...references.keys()]};
}
