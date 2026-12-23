import {useEffect,useState} from 'react';
import {requestJson} from '@/lib/api';
import {externalRecipients,parseRecipients} from '@/lib/email-recipients';
import {EMAIL_HOUR,type UpdaterStatus} from '@/lib/stock-updater';
import {freshSources,graficoParcel,loadGraficoSources,readPeople,savedPeople,savePeople,type GraficoParcel} from './grafico-send';

const ENDPOINT='/api/stock-updater';
const LAST={sent:'Último envio',skipped:'Última rodada',failed:'Última tentativa'};
type Bom={dataset:string;name:string};

/** Uma vez por dia, no fim da rodada: o portal monta o e-mail do BOM × OP de cada BOM e o Outlook do computador conectado envia. */
export default function BomEmail({status,busy,change,connected}:{status:UpdaterStatus|null;busy:boolean;change:(data:Record<string,unknown>)=>Promise<void>;connected:boolean}){
  const saved=status?.email,lines=(value='')=>value.split(/[\s,;]+/).filter(Boolean).join('; ');
  const [to,setTo]=useState<string|null>(null),[cc,setCc]=useState<string|null>(null),[hour,setHour]=useState<number|null>(null),[error,setError]=useState('');
  const [boms,setBoms]=useState<Bom[]>([]),[bom,setBom]=useState(''),[preview,setPreview]=useState<GraficoParcel|null>(null),[working,setWorking]=useState('');
  // A lista é a mesma do botão "Enviar por e-mail" do BOM × OP, guardada neste navegador.
  const people=savedPeople(),shown=people.to?people:saved?.to.length?{to:saved.to.join('; '),cc:saved.cc.join('; ')}:readPeople();
  const toText=to??lines(shown.to),ccText=cc??lines(shown.cc),at=hour??saved?.hour??EMAIL_HOUR,edited=to!==null||cc!==null||hour!==null;
  const running=!!status?.job&&['queued','running','saving'].includes(status.job.status),ready=!!status?.emailReady;
  useEffect(()=>{let alive=true;
    requestJson(ENDPOINT+'?report=EMAIL&list=1').then((body:{boms?:Bom[]})=>{if(alive&&Array.isArray(body.boms)){setBoms(body.boms);setBom(value=>value||body.boms![0]?.dataset||'');}},(e:Error)=>{if(alive)setError(e.message);});
    return ()=>{alive=false;};
  },[]);
  async function save(enabled:boolean){
    setError('');
    try{
      const list=parseRecipients(toText),outside=externalRecipients([...list,...parseRecipients(ccText)]);
      if(enabled&&!list.length)throw Error('Informe pelo menos um destinatário em Para.');
      if(outside.length&&!window.confirm(`Estes endereços são de fora da empresa (byd.com):\n\n${outside.join('\n')}\n\nO e-mail leva códigos, OPs e saldos. Salvar mesmo assim?`))return;
      await change({action:'email',enabled,to:toText,cc:ccText,hour:at,allowExternal:outside.length>0});
      if(enabled)savePeople({to:toText,cc:ccText});
      setTo(null);setCc(null);setHour(null);
    }catch(e){setError((e as Error).message);}
  }
  async function build(){freshSources();return graficoParcel(await loadGraficoSources(bom),readPeople().sender);}
  async function work(label:string,task:()=>Promise<void>){
    setWorking(label);setError('');
    try{await task();}catch(e){setError((e as Error).message);}finally{setWorking('');}
  }
  const show=()=>preview?setPreview(null):void work('Montando o e-mail…',async()=>setPreview(await build()));
  const test=()=>void work('Montando o teste…',async()=>{const mail=preview||await build();await change({action:'email-queue',test:true,dataset:bom,subject:mail.subject,html:mail.html,files:mail.files});});
  return <section className="sap-updater-panel sap-updater-setup shortage-email" aria-label="E-mail do BOM × OP">
    <h2>E-mail do BOM × OP {saved?.enabled&&<span className="shortage-email-on">Ligado</span>}</h2>
    <p>Sai <b>uma vez por dia</b>, depois da primeira rodada completa a partir do horário escolhido: MIGO, MB51, depósitos e situação das OPs. É o <b>mesmo e-mail do botão “Enviar por e-mail” do BOM × OP</b>, um para cada BOM com OP em andamento: gráficos, itens OK e em falta de cada OP, materiais a enviar, SCRAP e a planilha em anexo. O <b>Outlook</b> do computador conectado envia com a sua conta.</p>
    <p>Quem monta é este portal: deixe <b>uma aba aberta com a senha de ADM</b>. Se não houver nenhuma, o conector abre o site no seu navegador.</p>
    <div className="shortage-email-fields">
      <label>Para<input type="text" inputMode="email" value={toText} placeholder="nome@byd.com; outro@byd.com" onChange={e=>setTo(e.target.value)}/></label>
      <label>Cópia<input type="text" inputMode="email" value={ccText} placeholder="Opcional" onChange={e=>setCc(e.target.value)}/></label>
      <label>A partir das<select value={at} onChange={e=>setHour(Number(e.target.value))}>{Array.from({length:24},(_,value)=><option key={value} value={value}>{String(value).padStart(2,'0')}:00</option>)}</select></label>
    </div>
    <div className="sap-updater-buttons">
      {saved?.enabled
        ?<><button type="button" className="primary" disabled={busy||!edited} onClick={()=>void save(true)}>Salvar</button><button type="button" disabled={busy} onClick={()=>void save(false)}>Desligar e-mail</button></>
        :<button type="button" className="primary" disabled={busy||!toText.trim()} onClick={()=>void save(true)}>Ligar e-mail automático</button>}
      {boms.length>0&&<label>BOM <select value={bom} disabled={!!working} onChange={e=>{setBom(e.target.value);setPreview(null);}}>{boms.map(item=><option key={item.dataset} value={item.dataset}>{item.name}</option>)}</select></label>}
      <button type="button" disabled={!!working||!bom} aria-expanded={!!preview} onClick={show}>{preview?'Fechar prévia':'Ver como fica'}</button>
      <button type="button" disabled={!!working||busy||running||!connected||!ready||!bom} onClick={test}>Enviar teste para mim</button>
    </div>
    <p role="status">{working||(!connected?'Aguardando conexão do Windows.':!ready?'Baixe o conector Windows atual: ele envia os gráficos e a planilha.':saved?.waiting?'A rodada terminou. Montando os e-mails…':saved?.enabled?saved.sentToday?'O e-mail de hoje já saiu. O próximo é amanhã.':`O e-mail de hoje sai depois da primeira rodada completa a partir das ${String(saved.hour).padStart(2,'0')}:00.`:'Desligado.')}
      {!working&&saved?.last&&` ${LAST[saved.last.status]} em ${new Date(saved.last.at).toLocaleString('pt-BR')}: ${saved.last.message}`}</p>
    {error&&<p className="notice danger" role="alert">{error}</p>}
    {preview&&<div className="shortage-email-preview"><p><b>Assunto:</b> {preview.subject}</p>{preview.files.some(file=>!file.cid)&&<p><b>Anexo:</b> {preview.files.filter(file=>!file.cid).map(file=>file.name).join(', ')}</p>}<iframe title="Prévia do e-mail do BOM × OP" sandbox="" srcDoc={preview.preview}/></div>}
  </section>;
}
