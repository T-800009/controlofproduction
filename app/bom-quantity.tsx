import {useEffect,useRef,useState} from 'react';
import {Pencil} from 'lucide-react';
import {Dialog,DialogContent,DialogHeader,DialogTitle,DialogDescription} from '@/components/ui/dialog';
import {number,type Dataset,type Row} from '@/lib/materials';
import {requestJson} from '@/lib/api';
import {validBomQuantity,validBomDescription,type BomQuantityPreview} from '@/lib/bom-quantity';
import {toast} from 'sonner';

const fmt=(value:number|null)=>value===null?'—':value.toLocaleString('pt-BR',{maximumFractionDigits:9});
export default function BomQuantityDialog({data,row,onClose,onSaved}:{data:Dataset;row:Row;onClose:()=>void;onSaved:(data:Dataset)=>Promise<void>|void}){
 const [preview,setPreview]=useState<BomQuantityPreview|null>(null),[quantity,setQuantity]=useState(''),[description,setDescription]=useState(''),[scope,setScope]=useState<'op'|'bom'>('op'),[reason,setReason]=useState('');
 const [loading,setLoading]=useState(true),[saving,setSaving]=useState(false),[error,setError]=useState(''),[reload,setReload]=useState(0);
 const writing=useRef(false);
 useEffect(()=>{
  let alive=true;setLoading(true);setError('');setPreview(null);
  requestJson('/api/bom-quantity?'+new URLSearchParams({id:data.id,material:String(row.material),unit:String(row.unit),op:String(row.op)})).then(payload=>{
   if(!alive)return;
   const result:BomQuantityPreview=payload.preview;
   if(!payload.canEdit||result?.id!==data.id||result.op!==String(row.op))throw Error('Não foi possível abrir a quantidade para edição. Atualize a página.');
   setPreview(result);setQuantity(result.quantity===null?'':String(result.quantity));setDescription(result.description||'');
  }).catch(error=>{if(alive)setError((error as Error).message);}).finally(()=>{if(alive)setLoading(false);});
  return()=>{alive=false;};
 },[data.id,row.material,row.unit,row.op,reload]);
 async function save(){
  if(!preview||writing.current)return;
  const amount=number(quantity);
  const descriptionChanged=description.trim()!==(preview.description||'');
  const saveQuantity=amount!==preview.quantity||!descriptionChanged;
  if(saveQuantity&&!validBomQuantity(amount)){setError('Informe uma quantidade válida, igual ou maior que zero.');return;}
  if(descriptionChanged&&!validBomDescription(description)){setError('Informe uma descrição com até 240 caracteres.');return;}
  writing.current=true;setSaving(true);setError('');
  try{
   const result=await requestJson('/api/bom-quantity?id='+encodeURIComponent(data.id),{id:data.id,version:preview.version,updatedAt:preview.updatedAt,material:preview.material,unit:preview.unit,op:preview.op,...(saveQuantity?{quantity:amount}:{}),...(descriptionChanged?{description:description.trim()}:{}),scope,reason:reason.trim()});
   await onSaved(result.data);
   toast.success(result.changedOps?.length?`Correção salva em ${result.changedOps.length.toLocaleString('pt-BR')} OP(s).`:'Os valores informados já estão salvos.');
   onClose();
  }catch(error){setError((error as Error).message);if((error as {code?:string}).code==='BOM_QUANTITY_STALE')setPreview(null);}
  finally{writing.current=false;setSaving(false);}
 }
 return <Dialog open onOpenChange={open=>{if(!open&&!saving)onClose();}}><DialogContent className="bom-quantity-dialog" showCloseButton={!saving} onEscapeKeyDown={event=>{if(saving)event.preventDefault();}} onPointerDownOutside={event=>{if(saving)event.preventDefault();}}>
  <DialogHeader><DialogTitle>Editar material da BOM</DialogTitle><DialogDescription>Corrija a descrição e a quantidade prevista do material nesta BOM.</DialogDescription></DialogHeader>
  <div className="bom-quantity-context" translate="no"><b>{data.name} · {data.revision}</b><span>OP {row.op} · {row.material}</span><small>{preview?.description??row.description}</small></div>
  {loading&&<p role="status">Consultando a quantidade salva…</p>}
  {error&&<div className="import-error" role="alert">{error}</div>}
  {!loading&&!preview&&<button type="button" className="bom-quantity-reload" onClick={()=>setReload(value=>value+1)}>Conferir valores atualizados</button>}
  {preview&&<form id="bom-quantity-form" onSubmit={event=>{event.preventDefault();void save();}}>
   <label>Nova descrição<textarea aria-label="Nova descrição do material" translate="no" value={description} maxLength={240} rows={2} disabled={saving} onChange={event=>setDescription(event.target.value)}/><small>Até 240 caracteres. Você pode corrigir só a descrição.</small></label>
   <div className="bom-quantity-values"><div><small>Quantidade atual nesta OP</small><b translate="no">{fmt(preview.quantity)} {preview.unit}</b></div><div><small>Quantidade original da BOM</small><b translate="no">{fmt(preview.original)} {preview.unit}</b></div></div>
   <label>Nova quantidade<input autoFocus aria-label="Nova quantidade da BOM" value={quantity} inputMode="decimal" disabled={saving} onChange={event=>setQuantity(event.target.value)}/><small translate="no">{preview.unit} / OP</small></label>
   <fieldset disabled={saving}><legend>Aplicar a correção</legend><label><input type="radio" name="quantity-scope" checked={scope==='op'} onChange={()=>setScope('op')} value="op"/><span>Somente esta OP <b translate="no">{preview.op}</b></span></label><label><input type="radio" name="quantity-scope" checked={scope==='bom'} onChange={()=>setScope('bom')} value="bom"/><span>Todas as OPs desta BOM <b>({preview.ops.length})</b></span></label></fieldset>
   <label>Motivo da correção (opcional)<textarea aria-label="Motivo da correção" value={reason} maxLength={500} rows={2} disabled={saving} onChange={event=>setReason(event.target.value)} placeholder="Ex.: descrição ou quantidade corrigida pela Lídia"/></label>
   <p className="bom-quantity-note">A correção fica registrada no histórico. O consumo da MB51 continua vindo dos lançamentos SAP.</p>
   {scope==='bom'&&<div className="bom-quantity-confirm" role="status">Os campos alterados serão aplicados às {preview.ops.length} OP(s) em que este material existe nesta BOM.</div>}
   {preview.history.length>0&&<details className="bom-quantity-history"><summary>Histórico de correções ({preview.history.length})</summary><ol>{preview.history.map(change=><li key={change.id}><b translate="no">{new Date(change.at).toLocaleString('pt-BR',{timeZone:'America/Sao_Paulo'})}{typeof change.quantity==='number'&&<> · {fmt(change.quantity)} {change.unit}</>}</b><span>{change.ops.length} OP(s) · administrador</span>{change.previous.map(before=><div key={before.op}><small translate="no">OP {before.op}{typeof change.quantity==='number'&&<>: {fmt(before.quantity)} → {fmt(change.quantity)} {change.unit}</>}</small>{change.description!==undefined&&<p translate="no">{before.description||'—'} → {change.description}</p>}</div>)}{change.reason&&<p translate="no">{change.reason}</p>}</li>)}</ol></details>}
  </form>}
  <div className="dialog-actions"><button type="button" disabled={saving} onClick={onClose}>Cancelar</button>{preview&&<button type="submit" form="bom-quantity-form" className="primary bom-quantity-save" disabled={saving||(!quantity.trim()&&description.trim()===(preview.description||''))}><Pencil size={15}/>{saving?'Salvando…':'Salvar alterações'}</button>}</div>
 </DialogContent></Dialog>;
}
