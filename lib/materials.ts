import type {MovementEvidence} from './mb51-evidence.ts';
import {stockModule} from './stock-modules.ts';
import type {SapPlanningInfo} from './sap-planning.ts';
export type Row = Record<string, any>;
export type Dataset = {stockOrigin?:'sap-agent';/** Recebida pelo site: vale até chegar outra, sem voltar para a planilha. */received?:boolean;/** Quando o SAP foi lido, se não foi na hora de gravar. */readAt?:string;/** Dia do último lançamento destas OPs na MB51 lida (AAAA-MM-DD). */mb51Until?:string;/** Até que dia a MB51 foi conferida no SAP, com ou sem lançamento. */mb51Covered?:string;stockJobId?:string;id:string; name:string; revision:string; rows:Row[]; registeredBomRows?:Row[];sapPlanning?:SapPlanningInfo;mb51SourceByOp?:Record<string,{source:string;readAt:string}>;/** OPs que o robô consultou no SAP sem filtro de material nem de data: sem movimento é zero, não dúvida. */mb51ReadOps?:string[];mb51Sources?:{label:string;rows:number;added:number;readAt:string}[];ops?:string[]; units?:number; model?:string; dwb?:string; source:string; updatedAt?:string; version?:string; reviewRequired?:boolean; sheetId?:string; sheetName?:string; mb51Evidence?:Record<string,MovementEvidence>; mb51Mode?:'movement-type'; mb51OrderCoverage?:Record<string,number>; coois?:Row[]; cooisSource?:string; scrap?:Row[]; scrapSource?:string};
export const SHEET_ID='1E36Lf79omaeXrk2etiSdKJRVCtJbeYdYR5gnaOwAMQE';
export const normalize=(v:unknown)=>String(v??'').normalize('NFD').replace(/[\u0300-\u036f]/g,'').toLowerCase().replace(/[^a-z0-9]/g,'');
/** Preserve zeros, separators and suffixes of the full part number. */
export function partNumber(value:unknown){
 const code=String(value??'').replace(/\s+/g,'').toUpperCase();
 return /^\d+\.0+$/.test(code)?code.replace(/\.0+$/,''):code;
}
export function number(v:unknown):number|null {if(v===null||v===undefined||v==='')return null;if(typeof v==='number')return Number.isFinite(v)?v:null;let s=String(v).trim().replace(/R\$|\s/g,'');if(s.includes(','))s=s.replace(/\./g,'').replace(',','.');return s!==''&&Number.isFinite(Number(s))?Number(s):null;}
export function pick(r:Row,keys:string[]){const k=Object.keys(r).find(k=>keys.some(x=>normalize(x)===normalize(k)));return k===undefined?'':r[k]??'';}
export function convert(rows:Row[],kind:string){
 const out:Row[]=[]; const ops=new Set<string>();
 for(const [i,r] of rows.entries()){
  const material=String(pick(r,['Material','Código','SAP','Part Number'])).trim();if(!material)continue;
  const incomingDepot=String(pick(r,['Depósito','Storage Location','SLoc','LGORT'])).trim().replace(/\.0+$/,'').replace(/^0+/,''),expectedDepot=stockModule(kind)?.depot;
  if(expectedDepot&&incomingDepot&&incomingDepot!==expectedDepot)continue;
  const description=String(pick(r,['Texto breve material','Texto breve do material','Descrição','Denominação']));
  const unit=String(pick(r,['UMB','UM básica','Unidade']));
  const base={id:String(i+2),material,description,unit};
  if(kind==='consumo'){
   const consumption:Row={};for(const k of Object.keys(r)){if(/^\d{8,}$/.test(k.trim())){ops.add(k.trim());consumption[k.trim()]=number(r[k]);}}
   out.push({...base,item:String(pick(r,['ITEM BOM SAP'])),classification:String(pick(r,['CLASSIFICAÇÃO'])),required:number(pick(r,['Qtd.necessária','Quantidade necessária','Qtd por ônibus'])),consumption});
  }else out.push({...base,center:String(pick(r,['Centro'])),depot:stockModule(kind)?.depot??String(pick(r,['Depósito','Storage Location','SLoc','LGORT'])).trim().replace(/\.0+$/,''),quantity:number(pick(r,['Utilização livre','Qtd Livre','Quantidade'])),value:number(pick(r,['Val.utiliz.livre','Valor Livre','Valor'])),location:String(pick(r,['Localização','Locação']))});
 }
 return {rows:out,ops:[...ops]};
}
export function validateRows(rows:Row[],kind:string){if(!rows.length)throw Error('Nenhuma linha com código de material foi encontrada.');if(kind==='consumo'&&(!rows.some(r=>typeof r.required==='number'&&Number.isFinite(r.required)||Object.values(r.sapRequirements||{}).some((entry:any)=>typeof entry.quantity==='number'&&Number.isFinite(entry.quantity)))||!rows.some(r=>String(r.unit??'').trim())||!rows.some(r=>Object.keys(r.consumption??{}).some(k=>/^\d{8,}$/.test(k)))))throw Error('Base incompatível com BOM × OP: faltam quantidades previstas, unidades ou colunas de OP. Confira se a fonte é uma BOM, e não uma lista de movimentos SAP.');for(const r of rows){if(!String(r.material??'').trim())throw Error('Existe uma linha sem código SAP.');if(kind==='consumo'){if(r.required!==null&&(!Number.isFinite(r.required)||r.required<0))throw Error('Quantidade da BOM inválida.');for(const v of Object.values(r.consumption??{}))if(v!==null&&!Number.isFinite(v))throw Error('Consumo inválido.');}else{if(r.quantity!==null&&!Number.isFinite(r.quantity))throw Error('Quantidade inválida.');if(r.value!==null&&!Number.isFinite(r.value))throw Error('Valor inválido.');}}}


