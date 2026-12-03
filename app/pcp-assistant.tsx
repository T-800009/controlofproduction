import {useEffect,useRef,useState,type FormEvent} from 'react';
import {ArrowUpRight,BookOpen,Check,ChevronRight,CircleHelp,MessageCircle,Send,Sparkles,X} from 'lucide-react';
import {Dialog,DialogClose,DialogContent,DialogDescription,DialogTitle,DialogTrigger} from '@/components/ui/dialog';
import {requestJson} from '@/lib/api';
import {readPcpMigos} from '@/lib/automatic-worker-client';
import {pcpOperation,scrapReminderLink,validPcpOrder,type PcpMigos,type ReminderPreview} from '@/lib/pcp-operations';
import {PCP_GUIDES,PCP_HELP_EVENT,PCP_SCREENS,PCP_SUGGESTIONS,isPcpGuide,openPcpGuide,type PcpAnswer,type PcpGuideId,type PcpScreen} from '@/lib/pcp-assistant';
import './pcp-assistant.css';

const ENDPOINT='/api/pcp-assistant';
type Operation={kind:'migos';data?:PcpMigos}|{kind:'assinaturas';data:ReminderPreview}|{kind:'atualizar';message:string};
type Turn={id:number;question:string;screen:PcpScreen;order?:string;requested?:PcpGuideId;answer?:PcpAnswer;operation?:Operation;error?:string};

export function PcpHelpButton({guide}:{guide:PcpGuideId}){
 return <button type="button" className="pcp-help-button" onClick={()=>openPcpGuide(guide)}>
  <CircleHelp size={15} aria-hidden="true"/>Ver ajuda
 </button>;
}

function guideDestination(id:PcpGuideId,question:string,screen:PcpScreen){
 if(id!=='mb52')return PCP_GUIDES[id].screen;
 const depot=question.match(/\b(?:7000|7001|2000|1500)\b/)?.[0] as PcpScreen|undefined;
 return depot||(['7000','7001','2000','1500'].includes(screen)?screen:'7000');
}

function MigoReply({data}:{data:PcpMigos}){
 const [limit,setLimit]=useState(8),[copied,setCopied]=useState('');
 const documents=data.documents;
 async function copy(){
  try{
   await navigator.clipboard.writeText(documents.map(doc=>doc.number+(doc.year?' / '+doc.year:'')).join('\n'));
   setCopied('MIGOs copiados');
  }catch{setCopied('Selecione os números para copiar.');}
 }
 return <article className="pcp-assistant-guide">
  <small>{data.source} · {new Date(data.readAt).toLocaleString('pt-BR')}</small>
  <h3>{documents.length} {documents.length===1?'MIGO identificado':'MIGOs identificados'} na OP <span translate="no">{data.op}</span></h3>
  {documents.length>0?<ul className="pcp-assistant-results">{documents.slice(0,limit).map(doc=>
   <li key={doc.number+'/'+doc.year}><b translate="no">{doc.number}{doc.year?' / '+doc.year:''}</b>
    <span>{doc.movements.join(' / ')} · {doc.items} {doc.items===1?'item':'itens'}{doc.date?' · '+doc.date:''}</span></li>
  )}</ul>:<p>{data.covered?'A OP aparece na extração consultada. Nenhum documento foi identificado nessa leitura.':'A OP não consta na extração consultada. Confira o recorte da MB51.'}</p>}
  {(data.needsReview||data.unidentified>0)&&<p className="pcp-assistant-check">Há lançamentos que exigem conferência na MB51{data.unidentified?' · '+data.unidentified+' sem número de documento':''}.</p>}
  {documents.length>0&&<div className="pcp-assistant-actions">
   {documents.length>limit&&<button type="button" onClick={()=>setLimit(limit+20)}>Ver mais documentos</button>}
   <button type="button" onClick={()=>void copy()}>Copiar lista de MIGOs</button><span role="status">{copied}</span>
  </div>}
 </article>;
}

function OperationReply({operation,canOpenSap,onOpenSap}:{operation:Operation;canOpenSap:boolean;onOpenSap:()=>void}){
 if(operation.kind==='migos')return operation.data?<MigoReply data={operation.data}/>:<p className="pcp-assistant-welcome">Selecione uma OP no BOM × OP ou no Check BOMs, ou escreva o número completo na pergunta.</p>;
 if(operation.kind==='atualizar')return <article className="pcp-assistant-guide"><h3>Atualização SAP</h3><p>{operation.message}</p>
  {canOpenSap&&<div className="pcp-assistant-actions"><button type="button" onClick={onOpenSap}>Abrir Atualizar saldos<ArrowUpRight size={13}/></button></div>}
 </article>;
 const {total,items,configured}=operation.data;
 return <article className="pcp-assistant-guide">
  <small>Scrap Form · situação atual</small><h3>{total} {total===1?'formulário em assinatura':'formulários em assinatura'}</h3>
  {items.length>0?<ul className="pcp-assistant-results">{items.map(item=><li key={item.id}>
   <a href={scrapReminderLink(item.id)}>{item.number}</a>
   <span>{item.name} · {item.stage}{item.review?' · Conferir assinatura':item.delivery==='accepted'?' · E-mail encaminhado':item.delivery?' · Envio a conferir':configured&&!item.contactConfirmed?' · E-mail a confirmar':''}</span>
  </li>)}</ul>:<p>Nenhum formulário emitido com etapa pendente de assinatura.</p>}
  {total>items.length&&<p className="pcp-assistant-check">Primeiros {items.length} resultados. A lista completa fica no Scrap Form.</p>}
  <p className="pcp-assistant-check">{configured?'A rotina usa os contatos confirmados e a agenda configurada.':'O envio automático aguarda a configuração do remetente, dos contatos e da agenda.'}</p>
 </article>;
}

export function PcpAssistant({screen,selectedOp,canOpenSap,onNavigate}:{screen:PcpScreen;selectedOp?:string;canOpenSap:boolean;onNavigate:(screen:PcpScreen)=>void}){
 const [open,setOpen]=useState(false),[draft,setDraft]=useState(''),[turns,setTurns]=useState<Turn[]>([]);
 const [busy,setBusy]=useState(false),[confirming,setConfirming]=useState<PcpGuideId|null>(null),[feedback,setFeedback]=useState('');
 const sequence=useRef(0),inFlight=useRef(false),previous=useRef<PcpGuideId>(undefined);
 const transcript=useRef<HTMLDivElement>(null),heading=useRef<HTMLHeadingElement>(null),focusReturn=useRef<HTMLElement|null>(null);

 async function ask(question:string,requested?:PcpGuideId,context=screen,order=selectedOp){
  if(inFlight.current||!question.trim())return;
  const id=++sequence.current;
  inFlight.current=true;setBusy(true);setFeedback('');
  setTurns(list=>[...list.slice(-15),{id,question,screen:context,order,requested}]);
  try{
   const command=requested?null:pcpOperation(question,order);
   if(command){
    let operation:Operation;
    if(command.kind==='migos')operation={kind:'migos',data:command.op?await readPcpMigos(command.op):undefined};
    else if(command.kind==='assinaturas')operation={kind:'assinaturas',data:await requestJson('/api/pcp-reminders')};
    else if(canOpenSap){
     await requestJson('/api/stock-updater',{action:'start-all'});
     operation={kind:'atualizar',message:'MB51 e MB52 entraram na fila do conector. Acompanhe o andamento em Atualizar saldos.'};
    }else operation={kind:'atualizar',message:'Entre como administrador para pedir a atualização pelo conector SAP.'};
    setTurns(list=>list.map(turn=>turn.id===id?{...turn,operation}:turn));
    return;
   }
   const answer:PcpAnswer=await requestJson(ENDPOINT,{question,guide:requested,screen:context,previous:previous.current});
   if(isPcpGuide(answer.guide))previous.current=answer.guide;
   setTurns(list=>list.map(turn=>turn.id===id?{...turn,answer}:turn));
  }catch(error){
   setTurns(list=>list.map(turn=>turn.id===id?{...turn,error:(error as Error).message}:turn));
  }finally{inFlight.current=false;setBusy(false);}
 }

 function changeOpen(next:boolean){
  if(next&&!open&&document.activeElement instanceof HTMLElement)focusReturn.current=document.activeElement;
  setOpen(next);
 }
 useEffect(()=>{
  const handle=(event:Event)=>{
   const guide=(event as CustomEvent<unknown>).detail;
   if(!isPcpGuide(guide))return;
   changeOpen(true);
   void ask(PCP_GUIDES[guide].title,guide);
  };
  window.addEventListener(PCP_HELP_EVENT,handle);
  return ()=>window.removeEventListener(PCP_HELP_EVENT,handle);
 },[screen,open,selectedOp,canOpenSap]);
 useEffect(()=>{if(transcript.current)transcript.current.scrollTop=transcript.current.scrollHeight;},[turns,open,feedback]);

 async function remember(guide:PcpGuideId){
  if(confirming)return;
  setConfirming(guide);setFeedback('');
  try{
   await requestJson(ENDPOINT,{confirm:guide});
   setTurns(list=>list.map(turn=>turn.answer?.guide===guide?{...turn,answer:{...turn.answer,confirmed:true}}:turn));
   setFeedback('Orientação confirmada para as próximas consultas.');
  }catch(error){setFeedback((error as Error).message);}
  finally{setConfirming(null);}
 }

 function submit(event:FormEvent<HTMLFormElement>){
  event.preventDefault();
  const question=draft.trim();
  if(!question||inFlight.current)return;
  setDraft('');
  void ask(question);
 }

 return <Dialog open={open} onOpenChange={changeOpen}>
  <DialogTrigger asChild><button type="button" className="pcp-assistant-launcher">
   <MessageCircle size={21} aria-hidden="true"/><span>Assistente PCP</span>
  </button></DialogTrigger>
  <DialogContent className="pcp-assistant-panel translate-x-0 translate-y-0" showCloseButton={false} lang="pt-BR"
   onOpenAutoFocus={event=>{event.preventDefault();heading.current?.focus();}}
   onCloseAutoFocus={event=>{if(focusReturn.current?.isConnected){event.preventDefault();focusReturn.current.focus();}}}>
   <header className="pcp-assistant-head">
    <span className="pcp-assistant-mark"><Sparkles size={22} aria-hidden="true"/></span>
    <div><DialogTitle ref={heading} tabIndex={-1}>Assistente PCP</DialogTitle>
    <DialogDescription>Ajuda do Controle de Produção</DialogDescription></div>
    <DialogClose asChild><button type="button" className="pcp-assistant-close" aria-label="Fechar Assistente PCP"><X size={20}/></button></DialogClose>
   </header>
   <div className="pcp-assistant-context"><BookOpen size={14} aria-hidden="true"/><span>Tela atual</span><b>{PCP_SCREENS[screen]}</b></div>
   <div className="pcp-assistant-log" ref={transcript} role="log" aria-label="Conversa com o Assistente PCP">
    {!turns.length&&<div className="pcp-assistant-welcome">
     <b>Em que etapa você travou?</b>
     <p>Digite uma dúvida ou escolha uma orientação da tela em que você está.</p>
    </div>}
    {turns.map(turn=>{
     const id=turn.answer?.guide;
     const guide=id?PCP_GUIDES[id]:null;
     const destination=id?guideDestination(id,turn.question,turn.screen):null;
     const canNavigate=destination&&destination!==screen&&(destination!=='atualizar-saldos'||canOpenSap);
     return <div className="pcp-assistant-turn" key={turn.id}>
      <p className="pcp-assistant-user">{turn.question}</p>
      <div className="pcp-assistant-reply">
       {turn.operation?<OperationReply operation={turn.operation} canOpenSap={canOpenSap} onOpenSap={()=>{onNavigate('atualizar-saldos');setOpen(false);}}/>:
        guide&&id?<article className="pcp-assistant-guide">
        <small>{turn.answer?.interpreted?'Guia encontrado pela IA':'Guia do portal'}</small>
        <h3>{guide.title}</h3>
        <ol>{guide.steps.map(step=><li key={step}>{step}</li>)}</ol>
        <p className="pcp-assistant-check">{guide.check}</p>
        <div className="pcp-assistant-actions">
         {canNavigate&&<button type="button" onClick={()=>{onNavigate(destination);setOpen(false);}}>Abrir {PCP_SCREENS[destination]}<ArrowUpRight size={13}/></button>}
         {turn.answer?.confirmed?<span className="pcp-assistant-confirmed"><Check size={14}/>Orientação confirmada</span>:
          turn.answer?.canRemember&&<button type="button" disabled={confirming!==null} onClick={()=>void remember(id)}><Check size={14}/>Resolveu para mim</button>}
        </div>
       </article>:turn.error?<div className="pcp-assistant-guide">
        <p>{turn.error}</p>{pcpOperation(turn.question,turn.order)?.kind!=='atualizar'&&<button type="button" className="pcp-help-button" disabled={busy} onClick={()=>void ask(turn.question,turn.requested,turn.screen,turn.order)}>Tentar novamente</button>}
       </div>:turn.answer?<p className="pcp-assistant-welcome">Qual parte da tarefa você quer conferir? Diga, por exemplo, o relatório SAP ou o nome da etapa. As sugestões abaixo também ajudam a começar.</p>:
        <p className="pcp-assistant-welcome" role="status">Buscando a orientação…</p>}
      </div>
     </div>;
    })}
    {feedback&&<p className="pcp-assistant-feedback" role="status">{feedback}</p>}
   </div>
   <div className="pcp-assistant-quick" role="group" aria-label="Sugestões para esta tela">
    {validPcpOrder(selectedOp)&&<button type="button" disabled={busy} onClick={()=>void ask('Quais são os MIGOs desta OP?')}>
     <span>MIGOs da OP selecionada</span><ChevronRight size={14} aria-hidden="true"/>
    </button>}
    {screen==='baixas'&&<button type="button" disabled={busy} onClick={()=>void ask('Quem falta assinar os scraps?')}>
     <span>Assinaturas pendentes</span><ChevronRight size={14} aria-hidden="true"/>
    </button>}
    {PCP_SUGGESTIONS[screen].map(id=><button type="button" key={id} disabled={busy} onClick={()=>void ask(PCP_GUIDES[id].title,id)}>
     <span>{PCP_GUIDES[id].title}</span><ChevronRight size={14} aria-hidden="true"/>
    </button>)}
   </div>
   <form className="pcp-assistant-form" onSubmit={submit}>
    <label htmlFor="pcp-assistant-input" className="sr-only">Sua dúvida de PCP</label>
    <input id="pcp-assistant-input" aria-describedby="pcp-assistant-privacy" autoComplete="off" maxLength={450}
     placeholder="Escreva sua dúvida…" value={draft} onChange={e=>setDraft(e.target.value)}/>
    <button type="submit" disabled={busy||!draft.trim()}><Send size={16} aria-hidden="true"/><span>Enviar</span></button>
    <small id="pcp-assistant-privacy">Use a OP para consultar MIGOs. Evite incluir senhas, VINs ou dados de clientes.</small>
   </form>
  </DialogContent>
 </Dialog>;
}
