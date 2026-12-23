import {useState} from 'react';
import {requestJson} from '@/lib/api';
import {externalRecipients,parseRecipients} from '@/lib/email-recipients';
import type {UpdaterStatus} from '@/lib/stock-updater';

const ENDPOINT='/api/stock-updater';
const LAST={sent:'Último envio',skipped:'Última rodada',failed:'Última tentativa'};

type Preview={boms:{dataset:string;name:string;items:number}[];dataset:string;subject:string;html:string};
/** Fim da rodada: com o BOM × OP atualizado, um e-mail por BOM pelo Outlook do computador conectado. */
export default function ShortageEmail({status,busy,change,connected}:{status:UpdaterStatus|null;busy:boolean;change:(data:Record<string,unknown>)=>Promise<void>;connected:boolean}){
  const saved=status?.email;
  const [to,setTo]=useState<string|null>(null),[cc,setCc]=useState<string|null>(null),[error,setError]=useState('');
  const [preview,setPreview]=useState<Preview|null>(null),[loading,setLoading]=useState(false);
  const toText=to??saved?.to.join('; ')??'',ccText=cc??saved?.cc.join('; ')??'';
  const running=!!status?.job&&['queued','running','saving'].includes(status.job.status),ready=!!status?.emailReady,edited=to!==null||cc!==null;
  async function save(enabled:boolean){
    setError('');
    try{
      const people=[...parseRecipients(toText),...parseRecipients(ccText)],outside=externalRecipients(people);
      if(enabled&&!parseRecipients(toText).length)throw Error('Informe pelo menos um destinatário em Para.');
      if(outside.length&&!window.confirm(`Estes endereços são de fora da empresa (byd.com):\n\n${outside.join('\n')}\n\nO e-mail leva códigos, OPs e saldos. Salvar mesmo assim?`))return;
      await change({action:'email',enabled,to:toText,cc:ccText,allowExternal:outside.length>0});
      setTo(null);setCc(null);
    }catch(e){setError((e as Error).message);}
  }
  async function show(bom?:string){
    if(preview&&!bom){setPreview(null);return;}
    setLoading(true);setError('');
    try{setPreview(await requestJson(ENDPOINT+'?report=EMAIL'+(bom?'&bom='+encodeURIComponent(bom):'')));}catch(e){setError((e as Error).message);}finally{setLoading(false);}
  }
  return <section className="sap-updater-panel sap-updater-setup shortage-email" aria-label="E-mail de faltas">
    <h2>E-mail de faltas {saved?.enabled&&<span className="shortage-email-on">Ligado</span>}</h2>
    <p>Quando o robô termina a rodada (MIGO, MB51 e depósitos), o <b>BOM × OP</b> já está atualizado e sai <b>um e-mail para cada BOM</b> com OP em Aguardando Warehouse: o que falta, o que transferir do 2000 e os gráficos dessa BOM. Vai pelo <b>Outlook</b> do computador conectado, com a sua conta.</p>
    <div className="shortage-email-fields">
      <label>Para<input type="text" inputMode="email" value={toText} placeholder="nome@byd.com; outro@byd.com" onChange={e=>setTo(e.target.value)}/></label>
      <label>Cópia<input type="text" inputMode="email" value={ccText} placeholder="Opcional" onChange={e=>setCc(e.target.value)}/></label>
    </div>
    <div className="sap-updater-buttons">
      {saved?.enabled
        ?<><button type="button" className="primary" disabled={busy||!edited} onClick={()=>void save(true)}>Salvar destinatários</button><button type="button" disabled={busy} onClick={()=>void save(false)}>Desligar e-mail</button></>
        :<button type="button" className="primary" disabled={busy||!toText.trim()} onClick={()=>void save(true)}>Ligar e-mail automático</button>}
      <button type="button" disabled={loading} aria-expanded={!!preview} onClick={()=>void show()}>{preview?'Fechar prévia':'Ver como fica'}</button>
      <button type="button" disabled={busy||running||!connected||!ready} onClick={()=>void change({action:'email-test',dataset:preview?.dataset})}>Enviar teste para mim</button>
    </div>
    <p role="status">{!connected?'Aguardando conexão do Windows.':!ready?'Baixe o conector Windows atual para enviar pelo Outlook.':saved?.enabled?'Só sai a BOM em que algo foi registrado ou a falta mudou desde o último envio.':'Desligado.'}
      {saved?.last&&` ${LAST[saved.last.status]} em ${new Date(saved.last.at).toLocaleString('pt-BR')}: ${saved.last.message}`}</p>
    {error&&<p className="notice danger" role="alert">{error}</p>}
    {preview&&<div className="shortage-email-preview">
      {preview.boms.length>1&&<label>BOM <select value={preview.dataset} disabled={loading} onChange={e=>void show(e.target.value)}>{preview.boms.map(bom=><option key={bom.dataset} value={bom.dataset}>{bom.name} ({bom.items?`${bom.items} em falta`:'sem faltas'})</option>)}</select></label>}
      <p><b>Assunto:</b> {preview.subject}</p><iframe title="Prévia do e-mail de faltas" sandbox="" srcDoc={preview.html}/></div>}
  </section>;
}
