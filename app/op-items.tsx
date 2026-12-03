import {useRef,useState} from 'react';
import {Check,Plus,Search} from 'lucide-react';
import {Dialog,DialogContent,DialogHeader,DialogTitle,DialogDescription} from '@/components/ui/dialog';
import {requestJson} from '@/lib/api';
import {number,type Dataset} from '@/lib/materials';
import {validOpItemMaterial,type OpItemPreview} from '@/lib/op-items';
import {toast} from 'sonner';

export default function OpItemDialog({data,currentOp,onClose,onSaved}:{data:Dataset;currentOp:string;onClose:()=>void;onSaved:(data:Dataset)=>Promise<void>|void}){
 const [material,setMaterial]=useState(''),[description,setDescription]=useState(''),[quantity,setQuantity]=useState('1'),[unit,setUnit]=useState('PCS'),[classification,setClassification]=useState('C');
 const [preview,setPreview]=useState<OpItemPreview|null>(null),[selected,setSelected]=useState<string[]>([]),[error,setError]=useState(''),[info,setInfo]=useState('');
 const [checking,setChecking]=useState(false),[saving,setSaving]=useState(false);
 const sequence=useRef(0),writing=useRef(false),reading=useRef(false);
 const busy=checking||saving;
 function changeMaterial(value:string){
  sequence.current++;setMaterial(value);setPreview(null);setSelected([]);setError('');setInfo('');
  setDescription('');setQuantity('1');setUnit('PCS');setClassification('C');
 }
 async function verify(){
  if(reading.current||writing.current)return;
  if(!validOpItemMaterial(material)){setError('Informe um código de material válido, com até 60 caracteres.');return;}
  const request=++sequence.current;reading.current=true;setChecking(true);setError('');setInfo('');setPreview(null);setSelected([]);
  try{
   const payload=await requestJson('/api/op-items?'+new URLSearchParams({id:data.id,material:material.trim()}));
   if(request!==sequence.current)return;
   const result:OpItemPreview=payload.preview;
   if(result?.id!==data.id||!Array.isArray(result.presentOps)||!Array.isArray(result.missingOps))throw Error('Não foi possível verificar as OPs. Tente novamente.');
   setPreview(result);setMaterial(result.material);
   setSelected(result.missingOps.includes(currentOp)?[currentOp]:[]);
   if(result.reference){setDescription(result.reference.description);setUnit(result.reference.unit||'PCS');setClassification(result.reference.classification||'C');setQuantity(String(result.reference.quantity||1));}
  }catch(error){if(request===sequence.current)setError((error as Error).message);}
  finally{reading.current=false;if(request===sequence.current)setChecking(false);}
 }
 async function add(){
  if(!preview||writing.current||reading.current)return;
  const amount=number(quantity);
  if(!selected.length){setError('Selecione pelo menos uma OP em que o material ainda não existe.');return;}
  if(amount===null||amount<=0){setError('Informe uma quantidade por OP maior que zero.');return;}
  if(!description.trim()||!unit.trim()){setError('Preencha a descrição e a unidade do material.');return;}
  writing.current=true;setSaving(true);setError('');setInfo('');
  try{
   const result=await requestJson('/api/op-items?id='+encodeURIComponent(data.id),{id:data.id,version:preview.version,updatedAt:preview.updatedAt,material:preview.material,description:description.trim(),quantity:amount,unit:unit.trim(),classification,ops:selected});
   if(!result.addedOps?.length){setPreview(result.preview);setSelected([]);setInfo('O material já existe nas OPs selecionadas. Verifique a lista atualizada.');return;}
   await onSaved(result.data);
   toast.success(`Material ${preview.material} adicionado a ${result.addedOps.length.toLocaleString('pt-BR')} OP(s).`);
   onClose();
  }catch(error){
   setError((error as Error).message);
   if((error as {code?:string}).code==='OP_ITEMS_STALE'){setPreview(null);setSelected([]);}
  }finally{writing.current=false;setSaving(false);}
 }
 const allSelected=!!preview?.missingOps.length&&selected.length===preview.missingOps.length;
 return <Dialog open onOpenChange={open=>{if(!open&&!busy)onClose();}}><DialogContent className="op-item-dialog" showCloseButton={!busy} onEscapeKeyDown={event=>{if(busy)event.preventDefault();}} onPointerDownOutside={event=>{if(busy)event.preventDefault();}}>
  <DialogHeader><DialogTitle>Adicionar item às OPs</DialogTitle><DialogDescription>Verifique onde o material já existe e confirme a inclusão somente nas OPs desejadas desta BOM.</DialogDescription></DialogHeader>
  <div className="op-item-bom" translate="no"><b>{data.name}</b><span>{data.revision}</span></div>
  <form className="op-item-lookup" onSubmit={event=>{event.preventDefault();void verify();}}>
   <label>Material / Part Number<input autoFocus aria-label="Material a adicionar" value={material} maxLength={60} onChange={event=>changeMaterial(event.target.value)} disabled={busy} placeholder="Informe o código SAP" autoComplete="off"/></label>
   <button className="op-item-verify" type="submit" disabled={busy}><Search size={16}/>{checking?'Verificando…':'Verificar OPs'}</button>
  </form>
  {error&&<div className="import-error" role="alert">{error}</div>}
  {info&&<div className="op-item-info" role="status">{info}</div>}
  {preview&&<>
   <div className="op-item-result" aria-live="polite">
    <section className="op-item-present"><h3><Check size={16}/>Já existe nas OPs <b>{preview.presentOps.length}</b></h3>{preview.presentOps.length?<div className="op-item-chips" translate="no">{preview.presentOps.map(op=><span key={op}>OP {op}</span>)}</div>:<p>Este material ainda não existe em nenhuma OP desta BOM.</p>}</section>
    <section className="op-item-missing"><div className="op-item-list-head"><h3><Plus size={16}/>Não existe nas OPs <b>{preview.missingOps.length}</b></h3>{preview.missingOps.length>0&&<button type="button" className="text-button" disabled={busy} onClick={()=>setSelected(allSelected?[]:[...preview.missingOps])}>{allSelected?'Limpar seleção':'Selecionar todas as ausentes'}</button>}</div>
     {preview.missingOps.length?<div className="op-item-orders">{preview.missingOps.map(op=><label key={op}><input type="checkbox" aria-label={`Adicionar à OP ${op}`} disabled={busy} checked={selected.includes(op)} onChange={event=>setSelected(previous=>event.target.checked?[...previous,op]:previous.filter(value=>value!==op))}/><span translate="no">OP {op}</span></label>)}</div>:<p>O material já existe em todas as OPs desta BOM.</p>}
    </section>
   </div>
   {preview.missingOps.length>0&&<div className="op-item-fields">
    <label className="op-item-description">Descrição<input aria-label="Descrição do item a adicionar" value={description} maxLength={240} onChange={event=>setDescription(event.target.value)} disabled={busy}/></label>
    <label>Quantidade por OP<input aria-label="Quantidade por OP" value={quantity} inputMode="decimal" onChange={event=>setQuantity(event.target.value)} disabled={busy}/></label>
    <label>Unidade<input aria-label="Unidade do item a adicionar" value={unit} maxLength={12} onChange={event=>setUnit(event.target.value.toUpperCase())} disabled={busy||!!preview.reference?.unit}/></label>
    <label>Classe<select aria-label="Classe do item a adicionar" value={classification} onChange={event=>setClassification(event.target.value)} disabled={busy}><option value="A">A</option><option value="B">B</option><option value="C">C</option></select></label>
   </div>}
   {selected.length>0&&<div className="op-item-confirm" role="status"><b>Deseja adicionar o material às OPs selecionadas?</b><p translate="no">{preview.material} · {quantity} {unit}/OP · {selected.length} OP(s)</p></div>}
  </>}
  <div className="dialog-actions"><button type="button" disabled={busy} onClick={onClose}>Cancelar</button>{preview&&preview.missingOps.length>0&&<button type="button" className="primary op-item-save" disabled={busy||!selected.length||!description.trim()||!unit.trim()} onClick={()=>void add()}><Plus size={16}/>{saving?'Adicionando…':'Adicionar nas OPs selecionadas'}</button>}</div>
 </DialogContent></Dialog>;
}
