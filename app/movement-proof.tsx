import type {Dataset,Row} from '@/lib/materials';
import {movementKey} from '@/lib/mb51-evidence';
const fmt=(n:number|null|undefined)=>n===null||n===undefined?'—':n.toLocaleString('pt-BR',{maximumFractionDigits:3});
function date(value:string){const parts=value.match(/^Date\((\d{4}),(\d+),(\d+)/);return parts?`${parts[3].padStart(2,'0')}/${String(Number(parts[2])+1).padStart(2,'0')}/${parts[1]}`:value||'Sem data';}
export default function MovementProof({row,data}:{row:Row;data:Dataset}){
 const evidence=data.mb51Evidence?.[movementKey(row.material,row.op)];
 return <details className="movement-proof"><summary>Ver lançamentos e cálculo</summary><div>
  <p><b>Material {row.material} · OP {row.op}</b></p>
  <p>BOM: {data.name} · {data.revision}. Previsto: <b>{fmt(row.required)} {row.unit}</b>.</p>
  {row.requiredSource==='ZPP009'&&<p>Previsão SAP da OP: ZPP009 · BOM QTY. Cadastro preservado: {fmt(row.portalRequired)} {row.unit}. Leitura: {data.sapPlanning?.readAt?date(new Date(data.sapPlanning.readAt).toLocaleString('pt-BR')):'sem data'}.</p>}
  {row.mb51AheadOfZpp&&<p><b>Consumo usado: {fmt(row.consumedWithScrap)} {row.unit} · MB51 · 261 − 262.</b> A ZPP009 colada na planilha mostra {fmt(row.zppConsumed)} {row.unit}: foi extraída antes destes lançamentos. A MB51 tem os documentos com unidade e fecha o que a ZPP009 ainda não mostra. Para as duas baterem, cole a ZPP009 de novo.</p>}
  {row.usesZppActual&&!row.mb51AheadOfZpp&&<p><b>Consumo usado: {fmt(row.consumedWithScrap)} {row.unit} · ZPP009 · Actual input of raw material.</b> A quantidade mantém o sinal do relatório: saída negativa vira consumo; devolução positiva reduz o líquido. A MB51 abaixo é exibida para auditoria e não substitui este valor.</p>}
  {row.sapUnitSource&&<p>Fonte da unidade: {row.sapUnitSource}.</p>}
  {row.sapSourceMismatch&&!row.mb51AheadOfZpp&&<p className="proof-warning">Fontes divergentes: consumo na ZPP009 {fmt(row.zppConsumed??row.consumedWithScrap)}; líquido MB51 {fmt(row.consumed)}. Confira os documentos, estornos e o período das extrações. A divergência permanece registrada.</p>}
  {row.quantityCorrected&&<p>Quantidade corrigida nesta OP. Original da BOM: <b>{fmt(row.originalRequired)} {row.unit}</b>. A correção está registrada no histórico.</p>}
  {evidence?<>
   <p>Saídas 261: <b>{fmt(evidence.issued)}</b> − estornos 262: <b>{fmt(evidence.reversed)}</b> = <b>{evidence.issue?'a conferir':fmt(evidence.net)} {row.unit}</b> na MB51.</p>
   {evidence.issue&&<p className="proof-warning">{evidence.issue}</p>}
   {!evidence.units.length&&<p>A MB51 não informou a unidade básica. A unidade exibida é a da BOM; nenhuma conversão foi feita.</p>}
   {evidence.count>0&&evidence.net===0&&!evidence.issue&&<p className="proof-warning">Os lançamentos desta extração se anulam. Confira se existe novo apontamento ou troca de código no SAP.</p>}
   <ul>{evidence.documents.map((doc,index)=><li key={index}><b>{doc.type==='261'?'Consumo 261':'Estorno 262'} · {fmt(doc.quantity)} {row.unit}</b><span>Documento {doc.document||'não informado'} · item {doc.item||'—'} · {date(doc.date)} · depósito {doc.depot||'—'} · Usuário SAP: {doc.user||'não informado'}</span></li>)}</ul>
   <p>{evidence.count} lançamento(s) único(s) para a chave; {evidence.duplicates} cópia(s) ignorada(s). {evidence.count>evidence.documents.length?`Amostra de ${evidence.documents.length} documentos; a soma inclui todos.`:''}</p>
  </>:<p className="proof-warning">Nenhum lançamento 261/262 deste material nesta OP foi localizado na MB51 consultada. Isso não comprova falta física: confira código, revisão da BOM e período da extração.</p>}
  <p>SCRAP: {row.scrapMessage} Ajuste aplicado: <b>{fmt(row.scrapAdjustment??row.scrapApplied??0)} {row.unit}</b>.</p>
  {data.sapPlanning&&<p>SCRAP e OK da equipe são informações de acompanhamento. {row.mb51AheadOfZpp?'A pendência usa a MB51, que está à frente da ZPP009 colada.':row.usesZppActual?'A pendência usa o consumo informado na ZPP009 desta OP.':'Somente os movimentos 261 e 262 desta MB51 reduzem a pendência SAP.'}</p>}
  <p>Diferença nesta base: máximo(previsto − consumo efetivo, 0) = <b>{fmt(row.pending)} {row.unit}</b>.</p>
  <p>Fonte consultada: {data.updatedAt?new Date(data.updatedAt).toLocaleString('pt-BR'):'sem data confirmada'}. O saldo dos depósitos não altera os lançamentos SAP.</p>
  {data.mb51SourceByOp?.[row.op]&&<p>MB51 desta OP: {data.mb51SourceByOp[row.op].source} · {data.mb51SourceByOp[row.op].readAt?new Date(data.mb51SourceByOp[row.op].readAt).toLocaleString('pt-BR'):'sem leitura'}.</p>}
 </div></details>;
}



