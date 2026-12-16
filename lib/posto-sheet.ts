/**
 * Lê a aba "POSTO A POSTO" da planilha do site (Posto a posto unificado):
 * Posto | Uso no posto | SAP | Descrição | Qtd BC10 / posto | Qtd BC22 / posto | UM.
 * O cabeçalho pode estar abaixo de um título; achamos a linha com Posto + SAP.
 */
import type {PostoRow} from './posto-a-posto.ts';

const norm=(value:unknown)=>String(value??'').normalize('NFD').replace(/[̀-ͯ]/g,'').toLowerCase().replace(/[^a-z0-9]/g,'');
const text=(value:unknown)=>String(value??'').trim();
const amount=(value:unknown)=>{const raw=text(value);if(!raw)return '';const n=Number(raw.replace(/\./g,'').replace(',','.'));return Number.isFinite(n)&&n>0?raw:'';};

export function postoSheetRows(grid:unknown[][]):PostoRow[]{
 const limit=Math.min(grid.length,30);
 for(let h=0;h<limit;h++){
  const head=(grid[h]||[]).map(norm);
  const posto=head.findIndex(c=>c==='posto'),material=head.findIndex(c=>['sap','material','partnumber','codigosap','sapno'].includes(c));
  if(posto<0||material<0)continue;
  const use=head.findIndex(c=>c.startsWith('usonoposto')||c==='uso');
  const models=head.map((c,i)=>{const m=c.match(/^qtd(bc\d+)/);return m?{i,model:m[1].toUpperCase()}:null;}).filter(Boolean) as {i:number;model:string}[];
  const rows:PostoRow[]=[];
  for(const line of grid.slice(h+1)){
   const code=text(line?.[material]),station=text(line?.[posto]);
   if(!code||!station)continue;
   const qty=models.map(({i,model})=>{const q=amount(line[i]);return q?`${model} ${q}`:'';}).filter(Boolean).join(' / ');
   const location=[use>=0?text(line[use]):'',qty&&`Qtd ${qty}`].filter(Boolean).join(' · ');
   rows.push({material:code,posto:station,rack:'',location});
  }
  return rows;
 }
 throw Error('A aba POSTO A POSTO precisa ter as colunas Posto e SAP.');
}
