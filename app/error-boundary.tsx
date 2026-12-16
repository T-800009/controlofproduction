import {Component,type ErrorInfo,type ReactNode} from 'react';
import {PORTAL_VERSION} from '@/lib/version';

export default class ErrorBoundary extends Component<{children:ReactNode},{failed:boolean;message:string}>{
 state={failed:false,message:''};
 static getDerivedStateFromError(error:unknown){return {failed:true,message:String((error as Error)?.message||error||'').slice(0,300)};}
 componentDidCatch(error:Error,info:ErrorInfo){
  console.error('Falha ao exibir o portal',error,info.componentStack);
  // Depois de uma publicação, uma aba aberta pode pedir um pedaço antigo do
  // site que não existe mais. Recarrega uma vez para pegar a versão nova.
  if(/dynamically imported module|Importing a module script failed|Failed to fetch|ChunkLoadError/i.test(String(error?.message))){
   try{if(sessionStorage.getItem('wbyd:chunk-reload')!==location.href){sessionStorage.setItem('wbyd:chunk-reload',location.href);location.reload();}}catch{/* sem armazenamento */}
  }
 }
 render(){
  if(!this.state.failed)return this.props.children;
  return <main className="app-recovery" role="alert">
   <section className="panel">
    <p className="eyebrow">CONTROLE DE PRODUÇÃO · {PORTAL_VERSION}</p>
    <h1>Não foi possível exibir esta tela</h1>
    <p>Ocorreu um erro na interface. Recarregue para tentar novamente. Se continuar, envie um print desta mensagem.</p>
    {this.state.message&&<p><small>Detalhe: {this.state.message}</small></p>}
    <button className="primary" onClick={()=>window.location.reload()}>Recarregar site</button>
    <a href="/?modulo=consumo">Voltar para BOM × OP</a>
   </section>
  </main>;
 }
}
