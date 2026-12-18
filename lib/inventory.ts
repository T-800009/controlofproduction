/**
 * Inventário rotativo: os materiais de maior valor dos depósitos de produção
 * (7000 e 7001) com os postos onde ficam, segundo o Posto a Posto de cada BOM.
 */
import {partNumber,type Row} from './materials.ts';
import {comparePostos,postoLocationLabel,type PostoRow} from './posto-a-posto.ts';

export type InventoryPlace={posto:string;label:string;project:string};
export type InventoryItem={key:string;depot:string;material:string;description:string;unit:string;quantity:number;value:number;unitValue:number|null;places:InventoryPlace[]};
export type PostoSource={project:string;rows:PostoRow[]};

const finite=(value:unknown)=>typeof value==='number'&&Number.isFinite(value)?value:Number(value)||0;

/** Junta saldo por depósito + material (somando lotes/linhas repetidas). */
export function inventoryItems(stock:{depot:string;rows:Row[]}[],postos:PostoSource[]):InventoryItem[]{
 const places=new Map<string,InventoryPlace[]>();
 for(const source of postos)for(const row of source.rows){
  const material=partNumber(row.material);if(!material)continue;
  const list=places.get(material)||[];
  const posto=String(row.posto??'').trim();if(!posto)continue;
  const label=postoLocationLabel({material:String(row.material),posto,rack:String(row.rack??'').trim(),location:String(row.location??'').trim()});
  const same=list.find(place=>place.label===label);
  if(!same)list.push({posto,label,project:String(source.project||'')});
  else if(!same.project.split(' | ').includes(source.project))same.project+=' | '+source.project;
  places.set(material,list);
 }
 const items=new Map<string,InventoryItem>();
 for(const {depot,rows} of stock)for(const row of rows){
  const material=partNumber(row.material);if(!material)continue;
  const key=depot+'|'+material;
  const item=items.get(key)||{key,depot,material,description:String(row.description||''),unit:String(row.unit||''),quantity:0,value:0,unitValue:null,places:[]};
  item.quantity+=finite(row.quantity);item.value+=finite(row.value);
  if(!item.description&&row.description)item.description=String(row.description);
  if(!item.unit&&row.unit)item.unit=String(row.unit);
  items.set(key,item);
 }
 return [...items.values()].map(item=>({
  ...item,
  unitValue:item.quantity>0?item.value/item.quantity:null,
  places:[...(places.get(item.material)||[])].sort((a,b)=>comparePostos(a.posto,b.posto)||a.label.localeCompare(b.label,'pt-BR')),
 })).filter(item=>item.quantity>0&&item.value>0).sort((a,b)=>b.value-a.value||a.material.localeCompare(b.material));
}

/** Diferença da contagem: positivo = sobra física, negativo = falta física. */
/** Part number de engenharia: o prefixo da descrição antes do "_" (ex.: "BC12S01-2105700AC_CONJ ..."). Vazio quando a descrição não traz um. */
export function engineeringPartNumber(description:string):string{
 const match=/^\s*([A-Za-z0-9][A-Za-z0-9.\-]*)\s*_/.exec(description||'');
 if(!match)return '';
 const pn=match[1];
 return pn.length>=6&&/\d/.test(pn)&&/[A-Za-z]/.test(pn)?pn.toUpperCase():'';
}

export function countDifference(item:Pick<InventoryItem,'quantity'|'unitValue'>,counted:number|null){
 if(counted===null||!Number.isFinite(counted))return null;
 const quantity=Math.round((counted-item.quantity)*1000)/1000;
 return {quantity,value:item.unitValue===null?null:Math.round(quantity*item.unitValue*100)/100};
}

export type AbcClass='A'|'B'|'C';
/** Limites da curva ABC sobre o valor acumulado (volume × valor unitário). */
export const ABC_LIMITS={A:0.8,B:0.95};
/**
 * Curva ABC: ordena pelo valor total (quantidade × valor unitário), soma o
 * valor acumulado e classifica — A até 80% do valor, B até 95%, C o resto.
 * Um item barato com volume grande sobe na curva, como a contagem da produção.
 */
export function abcClasses(items:InventoryItem[]):Map<string,AbcClass>{
 const sorted=[...items].sort((a,b)=>b.value-a.value);
 const total=sorted.reduce((sum,item)=>sum+Math.max(0,item.value),0);
 const classes=new Map<string,AbcClass>();let running=0;
 for(const item of sorted){
  const before=total?running/total:0;running+=Math.max(0,item.value);
  classes.set(item.key,before<ABC_LIMITS.A?'A':before<ABC_LIMITS.B?'B':'C');
 }
 return classes;
}
