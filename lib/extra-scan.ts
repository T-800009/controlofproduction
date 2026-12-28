/** Lê as BOMs e a MB51 do robô e monta a lista de consumo extra, no navegador: a conta é pesada para o servidor. */
import {requestJson} from './api.ts';
import {readSapConsumption} from './automatic-client.ts';
import {EXTRA_MAX_ITEMS,extraConsumption,type ExtraItem} from './extra-consumption.ts';
import type {Dataset} from './materials.ts';

export type ExtraScanResult={items:ExtraItem[];short:string[];failed:string[];left:number};
export async function scanExtra(boms:{dataset:string;name:string}[]):Promise<ExtraScanResult>{
  const {reversed}=await requestJson('/api/stock-updater?report=EXTRA') as {reversed:string[]},items:ExtraItem[]=[],failed:string[]=[],short=new Set<string>();
  for(const bom of boms){
    try{
      const base=await requestJson('/api/data?id='+encodeURIComponent(bom.dataset),undefined,60_000) as Dataset;
      if(base?.id!==bom.dataset||!base.rows?.length||!base.ops?.length)throw Error('sem materiais ou OPs');
      const scan=extraConsumption(base,await readSapConsumption(base));
      items.push(...scan.items);
      for(const key of reversed)if(scan.short.has(key))short.add(key);
    }catch(error){failed.push(`${bom.name} (${(error as Error).message})`);}
  }
  if(failed.length&&failed.length===boms.length)throw Error('Não consegui ler: '+failed.join('; '));
  // As linhas que o robô pode resolver vão primeiro, caso passe do limite.
  items.sort((a,b)=>Number(!!a.block)-Number(!!b.block));
  return {items:items.slice(0,EXTRA_MAX_ITEMS),short:[...short],failed,left:Math.max(0,items.length-EXTRA_MAX_ITEMS)};
}
