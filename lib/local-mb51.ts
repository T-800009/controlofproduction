import {normalize,type Dataset,type Row} from './materials.ts';
import {mb51Columns} from './mb51-columns.ts';
import {joinExcelMB51} from './excel-mb51.ts';
import {orderKey} from './mb51-evidence.ts';

const aliases:Record<string,string>={
 aufnr:'Ordem',ordemprod:'Ordem',ordemproducao:'Ordem',productionorder:'Ordem',
 matnr:'Material',codigomaterial:'Material',materialnumber:'Material',
 bwart:'Tipo de movimento',movtype:'Tipo de movimento',tipomovimento:'Tipo de movimento',
 menge:'Quantidade',quantidadeemumb:'Quantidade',qtdemumb:'Quantidade',qty:'Quantidade',
 meins:'UM básica',werks:'Centro',lgort:'Depósito',mblnr:'Doc.material',
 mjahr:'Ano doc.material',zeile:'Item doc.material',usnam:'Nome do usuário'
};
export function localMovements(sheets:string[],read:(sheet:string)=>unknown[][],orders?:string[]){
 const allowed=orders?.length?new Set(orders.map(orderKey)):null;
 const named=sheets.filter(s=>normalize(s)==='mb51');
 let found:Row[]|undefined;
 let reason='Use as colunas Ordem, Material, Quantidade e Tipo de movimento.';
 let bestScore=0; const headerHints=['ordem','material','quantidade','tipodemovimento'];
 for(const name of named.length?named:sheets){
  const grid=read(name);
  for(let i=0;i<Math.min(grid.length,50);i++){
   const headers=grid[i].map(v=>Object.hasOwn(aliases,normalize(v))?aliases[normalize(v)]:v);
   let columns:ReturnType<typeof mb51Columns>;
   try{columns=mb51Columns(headers);}
   catch(e){
    const score=headers.map(normalize).filter(h=>headerHints.includes(h)).length;
    if(score>bestScore||(score===bestScore&&(e as Error).message.includes('mais de uma coluna'))){bestScore=score;reason=(e as Error).message;}
    continue;
   }
   if(found)throw Error('Mais de uma aba com movimentos. Renomeie a aba desejada para MB51.');
   found=[];
   const orderIndex=columns.find(c=>c.name==='Ordem')!.index;
   for(let j=i+1;j<grid.length;j++){
    const cells=grid[j];if(!cells||allowed&&!allowed.has(orderKey(cells[orderIndex])))continue;
    const row:Row=Object.fromEntries(columns.map(c=>[c.name,cells[c.index]??null]));
    if(!String(row.Ordem??'').trim()||!String(row.Material??'').trim())continue;
    for(const field of ['Data do documento','Data de lançamento']){
     const value=row[field];
     if(typeof value==='number'&&value>20000&&value<80000)row[field]=new Date((Math.floor(value)-25569)*86400000).toISOString().slice(0,10);
    }
    const qty=row.Quantidade;
    if(typeof qty==='string'&&qty.trim().endsWith('-'))row.Quantidade='-'+qty.trim().slice(0,-1);
    found.push(row);
   }
   break;
  }
 }
 if(!found)throw Error('Cabeçalho MB51 não identificado nas primeiras 50 linhas. '+reason);
 return found;
}

export function localDataset(base:Dataset,movements:Row[],filename:string):Dataset{
 const rows=base.registeredBomRows||base.rows;
 if(!movements.length)throw Error('A MB51 foi aberta, mas não contém movimentos das OPs da BOM ativa. Confira o número completo da ordem e o período da exportação.');
 const result=joinExcelMB51(rows,base.ops||[],movements,true);
 const covered=Object.values(result.mb51OrderCoverage).filter(n=>n>0).length;
 if(!covered)throw Error('Nenhum movimento 261/262 de BR02 para as OPs desta BOM. Confira o arquivo e a BOM selecionada.');
 const source='MB51 local · '+filename+' · '+covered+'/'+result.ops.length+' OPs com movimentos · '+result.matched+' lançamentos válidos · '+result.duplicates+' duplicatas · '+result.ignored+' ignorados';
 return {...base,source,rows:result.rows,updatedAt:new Date().toISOString(),
  registeredBomRows:rows,sapPlanning:undefined,mb51SourceByOp:undefined,mb51Sources:undefined,
  scrap:undefined,scrapSource:'Conferência somente pela MB51 importada',coois:undefined,cooisSource:undefined,
  mb51Mode:'movement-type',mb51Evidence:result.mb51Evidence,mb51OrderCoverage:result.mb51OrderCoverage};
}

export function paymentLabel(row:Row){
 if(row.mb51Only)return 'Fora da BOM';
 if(row.completion==='not_started')return 'OP não começou';
 if(row.completion==='review'||row.pending==null||row.consumed==null||row.consumed<0)return 'Conferir';
 if(row.required===0)return 'Sem demanda';
 if(row.pending===0)return 'Pago';
 return row.consumed>0?'Parcial':'Não pago';
}
