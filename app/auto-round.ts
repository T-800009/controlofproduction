import {useEffect} from 'react';
import {toast} from 'sonner';
import {requestJson} from '@/lib/api';
import {autoStatuses,sapReadAt,unprovenOrders,type AutoStatus} from '@/lib/op-auto-status';
import type {OpStatuses} from '@/lib/op-status';

const ENDPOINT='/api/stock-updater',POLL_MS=30_000;
type Taken={mail:boolean;posted:string[];to:string[];cc:string[];boms:{dataset:string;name:string;sent:boolean}[];/** Estorno automático ligado: BOMs para procurar consumo extra. */extra?:{dataset:string;name:string}[]};

/** Grava a situação que os dados provam; o servidor recusa o que a equipe desfez. */
export async function saveAutoStatuses(dataset:string,auto:AutoStatus[],proof:{check?:string[];readAt?:string;fileAt?:string}={}){
  return requestJson('/api/op-status?id='+encodeURIComponent(dataset),{id:dataset,auto,...proof}) as Promise<{statuses:OpStatuses;revision:number;applied:AutoStatus[]}>;
}
/** Confere uma BOM com os dados que o site tem agora e grava a situação que eles provam. */
export async function checkOrders(dataset:string){
  const [send,{lineBoms}]=await Promise.all([import('./grafico-send'),import('@/lib/line-orders')]),sources=await send.loadGraficoSources(dataset);
  const line=sources.control&&sources.coois?lineBoms([sources.data],sources.control.rows,sources.coois)[0]:null;
  // Sem saber o que tem OK manual, uma OP pareceria incompleta: nesta rodada a cor dela não muda.
  const checks=await requestJson('/api/checks?id='+encodeURIComponent(dataset)).then((body:{checks?:Record<string,boolean>})=>body.checks||{},()=>null);
  const input=checks&&{rows:sources.rows,ops:sources.ops,statuses:sources.statuses,checks},changes=input?autoStatuses({...input,line}):[],check=input?unprovenOrders(input):[];
  if(!changes.length&&!check.length)return {sources,checks,applied:[] as AutoStatus[]};
  const {statuses,applied}=await saveAutoStatuses(dataset,changes,{check,...sapReadAt(sources.data)});
  sources.statuses=statuses;
  return {sources,checks,applied};
}
/**
 * Fim da rodada do robô (MIGO, MB51 e depósitos): atualiza a situação das OPs de cada BOM
 * e, uma vez por dia, monta o e-mail já com a situação nova. As leituras são as da aba GRÁFICO, feitas do zero.
 */
export async function finishRound(id:string,tab:string){
  const send=await import('./grafico-send');
  const claim=()=>requestJson(ENDPOINT,{action:'round-claim',id,tab}) as Promise<Taken>;
  const taken=await claim(),posted=new Set(taken.posted);
  const saved=send.savedPeople(),people=saved.to?saved:{to:taken.to.join('; '),cc:taken.cc.join('; ')},{sender}=send.readPeople();
  const failed:string[]=[],unread:string[]=[],empty:string[]=[],finished:string[]=[],recheck:string[]=[];let sent=0,waiting=0,complete=0,touched=Date.now();
  send.freshSources();
  for(const bom of taken.boms){
    let step=unread;
    try{
      if(Date.now()-touched>90_000){await claim();touched=Date.now();}
      const {sources,applied}=await checkOrders(bom.dataset);
      for(const change of applied)if(change.status==='complete')complete++;else waiting++;
      const marked=(status:string)=>sources.ops.some(op=>sources.statuses[op]?.status===status),wanted=taken.mail&&!bom.sent;
      // Concluída pela equipe e em aberto na MB51: pode ser só leitura antiga, então o robô relê na próxima rodada.
      if(marked('waiting')||sources.ops.some(op=>sources.statuses[op]?.status==='complete'&&posted.has(op)))recheck.push(...send.divergentOrders(sources));
      if(!wanted)continue;
      // Em produção, mas sem OP marcada: não há o que mostrar, e a tela diz qual BOM ficou sem e-mail.
      if(!marked('waiting')&&!marked('complete')){empty.push(bom.name);continue;}
      // Tudo concluído, já com a situação desta rodada: não precisa mais de e-mail.
      if(sources.ops.length&&sources.ops.every(op=>sources.statuses[op]?.status==='complete')){finished.push(bom.name);continue;}
      step=failed;
      const mail=await send.graficoParcel(sources,sender);
      await requestJson(ENDPOINT,{action:'email-queue',id,tab,dataset:bom.dataset,subject:mail.subject,html:mail.html,files:mail.files,...people},120_000);
      touched=Date.now();sent++;
    }catch(error){
      const text=`${bom.name} (${(error as Error).message})`;
      step.push(text);
      // BOM que não abriu também ficou sem o e-mail do dia.
      if(step===unread&&taken.mail&&!bom.sent)failed.push(text);
    }
  }
  if(taken.extra?.length){
    try{
      await claim();
      const {scanExtra}=await import('@/lib/extra-scan'),scan=await scanExtra(taken.extra);
      unread.push(...scan.failed.map(text=>'Consumo extra: '+text));
      await requestJson(ENDPOINT,{action:'extra-start',id,tab,items:scan.items,short:scan.short});
    }catch(error){unread.push(`Consumo extra (${(error as Error).message})`);}
  }
  await requestJson(ENDPOINT,{action:'round-done',id,tab,failed,unread,empty,finished,recheck,waiting,complete});
  return {sent,failed,waiting,complete};
}

/** A tela pediu os e-mails que faltam: a rodada começa já, sem esperar a próxima leitura. */
export const ROUND_EVENT='wbyd:rodada';
/** Enquanto o portal estiver aberto como ADM, qualquer aba dele atende o fim da rodada do robô. */
export function useAutoRound(enabled:boolean){
  useEffect(()=>{
    if(!enabled)return;
    const tab=crypto.randomUUID();let alive=true,busy=false,timer:ReturnType<typeof setTimeout>|undefined;
    async function poll(){
      let delay=POLL_MS;busy=true;
      try{
        const {request}=await requestJson(ENDPOINT+'?report=ROUND') as {request:{id:string;claimed:boolean}|null};
        if(alive&&request&&!request.claimed){
          const {sent,failed,waiting,complete}=await finishRound(request.id,tab);
          if(waiting+complete)toast.success(`Situação das OPs atualizada: ${[waiting&&`${waiting} em Aguardando Warehouse`,complete&&`${complete} ${complete===1?'concluída':'concluídas'}`].filter(Boolean).join(' e ')}.`);
          if(sent)toast.success(sent===1?'1 e-mail do BOM × OP entregue ao Outlook.':`${sent} e-mails do BOM × OP entregues ao Outlook.`);
          if(failed.length)toast.error('E-mail do BOM × OP não montado: '+failed.join('; '));
        }
      }catch{delay=POLL_MS*2;/* Outra aba pegou a rodada, ou a rede caiu: a próxima leitura resolve. */}
      busy=false;
      if(alive)timer=setTimeout(()=>void poll(),delay);
    }
    const now=()=>{if(busy)return;if(timer)clearTimeout(timer);void poll();};
    timer=setTimeout(()=>void poll(),4_000);
    window.addEventListener(ROUND_EVENT,now);
    return()=>{alive=false;window.removeEventListener(ROUND_EVENT,now);if(timer)clearTimeout(timer);};
  },[enabled]);
}
