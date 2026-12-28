import {Fragment,useEffect,useMemo,useRef,useState,type ReactNode} from 'react';
import {ArrowDownLeft,ArrowRight,Boxes,ClipboardCheck,ClipboardList,Command,FileCheck2,LayoutGrid,Menu,Package,RefreshCw,Search,Truck,Warehouse,X,type LucideIcon} from 'lucide-react';
import {Tabs,TabsList,TabsTrigger} from '@/components/ui/tabs';
import {Dialog,DialogContent,DialogDescription,DialogTitle} from '@/components/ui/dialog';

type Destination={id:string;label:string;title:string;group:string;description:string;icon:LucideIcon;keywords:string[]};
const destinations:Destination[]=[
 {id:'grafico',label:'Gráfico',title:'Visão da produção',group:'Produção',description:'Acompanhe o andamento das ordens de produção.',icon:LayoutGrid,keywords:["grafico","gráfico","status","andamento","painel","dashboard","overview"]},
 {id:'consumo',label:'BOM × OP',title:'BOM × OP',group:'Produção',description:'Confira materiais, consumo e pendências por OP.',icon:Boxes,keywords:["consumo","materiais","mb51","falta","saldo","consumption","materials"]},
 {id:'ana',label:'Check BOMs',title:'Check BOMs',group:'Produção',description:'Compare BOM, KOB1 e ZPP009 e confira as MIGOs.',icon:ClipboardCheck,keywords:["ana","conferencia","conferência","divergencias","diferenças","migo","kob1","zpp009","review","differences"]},
 {id:'vin',label:'BOM × VIN',title:'BOM × VIN',group:'Produção',description:'Consulte chassis, vínculos e etiquetas.',icon:Truck,keywords:["chassi","chassis","etiqueta","vin","riese"]},
 {id:'warehouse',label:'Warehouse',title:'Warehouse',group:'Materiais e estoque',description:'Confira o atendimento dos materiais por OP.',icon:Warehouse,keywords:["almoxarifado","armazem","armazém","faltantes"]},
 {id:'projetos',label:'Saldo × Projetos',title:'Saldo 7000 / 7001 por projeto',group:'Materiais e estoque',description:'Acompanhe saldos e devoluções ao Warehouse.',icon:ArrowDownLeft,keywords:["devolucao","devolução","físico","sistemico","sistêmico","posto","a","posto","carrinho"]},
 {id:'inventario',label:'Inventário',title:'Inventário',group:'Materiais e estoque',description:'Materiais de maior valor do 7000 e 7001, com os postos.',icon:ClipboardList,keywords:["inventario","inventário","contagem","valor","caro","posto","7000","7001"]},
 {id:'7000',label:'7000',title:'Depósito 7000',group:'Depósitos',description:'Materiais e saldos do depósito 7000.',icon:Package,keywords:["estoque","bc12","fabrica","fábrica","1","mb52","stock","inventory"]},
 {id:'7001',label:'7001',title:'Depósito 7001',group:'Depósitos',description:'Materiais e saldos do depósito 7001.',icon:Package,keywords:["estoque","bc22","fabrica","fábrica","2","mb52","stock","inventory"]},
 {id:'2000',label:'2000',title:'Depósito 2000',group:'Depósitos',description:'Disponibilidade de materiais no Warehouse.',icon:Package,keywords:["estoque","warehouse","mb52","stock","inventory"]},
 {id:'1500',label:'1500',title:'Depósito 1500',group:'Depósitos',description:'Consulte os materiais do depósito 1500.',icon:Package,keywords:["estoque","scrap","mb52","stock","inventory"]},
 {id:'baixas',label:'Scrap Form',title:'Scrap Form',group:'Documentos',description:'Formulários, PDFs, assinaturas e exportação.',icon:FileCheck2,keywords:["scrap","baixa","centro","custo","pdf","assinatura","formulario","formulário"]},
 {id:'atualizar-saldos',label:'Atualizar saldos',title:'Atualizar saldos',group:'Documentos',description:'Acompanhe as consultas e atualizações do SAP.',icon:RefreshCw,keywords:["sap","t800","robo","robô","mb51","mb52","coois"]},
];
const groups=['Produção','Materiais e estoque','Depósitos','Documentos'];
const normalize=(text:string)=>text.normalize('NFD').replace(/[\u0300-\u036f]/g,'').toLowerCase();

// Mesma ordem por área no cabeçalho e no menu compacto.


export default function ProductionNavigation({value,onNavigate,canUpdateSap,brand,tools}:{value:string;onNavigate:(value:string)=>void;canUpdateSap:boolean;brand:ReactNode;tools:ReactNode}){
 const [compact,setCompact]=useState(()=>typeof window!=='undefined'&&window.matchMedia('(max-width: 1100px)').matches);
 const [menuOpen,setMenuOpen]=useState(false),[searchOpen,setSearchOpen]=useState(false),[query,setQuery]=useState(''),[selected,setSelected]=useState(0);
 const [largeText,setLargeText]=useState(()=>{try{return localStorage.getItem("wbyd:large-text")==="1";}catch{return false;}});
 useEffect(()=>{
  document.documentElement.classList.toggle("production-large",largeText);
  try{localStorage.setItem("wbyd:large-text",largeText?"1":"0");}catch{}
  return ()=>document.documentElement.classList.remove("production-large");
 },[largeText]);
 const menuTrigger=useRef<HTMLButtonElement>(null);
 const searchTrigger=useRef<HTMLButtonElement>(null);
 const available=useMemo(()=>destinations.filter(item=>item.id!=='atualizar-saldos'||canUpdateSap),[canUpdateSap]);
 const searchIndex=useMemo(()=>available.map(item=>({item,terms:normalize(`${item.label} ${item.title} ${item.description} ${item.keywords.join(' ')}`)})),[available]);
 const filtered=useMemo(()=>{
  const words=normalize(query).trim().split(/\s+/).filter(Boolean);
  return searchIndex.filter(({terms})=>words.every(word=>terms.includes(word))).map(({item})=>item);
 },[searchIndex,query]);
 useEffect(()=>{
  const media=window.matchMedia('(max-width: 1100px)');
  const resize=()=>{setCompact(media.matches);setMenuOpen(false);};
  media.addEventListener('change',resize);return()=>media.removeEventListener('change',resize);
 },[]);
 useEffect(()=>{
  function shortcut(event:KeyboardEvent){
   if((event.ctrlKey||event.metaKey)&&event.key.toLowerCase()==='k'){
    event.preventDefault();setMenuOpen(false);setQuery('');setSelected(0);setSearchOpen(open=>!open);
   }
  }
  document.addEventListener('keydown',shortcut);return()=>document.removeEventListener('keydown',shortcut);
 },[]);
 function navigate(id:string){
  onNavigate(id);
  setMenuOpen(false);setSearchOpen(false);
  if (menuOpen || searchOpen) setTimeout(()=>document.getElementById("production-main")?.focus({preventScroll:true}),0);
 }
 function openSearch(){setQuery('');setSelected(0);setMenuOpen(false);setSearchOpen(true);}
 const navigation=<>
  <div className="production-sidebar-brand">{brand}{compact&&<button type="button" className="production-icon-button" aria-label="Fechar navegação" onClick={()=>setMenuOpen(false)}><X size={18}/></button>}</div>
  <Tabs activationMode="manual" value={value} onValueChange={navigate} orientation="vertical" className="production-navigation-tabs">
   <TabsList className="main-nav production-main-nav" variant="line" aria-label="Módulos da produção">
    {groups.map(group=><div className={`production-nav-group${group==='Depósitos'?' production-depots':''}`} key={group}>
     <span className="production-nav-label">{group}</span>
     <div className="production-nav-items">{available.filter(item=>item.group===group).map(item=><TabsTrigger key={item.id} value={item.id} title={item.title}>
      <item.icon size={17} aria-hidden="true"/><span>{item.label}</span>
     </TabsTrigger>)}</div>
    </div>)}
   </TabsList>
  </Tabs>
 </>;
 return <>
  <a className="production-skip" href="#production-main">Ir para o conteúdo</a>
  <header className="topbar classic-topbar production-topbar">
   {compact&&<button ref={menuTrigger} type="button" className="production-menu-toggle" aria-label="Abrir navegação" aria-haspopup="dialog" aria-expanded={menuOpen} onClick={()=>setMenuOpen(true)}><Menu size={20}/></button>}
   {brand}
   {!compact&&<Tabs activationMode="manual" value={value} onValueChange={navigate}><TabsList className="main-nav production-main-nav" variant="line" aria-label="Módulos da produção">
    {available.map((item,index)=>{
     const first=index>0&&available[index-1].group!==item.group;
     return <Fragment key={item.id}>{first&&<span className="nav-divider" aria-hidden="true">{item.group==='Depósitos'?'Depósito':''}</span>}
      <TabsTrigger value={item.id} title={item.title} data-group={item.group}>{item.label}</TabsTrigger></Fragment>;
    })}
   </TabsList></Tabs>}
   <div className="classic-topbar-tools">
    <button ref={searchTrigger} type="button" className="header-button production-search-trigger" aria-label="Buscar módulo" aria-haspopup="dialog" aria-keyshortcuts="Control+K Meta+K" title="Ir para… (Ctrl K)" onClick={openSearch}><Search size={16}/><span>Buscar módulo</span><kbd>Ctrl K</kbd></button>
    <button className="header-button text-size-button" type="button" aria-label="Texto maior" title="Texto maior" aria-pressed={largeText} onClick={()=>setLargeText(v=>!v)}>Aa</button>
    {tools}
   </div>
  </header>
  {compact&&<Dialog open={menuOpen} onOpenChange={setMenuOpen}><DialogContent className="production-mobile-nav translate-x-0 translate-y-0" showCloseButton={false} onCloseAutoFocus={event=>{event.preventDefault();menuTrigger.current?.focus();}}>
   <DialogTitle className="sr-only">Navegação do portal</DialogTitle><DialogDescription className="sr-only">Escolha um módulo da produção.</DialogDescription>{navigation}
  </DialogContent></Dialog>}
  <Dialog open={searchOpen} onOpenChange={setSearchOpen}><DialogContent className="production-command" showCloseButton={false} onCloseAutoFocus={event=>{event.preventDefault();searchTrigger.current?.focus();}}>
   <DialogTitle className="sr-only">Buscar módulo</DialogTitle><DialogDescription className="sr-only">Busque por módulo, depósito ou tarefa. Use as setas e Enter para abrir.</DialogDescription>
   <div className="production-command-input"><Search size={20}/><input aria-label="Buscar módulo ou tarefa" role="combobox" aria-expanded="true" aria-controls="production-command-results" aria-autocomplete="list" aria-activedescendant={filtered[selected]?`production-result-${filtered[selected].id}`:undefined} placeholder="Buscar módulo, depósito ou tarefa…" value={query} onChange={event=>{setQuery(event.target.value);setSelected(0);}} onKeyDown={event=>{
    if(event.key==='ArrowDown'||event.key==='ArrowUp'){event.preventDefault();const next=filtered.length?(selected+(event.key==='ArrowDown'?1:-1)+filtered.length)%filtered.length:0;setSelected(next);document.getElementById(`production-result-${filtered[next]?.id}`)?.scrollIntoView?.({block:'nearest'});}
    if(event.key==='Enter'&&filtered[selected]){event.preventDefault();navigate(filtered[selected].id);}
   }}/><button type="button" aria-label="Fechar busca" onClick={()=>setSearchOpen(false)}><kbd>Esc</kbd></button></div>
   <div className="production-command-results" id="production-command-results" role="listbox" aria-label="Módulos encontrados">
    {filtered.length?filtered.map((item,index)=><button key={item.id} id={`production-result-${item.id}`} role="option" aria-selected={selected===index} onMouseMove={()=>setSelected(index)} onClick={()=>navigate(item.id)}><span className="production-result-icon"><item.icon size={19}/></span><span><b>{item.title}</b><small>{item.description}</small></span><ArrowRight size={16}/></button>):<div className="production-command-empty"><Search size={24}/><strong>Nenhum módulo encontrado</strong><span>Tente OP, estoque, MIGO, VIN ou o número do depósito.</span></div>}
   </div>
   <div className="production-command-footer"><span><Command size={12}/> Navegação rápida</span><span>↑ ↓ escolher <kbd>Enter</kbd> abrir</span></div>
  </DialogContent></Dialog>
 </>;
}
