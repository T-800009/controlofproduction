export const PCP_SCREENS = {
 grafico:'Gráfico por OP', consumo:'BOM × OP', warehouse:'Warehouse',
 projetos:'7000 / 7001 × Projetos', ana:'Check BOMs', '7000':'Depósito 7000',
 '7001':'Depósito 7001', '2000':'Depósito 2000', '1500':'Depósito 1500',
 baixas:'Scrap Form', dossie:'Dossiê Warehouse', vin:'BOM × VIN', 'atualizar-saldos':'Atualizar saldos',
} as const;
export type PcpScreen=keyof typeof PCP_SCREENS;
export const isPcpScreen=(value:unknown):value is PcpScreen=>typeof value==='string'&&Object.hasOwn(PCP_SCREENS,value);

type Guide={
 title:string;
 screen:PcpScreen;
 terms:readonly string[];
 priority?:number;
 steps:readonly string[];
 check:string;
};

export const PCP_GUIDES={
 'check-boms':{
  title:'Conferir ZPP009 × KOB1',screen:'ana',terms:['check boms','check ana','da ana','kob1','zpp009','zpp01','diferenca da ana'],
  steps:[
   'Abra Check BOMs. Use Consultar Sheets ou Enviar arquivos para ler a KOB1 e a ZPP009 do mesmo período e escopo.',
   'Escolha a OP e procure o material. A ZPP009 fornece a BOM QTY prevista e a KOB1 fornece o consumo líquido, com estornos no sinal original.',
   'Leia a diferença como KOB1 − ZPP009. Positivo indica consumo acima da BOM, negativo abaixo e zero sem diferença de quantidade.',
  ],
  check:'Essa conferência usa só as duas fontes. Scrap e troca de part number entram nas observações da Ana.',
 },
 'base-incompleta':{
  title:'Investigar uma OP com base incompleta',screen:'ana',priority:2,terms:['base incompleta','op ausente na kob1','op ausente na zpp009','op fora da conferencia','sem dados na kob1','sem dados na zpp','carregar fontes'],
  steps:[
   'Veja se a tela indica ausência da OP na KOB1 ou na ZPP009. Em Enviar arquivos, confira também a aba selecionada em cada arquivo.',
   'Confirme a coluna de Ordem/Order e extraia as duas fontes com o mesmo período e escopo. A OP deve aparecer nas duas.',
   'Leia novamente as bases e confira a OP antes de exportar ou enviar a análise.',
  ],
  check:'Quando falta uma fonte, a diferença fica em branco. Trate como base incompleta até conferir os relatórios.',
 },
 'mb51':{
  title:'Conferir consumo e estorno na MB51',screen:'consumo',terms:['mb51','movimento 261','movimento 262','261','262','estorno','consumo liquido','nao marcou consumido','baixa parcial'],
  steps:[
   'Em BOM × OP, selecione a BOM certa, a OP e o material. Confira a origem e o horário da MB51.',
   'A saída 261 entra no consumo. O estorno 262 reduz o consumo do mesmo material e OP. Em Todos os materiais / MIGOs, confira o documento e os movimentos.',
   'Compare com a quantidade prevista. Se o portal sinalizar base ausente ou atualização pendente, confira a fonte antes de concluir a baixa.',
  ],
  check:'A MB51 mostra movimentações. Para a conferência independente da Ana, use ZPP009 × KOB1 em Check BOMs.',
 },
 'fontes':{
  title:'Escolher o relatório SAP certo',screen:'consumo',terms:['diferenca mb51 mb52','diferenca entre mb51 e mb52','diferenca entre kob1 e mb51','mb51 ou mb52','qual relatorio','qual transacao','qual fonte'],
  steps:[
   'Para investigar baixa, estorno ou documento de material, use a MB51. A MB52 mostra saldo de utilização livre no momento da extração.',
   'Para a comparação da Ana, use a BOM QTY da ZPP009 e o líquido da KOB1 por OP e material.',
   'A COOIS lista as ordens. No conector de Atualizar saldos, a MB51 consulta só as OPs do BOM × OP que ainda não estão Concluídas.',
  ],
  check:'Registre a fonte e o horário de cada leitura. Para verificar o físico, confirme com o Warehouse.',
 },
 'mb52':{
  title:'Conferir saldo na MB52',screen:'7000',terms:['mb52','saldo livre','estoque','saldo nao bate','saldo zerado','qual deposito','deposito 7000','deposito 7001','deposito 2000','deposito 1500','7000','7001','2000','1500'],
  steps:[
   'Escolha a aba do depósito da consulta. Na produção, 7000 é a referência do BC12 e 7001 do BC22. O 2000 é Warehouse e o 1500 fica na conferência.',
   'Confira o horário da leitura e filtre pelo material. Compare o mesmo centro, depósito e unidade da MB52.',
   'Se a diferença for entre físico e sistema, verifique a MB51 no intervalo e peça a confirmação do Warehouse.',
  ],
  check:'Saldo sem leitura fica indeterminado. Zero na MB52 é um saldo consultado na data da extração.',
 },
 'projetos':{
  title:'Calcular excedente por fábrica',screen:'projetos',terms:['excedente','saldo por projeto','saldo x projetos','7000 x projetos','7001 x projetos','reserva','vai entrar','devolver ao 2000','posto a posto','rack'],
  steps:[
   'Em 7000 / 7001 × Projetos, selecione a fábrica do saldo e classifique as BOMs. O portal reserva primeiro para Em produção e depois para Vai entrar.',
   'Clique em Analisar saldo. Com a MB51 disponível e habilitada, as OPs abertas usam BOM menos consumo efetivo. Sem movimento, vale a BOM cheia.',
   'Confira Devolver ao 2000. É o saldo livre do depósito menos a quantidade reservada aos projetos considerados.',
   'Em Devolução física e sistêmica, selecione a BOM. Com o Posto a Posto importado pelo ADM, filtre por posto e confira o endereço de cada PN no cartão.',
  ],
  check:'Saldo desconhecido, unidade incompatível ou BOM sem quantidade exigem conferência antes de sugerir devolução.',
 },
 'warehouse':{
  title:'Acompanhar pendência com o Warehouse',screen:'warehouse',terms:['warehouse','aguardando warehouse','falta peca','falta material','peca faltante','peca faltando','fisico x sistema','apontada com pendencia','tudo ok'],
  steps:[
   'No Warehouse, selecione a BOM e a OP e confira os materiais pendentes. Abra BOM × OP para revisar o previsto e o consumo líquido.',
   'Verifique saldo sistêmico e documento, quando houver, e peça ao Warehouse a confirmação da peça física e do retorno sistêmico.',
   'Registre o andamento pelos controles do portal com o perfil autorizado. Use Concluída depois de conferir a resolução.',
  ],
  check:'Uma divergência de baixa, um saldo no SAP e a falta física são situações diferentes. Registre qual delas foi confirmada.',
 },
 'migo':{
  title:'Localizar MIGO e confirmar transferência',screen:'consumo',terms:['migo','311','312','261 documento','documento de material','documento sap','transferencia'],
  steps:[
   'Para consumo 261 e estorno 262, abra BOM × OP → Todos os materiais / MIGOs e pesquise material, OP ou documento.',
   'Para transferência entre depósitos, confira o 311 e eventual estorno 312 na extração da MB51. Compare documento, centro, origem, destino, quantidade e unidade.',
   'Na devolução ao Warehouse, registre separadamente o retorno físico e o sistêmico. Use o documento efetivo do SAP como evidência.',
  ],
  check:'Um MIGO consultado é evidência de lançamento no SAP. A movimentação física precisa da própria confirmação.',
 },
 'bom-op':{
  title:'Conferir uma OP pela BOM ativa',screen:'consumo',terms:['bom x op','bom ativa','ordem de producao','quantidade prevista','materiais da op','trocar bom','cadastro bom'],
  steps:[
   'Abra BOM × OP, selecione a revisão da BOM e filtre pela ordem de produção.',
   'Use Atualizar dados para reler as fontes e confira a data da última leitura. Procure o código SAP ou a descrição para verificar o item.',
   'Compare a quantidade prevista e o consumo efetivo. Ao revisar uma BOM ou alterar a quantidade prevista, use os controles disponíveis ao ADM.',
  ],
  check:'Uma quantidade prevista alterada pode afetar a conferência e o saldo reservado. Confira o escopo antes de salvar.',
 },
 'scrap-form':{
  title:'Acompanhar um Scrap Form ou CC',screen:'baixas',terms:['scrap form','scrap confirmado','classe a','classe b','baixa scrap','centro de custo','fo fi c 007','aprovar scrap','formulario scrap'],
  steps:[
   'Abra Scrap Form e escolha o tipo correto, SCRAP ou CC. Consulte o formulário, a versão atual e os responsáveis que a tela indica para ele.',
   'Para encaminhar para assinatura, baixe o PDF do formulário atual. Cada responsável assina seu próprio quadro e devolve o mesmo PDF.',
   'Use Anexar PDF assinado para conferir o retorno. Se a tela indicar conferência pendente, o Analista ou ADM revisa pelo histórico.',
  ],
  check:'SCRAP com data a partir de 01/10/2026 inclui a Gerência de PCP antes do Financeiro. Confira a cadeia indicada para a data e o tipo do formulário.',
 },
 'pdf':{
  title:'Recuperar a devolução de um PDF assinado',screen:'baixas',priority:2,terms:['pdf','assinado','assinatura','pdf assinado','pdf rejeitado','anexo rejeitado','adobe','versao do pdf','id digital','conferencia do pdf'],
  steps:[
   'Abra o mesmo formulário e confira se o número e o tipo (SCRAP ou CC) correspondem. Para continuar uma assinatura, baixe a versão atual pelo portal.',
   'Abra no Adobe, assine apenas o quadro pendente e salve o próprio PDF. Volte a Anexar PDF assinado para o portal conferir o arquivo.',
   'Se aparecer Enviar para conferência, use essa opção para guardar o arquivo separado para o Analista ou ADM revisar.',
  ],
  check:'Use Salvar no Adobe. Imprimir em PDF, converter ou editar a página pode invalidar a conferência das assinaturas.',
 },
 'sap':{
  title:'Usar Atualizar saldos com o conector SAP',screen:'atualizar-saldos',terms:['atualizar saldos','t800','robo sap','conector','conectar cmd','sap desconectado','coois','codigo do conector'],
  steps:[
   'Entre como ADM por senha e abra Atualizar saldos. Use o conector Windows do próprio portal e mantenha Conectar.cmd aberto.',
   'Gere o código de pareamento no portal, use-o no conector e confira o estado da conexão e do SAP.',
   'A MB51 usa sozinha as OPs do BOM × OP que ainda não estão Concluídas. Para a MB52, selecione o depósito e confira o resultado e o horário da consulta.',
  ],
  check:'A rotina usa a sessão SAP autorizada no computador que executa o conector. O assistente orienta o processo pelo status da tela.',
 },
 'vin':{
  title:'Conferir a ligação da OP com o VIN',screen:'vin',terms:['vin','chassi','etiqueta','codigo de barras','bom x vin','lote'],
  steps:[
   'Abra BOM × VIN, escolha a BOM e confira a data de importação do controle de produção e o lote identificado.',
   'Na BOM 1363 do BC22S02, confira a sequência da Linha 2, que começa no VIN final 1136. Nos outros lotes, confira a coluna OP SAP na aba Controle de Chassi. O modelo vem da COOIS.',
   'Use OPs para conferir e leia o motivo na coluna Situação. Confira a COOIS e o controle de chassi antes de apontar uma OP sem VIN.',
  ],
  check:'Confira OP, chassi e part number da etiqueta com o item real.',
 },
 'dossie':{
  title:'Guardar evidência para o Warehouse',screen:'dossie',terms:['dossie','cobrar warehouse','evidencia','historico da cobranca','comprovante de transferencia'],
  steps:[
   'Abra Dossiê Warehouse e localize a transferência ou a solicitação pendente.',
   'Compare o registro com a MB51 e com o retorno do Warehouse. Anexe a evidência no dossiê pelo perfil autorizado.',
   'Registre o andamento com base no que foi confirmado e revise a pendência antes de concluir.',
  ],
  check:'Indique claramente o que ainda aguarda conferência física ou sistêmica.',
 },
 'atualizacao':{
  title:'Investigar uma atualização pendente',screen:'consumo',terms:['atualizacao pendente','erro ao atualizar','falha ao atualizar','nao carregou','nao atualiza','fonte indisponivel','sem conexao','timeout'],
  steps:[
   'Confira o horário e a origem exibidos na tela para saber se a leitura é a última disponível ou uma consulta nova.',
   'Revise a fonte esperada para a etapa. A MB51 mostra movimentos, a MB52 mostra saldo e Check BOMs usa ZPP009 × KOB1.',
   'Depois de conferir a origem ou a conexão, use Atualizar dados ou Tentar novamente. Se persistir, informe à equipe a tela e o horário da falha.',
  ],
  check:'Quando a atualização falhar, confira a referência antes de agir sobre saldo ou consumo.',
 },
} as const satisfies Record<string,Guide>;
export type PcpGuideId=keyof typeof PCP_GUIDES;
export const isPcpGuide=(value:unknown):value is PcpGuideId=>typeof value==='string'&&Object.hasOwn(PCP_GUIDES,value);

export const PCP_SUGGESTIONS:Record<PcpScreen,readonly PcpGuideId[]>={
 grafico:['bom-op','mb51','fontes'], consumo:['mb51','bom-op','migo'],
 warehouse:['warehouse','migo','dossie'], projetos:['projetos','mb52','warehouse'],
 ana:['check-boms','base-incompleta','fontes'], baixas:['scrap-form','pdf','migo'],
 dossie:['dossie','migo','warehouse'], vin:['vin','bom-op','atualizacao'],
 '7000':['mb52','projetos','migo'], '7001':['mb52','projetos','migo'],
 '2000':['mb52','warehouse','migo'], '1500':['mb52','scrap-form','migo'],
 'atualizar-saldos':['sap','mb51','mb52'],
};

const normalize=(text:string)=>text.normalize('NFD').replace(/\p{Diacritic}/gu,'').toLowerCase().replace(/[^a-z0-9]+/g,' ').trim();
const guideEntries=Object.entries(PCP_GUIDES) as [PcpGuideId,Guide][];

export function matchPcpGuide(question:string,screen:PcpScreen,previous?:PcpGuideId):PcpGuideId|undefined{
 const text=normalize(question), padded=' '+text+' ';
 if(text.includes('mb51')&&(text.includes('mb52')||text.includes('kob1'))&&/\b(diferenca|qual|ou)\b/.test(text))return 'fontes';
 const missing=/\b(ausente|faltando|incompleta|nao aparece)\b/.test(text);
 const aboutSource=screen==='ana'&&/\b(op|ordem|fonte|extracao|kob1|zpp009)\b/.test(text);
 const followUp=previous==='check-boms'&&/^(e |nesse caso)/.test(text);
 if(missing&&(aboutSource||followUp))return 'base-incompleta';
 let best:PcpGuideId|undefined,high=0;
 for(const [id,guide] of guideEntries){
  const score=guide.terms.reduce((max,term)=>padded.includes(' '+term+' ')?Math.max(max,term.split(' ').length*4):max,0);
  if(!score)continue;
  const relevance=score+(guide.priority??0)+(guide.screen===screen?2:0)+(previous===id?1:0);
  if(relevance>high){best=id;high=relevance;}
 }
 return best;
}

export const PCP_HELP_EVENT='wbyd:pcp-help';
export function openPcpGuide(guide:PcpGuideId){
 if(typeof window!=='undefined')window.dispatchEvent(new CustomEvent(PCP_HELP_EVENT,{detail:guide}));
}

export type PcpAnswer={
 guide:PcpGuideId|null;
 interpreted:boolean;
 confirmed:boolean;
 canRemember:boolean;
};
