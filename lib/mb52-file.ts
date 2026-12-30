/**
 * MB52 que o ADM envia pela tela Atualizar saldos. Um arquivo pode trazer um ou vários depósitos,
 * em uma ou várias abas. Cada depósito encontrado substitui por inteiro o saldo anterior dele.
 */
import {normalize} from './materials.ts';
import {stockColumns} from './stock-columns.ts';
import {UPDATER_DEPOTS,type UpdaterDepot} from './stock-updater.ts';
import {openWorkbook} from './workbook-file.ts';

export const MB52_HEADERS=['Material','Texto breve material','Centro','Depósito','UM básica','Utilização livre','Val.utiliz.livre','Localização'];
export type Balance={depot:UpdaterDepot;rows:unknown[][]};
const text=(value:unknown)=>String(value??'').trim();
const depotOf=(value:unknown)=>text(value).replace(/\.0+$/,'').replace(/^0+(?=\d)/,'');

/** Número do Excel, ou texto no formato brasileiro (1.973,24), com o sinal do SAP no fim. */
function amount(value:unknown):number|null{
  if(typeof value==='number')return Number.isFinite(value)?value:null;
  let raw=text(value).replace(/\s/g,'');
  if(!raw)return null;
  if(raw.endsWith('-'))raw='-'+raw.slice(0,-1);
  if(/^-?\d{1,3}(\.\d{3})+(,\d+)?$/.test(raw)||/^-?\d+(,\d+)?$/.test(raw))raw=raw.replace(/\./g,'').replace(',','.');
  // "46.5" ou "1,234.50": outro formato de número. Melhor recusar do que gravar mil vezes a mais.
  else return null;
  return Number(raw);
}
function header(grid:unknown[][]){
  let near='';
  for(let at=0;at<Math.min(grid.length,60);at++){
    const cells=grid[at]||[],names=cells.map(normalize);
    if(names.includes(normalize('Tipo de movimento')))throw Error('Este arquivo é uma MB51. Use o botão Enviar MB51 nova.');
    if(!names.includes('material')||!names.includes(normalize('Utilização livre')))continue;
    try{
      const columns=new Map(stockColumns(cells,'MB52').map(column=>[column.name,column.index]));
      const missing=['Centro','Depósito'].filter(name=>!columns.has(name));
      if(!missing.length)return {at,columns};
      near=`A MB52 precisa trazer a coluna ${missing.join(' e ')}.`;
    }catch(error){near=(error as Error).message;}
  }
  return near?{error:near}:null;
}
export function balancesOf(sheets:{name:string;grid:unknown[][]}[]):Balance[]{
  const found=new Map<string,{sheet:string;rows:unknown[][]}[]>();
  let problem='';
  for(const {name,grid} of sheets){
    const head=header(grid);
    if(!head)continue;
    if('error' in head){problem||=head.error!;continue;}
    const {at,columns}=head,byDepot=new Map<string,unknown[][]>(),get=(row:unknown[],field:string)=>columns.has(field)?row[columns.get(field)!]:'';
    for(let index=at+1;index<grid.length;index++){
      const row=grid[index]||[],material=text(get(row,'Material')),depot=depotOf(get(row,'Depósito')),center=text(get(row,'Centro')).toUpperCase();
      if(center!=='BR02'||!(UPDATER_DEPOTS as readonly string[]).includes(depot))continue;
      const quantity=amount(get(row,'Utilização livre')),raw=get(row,'Val.utiliz.livre'),value=text(raw)?amount(raw):'';
      if(!material)throw Error(`Linha ${index+1} da MB52 sem o código do material.`);
      if(quantity===null||value===null)throw Error(`Número que não reconheço na linha ${index+1} da MB52. Exporte em Excel (.xlsx), sem abrir nem salvar no meio.`);
      const list=byDepot.get(depot)||[];
      if(!list.length)byDepot.set(depot,list);
      list.push([material,text(get(row,'Texto breve material')),center,depot,text(get(row,'UM básica')),quantity,value,text(get(row,'Localização'))]);
    }
    for(const [depot,rows] of byDepot)found.set(depot,[...found.get(depot)||[],{sheet:name.trim(),rows}]);
  }
  if(!found.size)throw Error(problem||'Não achei saldo de BR02 dos depósitos 7000, 7001, 2000 ou 1500 neste arquivo. A MB52 precisa de Material, Centro, Depósito, UM básica e Utilização livre.');
  return UPDATER_DEPOTS.filter(depot=>found.has(depot)).map(depot=>{
    const options=found.get(depot)!,own=options.filter(option=>option.sheet===depot),chosen=own.length===1?own[0]:options.length===1?options[0]:null;
    if(!chosen)throw Error(`O depósito ${depot} aparece em mais de uma aba (${options.map(option=>option.sheet).join(', ')}). Deixe só uma.`);
    return {depot,rows:[MB52_HEADERS,...chosen.rows]};
  });
}
export async function readBalances(data:ArrayBuffer):Promise<Balance[]>{
  const x=await import('xlsx');
  const book=openWorkbook(x.read,new Uint8Array(data),{raw:true,cellDates:false,cellHTML:false,cellFormula:false,cellText:false,dense:true});
  return balancesOf(book.SheetNames.map(name=>({name,grid:x.utils.sheet_to_json<unknown[]>(book.Sheets[name],{header:1,raw:true,blankrows:true,defval:null,range:0})})));
}
