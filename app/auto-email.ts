import {useEffect} from 'react';
import {toast} from 'sonner';
import {requestJson} from '@/lib/api';

const ENDPOINT='/api/stock-updater',POLL_MS=30_000;
type Taken={boms:{dataset:string;name:string}[];signatures:Record<string,string>;to:string[];cc:string[]};
export async function sha256(text:string){return [...new Uint8Array(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(text)))].map(byte=>byte.toString(16).padStart(2,'0')).join('');}

/** Monta e entrega ao robô os e-mails de uma rodada. As leituras são as mesmas da aba GRÁFICO, feitas do zero. */
export async function sendRound(id:string,tab:string){
  const send=await import('./grafico-send');
  const taken=await requestJson(ENDPOINT,{action:'email-claim',id,tab}) as Taken;
  const saved=send.savedPeople(),people=saved.to?saved:{to:taken.to.join('; '),cc:taken.cc.join('; ')},{sender}=send.readPeople();
  const same:string[]=[],failed:string[]=[],recheck:string[]=[];let sent=0,touched=Date.now();
  send.freshSources();
  for(const bom of taken.boms)try{
    if(Date.now()-touched>90_000){await requestJson(ENDPOINT,{action:'email-claim',id,tab});touched=Date.now();}
    const sources=await send.loadGraficoSources(bom.dataset);
    // Concluída pela equipe e em aberto na MB51: pode ser só leitura antiga, então o robô relê na próxima rodada.
    recheck.push(...send.divergentOrders(sources));
    const mail=await send.graficoParcel(sources,sender,{unlessSignature:async text=>await sha256(text)===taken.signatures[bom.dataset]});
    if(!mail){same.push(bom.name);continue;}
    await requestJson(ENDPOINT,{action:'email-queue',id,tab,dataset:bom.dataset,subject:mail.subject,html:mail.html,files:mail.files,signature:await sha256(mail.signature),...people},120_000);
    touched=Date.now();sent++;
  }catch(error){failed.push(`${bom.name} (${(error as Error).message})`);}
  await requestJson(ENDPOINT,{action:'email-done',id,tab,same,failed,recheck});
  return {sent,same,failed};
}

/** Enquanto o portal estiver aberto como ADM, qualquer aba dele atende o fim da rodada do robô. */
export function useAutoEmail(enabled:boolean){
  useEffect(()=>{
    if(!enabled)return;
    const tab=crypto.randomUUID();let alive=true,timer:ReturnType<typeof setTimeout>|undefined;
    async function poll(){
      let delay=POLL_MS;
      try{
        const {request}=await requestJson(ENDPOINT+'?report=EMAIL') as {request:{id:string;claimed:boolean}|null};
        if(alive&&request&&!request.claimed){
          const {sent,failed}=await sendRound(request.id,tab);
          if(sent)toast.success(sent===1?'1 e-mail do BOM × OP entregue ao Outlook.':`${sent} e-mails do BOM × OP entregues ao Outlook.`);
          if(failed.length)toast.error('E-mail do BOM × OP não montado: '+failed.join('; '));
        }
      }catch{delay=POLL_MS*2;/* Outra aba pegou a rodada, ou a rede caiu: a próxima leitura resolve. */}
      if(alive)timer=setTimeout(()=>void poll(),delay);
    }
    timer=setTimeout(()=>void poll(),4_000);
    return()=>{alive=false;if(timer)clearTimeout(timer);};
  },[enabled]);
}
