# Controle de Produção

MB51-145 · Remove os cartões de identificação e a BOM repetida do menu lateral, os subtítulos decorativos e a lista de módulos no rodapé. BOM × VIN mostra o critério de vínculo sob demanda. Barras de rolagem seguem o T800: trilho transparente e indicador fino, arredondado, com o mesmo tom azul escuro.

MB51-144 · Interface reorganizada com navegação lateral por área, busca de módulos e tarefas por Ctrl+K, menu para celular e acesso direto ao conteúdo pelo teclado. O tema claro usa superfícies suaves, cartões e tabelas padronizados; o tema escuro acompanha os mesmos componentes. A BOM ativa, os perfis de acesso e os fluxos de Check BOMs, MIGOs, e-mail, Excel e PDFs continuam integrados às mesmas fontes.

Validação da MB51-144: 218 verificações de publicação aprovadas, TypeScript e compilação concluídos. Navegação, temas e larguras de celular e tablet conferidos. A publicação reutiliza o Worker e os vínculos existentes de produção.

MB51-140 · **BOM × VIN** cruza a **data de conclusão base da COOIS** com a **saída registrada pelo Riese**, com desempate pela sequência de produção e tolerância de até três dias. As datas civis são preservadas em Excel, Google e texto, sem mudar o dia por fuso. A leitura da COOIS passa a incluir início e conclusão. A fila dos chassis ainda na linha ou aguardando entrada segue após os pares datados, com critério próprio e sem criar datas de saída. A tabela e o Excel mostram data da OP e critério do vínculo. OP SAP explícita tem prioridade; conflitos de data/modelo e VINs duplicados continuam em conferência. A consulta também localiza chassis de outro lote quando a saída coincide com a data de OPs antigas ainda cadastradas na BOM. O relatório do Gráfico usa os mesmos pares da BOM completa antes de filtrar as OPs do e-mail. Esta versão substitui os blocos fixos da MB51-139.

MB51-139 · **BOM × VIN** aplica o início confirmado do **BC12S01 / BOM 1587 / Linha 1**: OP **19000004031** no VIN final **1208**. O bloco 4031–4084 usa os VINs existentes no controle, sem deslocar os pares quando faltam OPs ou chassis. As OPs antigas 3601–3606 e o bloco seguinte continuam sem associação presumida. O cadastro deve trazer **BC12S01**, conforme a BOM oficial e a COOIS. Conferências de modelo, lote, linha e OP SAP explícita continuam ativas no portal, Excel e relatório do Gráfico.
Empresa

MB51-143 · **CHECK BOMS** oferece E-mail no topo e E-mail da OP junto ao Excel. A janela prepara as divergências do filtro atual ou de todas as OPs da BOM, com observações por material, prévia em português/inglês/mandarim e arquivo do Outlook com Excel anexo. Mantém as quantidades corrigidas da KOB1; materiais sem diferença não entram como divergência. Trocar a BOM fecha a composição anterior. O envio é concluído pelo usuário no seu programa de e-mail.

MB51-142 · **CHECK BOMS** preserva documento, referência, exercício, empresa, data e hora da KOB1 para identificar cópias idênticas do mesmo lançamento antes da soma de quantidades e valores. Não deduplica apenas por OP/material/quantidade. Documentos, itens, valores e datas distintos continuam separados; sem identificação suficiente, todas as linhas são mantidas. O detalhe do material e o Excel mostram as linhas consideradas e as cópias ignoradas. A fórmula permanece KOB1−ZPP009 e os documentos MB51 continuam independentes.

MB51-138 · **CHECK BOMS** classifica por KOB1−ZPP009: diferença zero válida fica verde e entra em Sem diferenças. Os avisos auxiliares BOM/MB51 continuam nos detalhes e no Excel, sem tornar toda a comparação amarela ou inflar Revisar dados. Ausência do material nas duas extrações deixa a diferença indisponível, em vez de inventar zero.

MB51-137 · **CHECK BOMS** mantém visível o líquido MB51 quando o export não informa UM básica, com aviso explícito e comparação de unidade não confirmada. A quantidade não recebe uma unidade inventada nem entra como KOB1−MB51 validado. Inclua UM básica/UMB no export SAP para completar a validação.

MB51-136 · **CHECK BOMS** parte da BOM e das OPs cadastradas no **BOM × OP**. Exibe previsto cadastrado, MB51 líquida 261−262, BOM QTY da ZPP009 e líquido da KOB1. Confere ZPP009−BOM e KOB1−MB51 sem alterar a diferença KOB1−ZPP009. OPs ausentes continuam visíveis com base incompleta; materiais extras ficam identificados. Cada atualização relê o cadastro e as fontes, com cobertura por OP e datas de consulta. Troca de BOM descarta resultados anteriores e respostas atrasadas. Excel preserva as quatro quantidades, diferenças e avisos.

MB51-135 · **Scrap Forms** tem o botão **Baixar Excel** para o recorte de busca, mês e situação. A planilha tem uma aba de formulários com valores e assinaturas pendentes e outra com os materiais de cada formulário.

MB51-134 · **BOM × VIN** aplica a sequência do BC22S02 **BOM 1363** na Linha 2, a partir do VIN final 1136. Os dois blocos de OPs têm pontos de partida fixos e passam pela conferência de modelo na COOIS. A aba, o Excel e o relatório do Gráfico seguem os mesmos vínculos.

MB51-133 · **BOM × VIN** vincula cada ordem pelo número completo da coluna **OP SAP** na aba **Controle de Chassi**, com conferência de lote e modelo. Os totais de entrada e saída contam os chassis do controle. As OPs que precisam de vínculo aparecem separadas dos chassis. O relatório por e-mail também usa os vínculos explícitos do controle.

MB51-132 · **Devolução física e sistêmica** mostra o valor unitário do 7000 e o valor da quantidade prevista para devolver em cada material. A ordem padrão é pelo maior valor a devolver. O seletor permite ordenar pelo valor unitário. O Excel segue a ordem do recorte e guarda valores desconhecidos em branco.

MB51-131 · Em **Devolução física e sistêmica**, selecione o projeto e importe o **Posto a Posto** com o perfil ADM. Confirme a aba com SAP/Material e Posto. Os cartões e o Excel mostram os postos do PN completo na BOM selecionada. Endereços provisórios ficam **A confirmar**. O filtro **Posto** separa o recorte para a conferência física.

MB51-130 · **BOM × VIN** mostra o modelo da OP pela descrição do material na COOIS. A sequência do lote é usada enquanto os modelos da OP, da BOM e do chassi forem compatíveis. Divergências e modelos desconhecidos ficam em **OPs para conferir**, com o VIN em branco no portal e no Excel e a etiqueta bloqueada.

MB51-129 · O **Assistente PCP** consulta documentos da MB51 pela OP selecionada em BOM × OP ou Check BOMs, ou pelo número completo. Informa a fonte e o horário da extração. **Quem falta assinar os scraps?** mostra a próxima etapa de cada formulário emitido para Analista e ADM. **Atualize tudo** usa a fila SAP existente quando o ADM está autenticado.

Em **Atualizar saldos → Atualização automática**, o ADM carrega a COOIS e ativa um intervalo de 1, 2 ou 4 horas. O conector Windows pareado enfileira MB51 e MB52 dos depósitos 7000, 7001, 2000 e 1500 enquanto o SAP está aberto. A rotina aguarda um novo pareamento se o atual expirar. A ativação fica pausada por padrão.

O envio de lembretes está preparado para o Cloudflare Email Service e requer remetente autorizado, mapeamento de nomes completos e etapas para e-mails corporativos confirmados, data inicial e agenda aprovadas. No Worker, o secret `PCP_EMAIL_TOKEN` autoriza somente o envio, e `PCP_SCRAP_EMAIL` contém `accountId`, `sender`, `fromDate` (AAAA-MM-DD), `delayHours` e `contacts` (lista com `slot`, `name` e `email`). `PCP_REMINDER_CRON` deve corresponder ao Cron Trigger escolhido no Cloudflare. Cadastre o trigger após conferir os contatos. A rotina envia até dez lembretes por execução, usa o link do formulário e registra um único envio por pessoa e etapa.

MB51-127 · **Assistente PCP** abre no canto inferior direito e sugere guias pela tela atual. **Ver ajuda** nos avisos abre a orientação daquele problema. Os guias cobrem Check BOMs, consumo e estorno na MB51, saldos MB52 por fábrica, Warehouse, Atualizar saldos, BOM × VIN e devolução de PDFs.

Consulta usa os guias do portal. Com sessão de Analista ou ADM por senha, a IA já vinculada ao Worker pode identificar um guia em perguntas que a busca local não reconhece. O Worker limita essa etapa a 50 consultas por dia e conserva os guias disponíveis em caso de indisponibilidade. **Resolveu para mim** grava somente a confirmação de um guia pela equipe.

Validação da correção de consumo: 42 testes de regressão aprovados, incluindo OPs reduzidas, separadores de códigos SAP, NEW COD, estornos e KOB1 sem reflexo de movimentos MB51. Compilação e verificação de tipos concluídas.

MB51-112: **CHECK BOMS** separa claramente a comparação KOB1 × ZPP009 dos lançamentos SAP da MB51. O cruzamento das MIGOs reconhece códigos SAP numéricos com/sem separador, OP reduzida apenas quando única e NEW COD apenas sem Material e Ordem nativos, alinhado à BOM × OP. Colisões e chaves nativas conflitantes não são atribuídas por suposição. Os cartões mostram materiais com movimentos 261/262 e quantos não têm linha na KOB1; a tabela sinaliza essa divergência sem chamar a ausência na KOB1 de falta de consumo SAP. Valores KOB1/ZPP009 e financeiros permanecem auditáveis e não são substituídos. Quantidade/unidade desconhecida e estornos continuam em conferência. Os documentos exibem as chaves originais do export quando diferentes.

MB51-111: **CHECK BOMS** cruza as OPs cadastradas com os mesmos status operacionais usados no GRÁFICO. Todas as OPs cadastradas e as acompanhadas (Aguardando Warehouse ou Concluída) do mesmo cadastro continuam no filtro e no panorama, inclusive sem materiais nas extrações KOB1/ZPP009. OP sem dados fica explicitamente em Base incompleta, sem inventar material, consumo ou valor financeiro. O novo recorte operacional mostra todas, aguardando + concluídas, apenas aguardando, concluídas ou não iniciadas. A lista completa apresenta o status de cada OP e a presença nas fontes. Os cartões mostram separadamente o status do portal e a situação documental. Contagens de OPs cadastradas/acompanhadas e OPs com materiais no filtro são distintas. A lista se atualiza com o mesmo acompanhamento compartilhado do GRÁFICO.

MB51-110: **CHECK BOMS** mostra **MIGOs · MB51** junto ao consumido de cada OP/material. O botão abre painel lateral com documentos, ano/item, datas, depósitos, consumo 261, estorno 262 e comparação auxiliar MB51 × KOB1. Outros movimentos aparecem como contexto e não entram no líquido de consumo. Leitura da MB51 ocorre em segundo plano na atualização manual e não bloqueia KOB1/ZPP009. Chave exata por OP/material, deduplicação e suspensão de soma em caso de conflito, unidade ou identidade desconhecida. Há navegação anterior/próximo, cópia dos documentos e acesso às observações. A tabela abre compacta; preços podem ser exibidos em **Mostrar valores financeiros** e o contexto COOIS fica na situação. O CSV inclui as referências da MB51.

MB51-109: **Preparar cobrança**, em 7000 × PROJETOS, usa o mesmo relatório visual do e-mail do GRÁFICO: cabeçalho WBYD, indicadores, cobrança formal, tabela de materiais, critérios e botão de acesso ao controle. O gráfico opcional compara contagens de materiais conferidos/pendentes no físico e no sistêmico, sem somar as duas etapas. O rascunho **E-mail pronto (Outlook)** inclui PNG no corpo e Excel completo em anexo. Há também cópia formatada, mailto resumido, download do gráfico e opção de incluir concluídos. Os destinatários e a assinatura ficam no navegador; preparar não envia o e-mail.

MB51-108: a aba **7000 × PROJETOS** abre com o controle de **devolução física e sistêmica ao Warehouse**, no projeto/OP selecionados. Cartões mostram saldo, reserva global, excedente e quantidades conferidas. O ADM registra responsável, recebimento, documento e datas; diferenças ficam em apuração, sem aceite automático do PCP. Registros são compartilhados, têm controle de versão e até 20 versões anteriores, e permanecem no histórico após a atualização do saldo. O filtro por OP não atribui origem ao estoque nem libera reservas de outros projetos. **Preparar cobrança** gera uma prévia de e-mail com os pendentes do recorte; **Exportar recorte** leva as conferências ao Excel. Auditoria de entregas e critérios anteriores ficam em seções expansíveis. O portal não movimenta o SAP.

MB51-125: os Scrap Forms **datados de 01/10/2026 em diante** incluem **Luis Gomes (Gerente de PCP)** na **4ª aprovação**, antes do Financeiro. Para os formulários anteriores, o Financeiro volta à 4ª posição. O portal usa a data do formulário para exibir os responsáveis, verificar pendências e gerar a via para assinatura. Os PDFs originais e as aprovações recebidas ficam preservados no histórico.

MB51-94: em **GRÁFICO → Enviar por e-mail**, a opção **KPIs e critérios de cálculo** vem ativada. A prévia, o rascunho Outlook, o texto copiado e a abertura no programa de e-mail incluem os indicadores da mesma BOM e das mesmas OPs. O relatório apresenta conclusão das OPs, atendimento no portal e pela conciliação BOM × MB51/SCRAP, marcações OK, cobertura do 7000, envio do 2000 e reposição, com critérios e fontes. Leitura sem data fica identificada; saldo desconhecido não confirma ausência de pendências. É possível desmarcar a opção antes de preparar o e-mail.

MB51-93: etiqueta com cabeçalho BYD, faixa vermelha e VIN em destaque. O campo **Part number do chassi**, junto à prévia, fica editável antes da impressão. O valor informado substitui o automático no PDF daquele VIN. **Aplicar aos selecionados** replica a correção somente aos VINs selecionados no filtro; **Usar automático** restaura o código da fonte para o VIN em prévia. Essas edições valem para a impressão atual. O cadastro compartilhado por BOM continua restrito ao ADM.

MB51-92: em **BOM × VIN → Etiquetas de chassi**, selecione os VINs e use **Abrir para imprimir** ou **Baixar PDF**. O modelo acompanha a BOM. O VIN vem do controle de chassi e o P.N. vem da coluna Material do cabeçalho da OP na COOIS, por ordem exata. Não se usa um componente da BOM como P.N. do chassi.

Formatos: A4 paisagem (uma etiqueta), A4 retrato (duas por folha) e papel de etiqueta 150 × 100 mm, com 1 a 10 cópias por VIN. Imprima em tamanho real (100%). A seleção respeita os filtros visíveis. VIN incompleto bloqueia a impressão; códigos conflitantes na COOIS exigem informar o P.N. confirmado no campo da etiqueta.

Quando a COOIS não trouxer o P.N., o ADM pode salvar um cadastro compartilhado por BOM em **Cadastro para OPs sem part number na COOIS**. A referência enviada `BC22S02 (1268) / 19006834-00` só se aplica àquele modelo e lote. Consulta imprime, mas não altera o cadastro. A ligação entre OP e VIN conserva a regra de sequência da aba existente.

MB51-85: o botão **Anexar PDF assinado** aparece no formulário emitido também para o perfil Consulta, nos Scrap Forms e no FO.FI.C.007. Escolha o arquivo e confirme em **Salvar esta versão**; baixar antes não é obrigatório.

Essa permissão permite somente devolver uma versão assinada. O servidor confere as assinaturas do próprio PDF, mantém o conteúdo do formulário, preserva as assinaturas anteriores e guarda o histórico. Criar, editar, reabrir, excluir, gerar PDF e alterar dados SAP continuam com as permissões anteriores.

Validação isolada: `npm run test:scrap-return` usa somente documentos e certificados fictícios gerados durante os testes, sem rede nem dados de produção.




### PDFs e assinatura manual (MB51-151)

Scrap Form e FO.FI.C.007 novos têm quadros de aprovação sem campos automáticos. No Adobe Acrobat Reader, use **Usar um certificado → Assinar digitalmente** e selecione seu quadro. Downloads individuais, ZIP, prévia e anexos de e-mail usam a mesma preparação para assinatura manual.

PDFs assinados não são regravados. O reparo conhecido do índice é incremental e conserva os bytes assinados. PDFs legados que já chegaram regravados podem receber cópia de continuidade sem campos vazios, com o original intacto anexado e as aprovações anteriores identificadas como histórico. As verificações de conteúdo, certificado e novas assinaturas continuam ativas. O histórico guardado não é substituído por downloads.

MB51-152: PDFs que receberam apenas campos automáticos vazios após a última assinatura íntegra voltam à revisão assinada original no download. A recuperação compara todos os objetos anteriores e verifica as assinaturas antes e depois; outras alterações, assinaturas novas e restrições do documento impedem essa recuperação automática. O arquivo armazenado e o histórico continuam preservados.
