# Robô SAP (pasta robo-sap)

O robô roda no Windows, com o SAP aberto e logado. Ele roda a MB51 (BR02, movimentos 261/262, do dia 1 do mês anterior até hoje), exporta a lista e grava na aba MB51 da planilha por um App da Web do Apps Script. O portal não muda: depois é só clicar em **Atualizar dados**.

- `robo-sap.js` é o robô, em JScript do Windows Script Host; não precisa instalar nada.
- `Robo SAP.cmd` abre o robô; `config.txt` guarda URL, chave, centro, meses e layout.
- `apps-script.gs` é colado em Extensões → Apps Script da planilha. Ele só grava com a chave, só nas abas permitidas, e guarda a aba anterior em "<aba> (anterior)".
- A chave fica só nos arquivos entregues ao usuário. Aqui no repositório ela é `TROQUE-ESTA-CHAVE`.
- Testes: `tests/robo-sap.test.cjs` cobre a leitura da lista do SAP, os números e o Apps Script.

---

# MB51-232 — BOM com tudo concluído não manda e-mail

- **E-mail automático do BOM × OP:** quando todas as OPs da BOM estão Concluídas, ela não recebe mais o e-mail do dia, mesmo marcada em produção. A situação conferida na própria rodada já conta.
- **Volta sozinho** se uma OP voltar para Aguardando Warehouse ou se entrar OP nova na BOM.
- Em **Atualizar saldos**, a BOM aparece como "Tudo concluído, sem e-mail". O botão "Enviar por e-mail" do BOM × OP e o teste continuam funcionando.
- Não precisa baixar o conector de novo por causa desta versão.

---

# MB51-231 — Robô lê a MB51 com o layout que a pessoa usa

**Conector novo:** baixe de novo em Atualizar saldos.

- **Erro corrigido:** o robô recusava a MB51 quando o layout do SAP não tinha a coluna UM básica. A conta usa a unidade da BOM, como já fazia com a planilha e com o arquivo enviado. Se a coluna existe e vem vazia, continua sendo erro.
- **Mensagem direta:** quando falta outra coluna, o robô diz qual é.
- **Cópia das OPs:** se outro programa estiver segurando a área de transferência, o robô tenta de novo algumas vezes e depois usa o clip do Windows. Antes parava na primeira falha.
- **Estorno de consumo a mais** continua exigindo a UM básica: sem ela, o item aparece bloqueado, com o motivo.
- **BOM × OP mostra o dia do último lançamento** das OPs na MB51 lida, quando nem o robô nem um arquivo enviado trouxeram a MB51 de hoje. Consumo feito no SAP depois desse dia ainda aparece como falta.

---

# MB51-230 — O que o site recebe vale em todas as abas

- **Enviar MB52 nova**, em Atualizar saldos. Lê a exportação do SAP com um ou vários depósitos (7000, 7001, 2000 e 1500, centro BR02). Cada depósito do arquivo **substitui por inteiro** o saldo anterior. Arquivo mais antigo que o atual, ou com menos de 70% dos materiais, pede confirmação.
- **Saldo recebido não vence mais em 12 horas.** Depois da primeira MB52 recebida nesta versão, do robô ou em arquivo, o depósito não volta para a aba da planilha. Retratos gravados antes desta versão seguem a regra antiga até chegar uma MB52 nova.
- **MB51 enviada vale também** no Saldo × Projetos, na consulta de MIGO da OP e no CHECK BOMS. Antes só entrava no BOM × OP.
- **Nada consumido se perde:** a MB51 nova soma ao que já estava lançado, pelo número do documento, e o mesmo documento conta uma vez. OP em que a planilha não traz o número do documento fica só com a planilha.
- A planilha Google continua só para leitura: o site não grava nela.

---

# MB51-229 — Robô usa só o SAP que o usuário abrir

**Conector novo:** baixe de novo em Atualizar saldos.

- **Erro corrigido:** ao escolher a sessão, o robô aceitava a tela de login do SAP como se fosse a tela inicial. Com uma tela de login aberta na frente da sessão logada, ele trabalhava na tela errada. Uma conexão caída também parava a busca. Agora ele olha todas as janelas e só usa sessão com usuário logado (`SapWindow` e `ConnectSAP` em `worker.vbs`).
- **Não abre mais o SAP sozinho.** Quem abre e entra é o usuário. Se estiver fechado ou na tela de login, o robô espera 3 minutos e segue sozinho (`sap-login.vbs /esperar`). O modo antigo continua na opção **Abrir o SAP e entrar sozinho**, desmarcada.
- **Testar SAP** na janela do robô, ou `Testar-SAP.cmd`: mostra a resposta do próprio SAP (conexão, servidor, script desligado ou não, se lê e se escreve). Não faz login, não aperta Enter e não mostra usuário nem senha. Se o SAP não aparece em 32 bits, tenta 64 e guarda o que funcionou.
- **Mensagens separadas** para SAP fechado, tela de login, ocupado, conexão caída, script desligado e tela não entregue. Antes quase tudo virava a mesma frase.

---

# MB51-228 — Visual de vidro, igual ao site Falta de Material

Só aparência. Nenhuma conta, rota, permissão ou texto de regra mudou.

- **Mesmo desenho do Falta de Material** em todas as abas: fundo titânio no claro e grafite no escuro, quadros de vidro, botões e situações em pílula, letra Inter. Azul só em botão, link e opção escolhida.
- **Menu de módulos preso no topo** ao rolar, no computador. No celular e no tablet ele sobe com a página para não cobrir a lista.
- **Letras menores aumentadas** para 13,5 a 14 px. No menu de 1366 px tudo cabe em uma linha.
- **Tela de entrada e página de erro** no mesmo estilo (`worker/auth.ts`, `worker/server-errors.ts`).
- O estilo final fica em `app/vidro.css` (era `app/ficha.css`), carregado por último, e as cores em `app/theme.css`. A fonte Barlow saiu; entrou a Inter, com a licença em `public/licenses/Inter-OFL.txt`.

---

# MB51-227 — E-mail do dia depois da MB51 enviada

O e-mail do BOM × OP só saía no fim da rodada do robô. Sem o script do SAP não há rodada, então ele parou.

- **Depois de Enviar MB51 nova**, quando a conferência das OPs termina, o portal monta os e-mails do dia com as mesmas pessoas e as mesmas BOMs em produção. O Outlook do computador com o robô envia. O robô não toca no SAP para isso.
- **Um por BOM em cada dia**, como antes. Enviar outra MB51 no mesmo dia não repete.
- **Robô fechado, ocupado ou antes da hora escolhida:** o pedido fica guardado e sai sozinho quando der, só no mesmo dia. O de ontem não vale hoje.
- Ação `email-after-file` em `worker/stock-updater.ts`.

---

# MB51-226 — Enviar a MB51 nova e ver o que mudou em cada OP

**Atualizar saldos → Situação das OPs → Enviar MB51 nova** recebe a MB51 exportada do SAP (.xlsx, .xls, .csv ou .txt, até 50 MB). O site confere os itens de cada OP com a BOM, decide se a situação muda e mostra o resultado. Não depende do robô nem do conector.

- **Lê o arquivo no navegador** e fica só com 261 e 262 de BR02 das OPs cadastradas no BOM × OP. Precisa de Ordem, Material, Quantidade, Tipo de movimento, Centro, Doc.material e Item doc.material. UM básica não é obrigatória.
- **Soma, não substitui:** entra na mesma união de leituras do BOM × OP (robô, Google Sheets e arquivo), sem contar o mesmo documento duas vezes. Fica guardada no site para todos, compactada, em `sap:mb51-arquivo`.
- **Resultado:** OPs que mudaram de situação, OPs com consumo novo na mesma situação, itens com antes, agora e quanto falta, OPs iguais e OPs que não estão no arquivo.
- **Verde volta para amarela** só com a BOM em produção e a OP inteira num arquivo mais novo que a marcação. Inteira quer dizer que o arquivo traz tudo o que o site já conhecia da OP. Exportação filtrada só soma. A hora é a do arquivo.
- **Estorno de consumo extra** não usa o arquivo: ele continua valendo só com a MB51 lida pelo robô.
- Regras em `lib/mb51-file.ts` e `lib/order-changes.ts`, tela em `app/mb51-upload.tsx`.

---

# MB51-225 — MIGO guiada e conferência das OPs com a COOIS

**Atualizar saldos → MIGO guiada** ajuda quem lança a MIGO à mão. O portal só copia texto e mostra a lista; não fala com o SAP e não registra nada.

- **Mesma fila do robô** (`migoOrders`, com a escolha de Quais OPs consumir), sem a espera de 24 horas depois de um erro. OP verde e OP reaberta sem liberação continuam fora.
- **Copiar OP, Copiar Recebedor e Copiar o depósito:** o Recebedor é o número da OP repetido em uma linha por peça em aberto. O depósito é 7000 para BC12 e 7001 para BC10.
- **Peças que devem ficar vermelhas:** sem saldo, ou com saldo menor que o que falta consumir. Usa a mesma conta do BOM × OP e desconta o que as OPs feitas nesta tela já levaram. Quem decide é o Verificar do SAP.
- **Feito, próxima OP:** guarda a marca e já copia a OP seguinte. A OP feita sai da fila até uma MB51 mais nova ler aquela OP, ou por sete dias no máximo. **Não foi feita** desfaz.
- OP em que só falta peça sem saldo é pulada.
- **Deixar por cima do SAP** abre a tela numa janela pequena que fica sobre as outras (Chrome e Edge).
- Regra em `lib/migo-guide.ts`, tela em `app/migo-guide.tsx`, fila em `GET /api/stock-updater?report=GUIDE` (só ADM).

**Atualizar saldos → Conferência das OPs** compara a aba COOIS da planilha com as OPs de cada BOM do site e mostra por que cada OP entra ou não na MIGO.

- **COOIS × BOM × OP:** quantas OPs há dos dois lados e quais faltam, sobram, têm outra versão ou estão em duas BOMs. A OP que a COOIS repete conta uma vez. A comparação usa o número da versão no nome da BOM.
- **Contar a partir de:** começa em dezembro de 2026, pela data de conclusão base. OP mais antiga fica fora da conta e não vira diferença.
- **Colocar no site:** acrescenta à BOM as OPs abertas que só estão na COOIS, depois de confirmar.
- **OPs abertas na COOIS sem BOM no site:** o robô não consome OP que não está em nenhuma BOM.
- **Motivo de cada OP:** próxima rodada, espera a vez, não iniciada, amarela só do portal, reaberta, vazia ou com erro há menos de 24 horas, só peça sem saldo, concluída ou modelo sem consumo automático. Sai da mesma função que monta a fila (`migoOrders`), com o último resultado da MIGO.
- **ENTE ou LOCK:** a conferência avisa quais OPs em aberto no site já estão encerradas no SAP.
- **Lançar também nas OPs que estavam Concluídas:** desligado de fábrica. Ligado, vale para 10, 20, 30 e Todas.
- Regra em `lib/order-audit.ts`.

**Modo arquivos no conector Windows (precisa baixar o conector de novo):**

- Marcando **Usar os arquivos que eu exporto**, o robô não abre, não clica e não fala com o SAP. Ele lê a MB51 e a MB52 que o usuário exportou em Downloads, na pasta do SAP GUI ou na Área de Trabalho.
- Um arquivo da MB52 com 7000, 7001, 2000 e 1500 serve aos quatro depósitos. Planilha com mais de uma aba é ignorada.
- Pergunta antes de enviar quando faltam OPs na MB51 ou quando o relatório encolheu mais de 40%. Sem a coluna UM básica, explica o layout a usar. O mesmo arquivo nunca é enviado duas vezes para o mesmo relatório.
- O conector deixa de anunciar MIGO, CO11N e estorno. A rodada vira MB51 e depósitos, e no fim dela a situação das OPs e o e-mail do dia seguem como antes.

**Login do SAP no conector Windows (precisa baixar o conector de novo):**

- O login roda por fora da janela do robô. Antes a janela congelava enquanto o SAP não respondia, sem limite de tempo.
- A janela e o site mostram a etapa: abrindo o SAP Logon, abrindo a conexão, preenchendo, esperando entrar.
- Passados 4 minutos o robô desiste, avisa a etapa em que parou e volta a atender o site.
- Tela de login já aberta da mesma conexão é reaproveitada, em vez de abrir mais uma. Se o login falhar, o robô fecha a que abriu e, por 10 minutos, só confere se alguém entrou à mão.
- Servidor SAP com o script desligado (`sapgui/user_scripting = FALSE`) agora é dito com todas as letras. A janela abre, mas o robô não enxerga nenhuma sessão.
- Login recusado pelo SAP ou senha vencida não é tentado de novo sozinho, para não bloquear o usuário. Volta ao salvar um login novo, no teste manual ou quando há uma sessão aberta à mão.

---

# MB51-224 — Amarela se falta, verde se não

O portal confere cada OP do BOM × OP com a MB51 e pinta sozinho.

| Situação da OP na MB51 | Cor |
|---|---|
| Todos os materiais da BOM consumidos, ou com OK manual | Verde (Concluída) |
| Falta algum material e já houve consumo, ou o chassi está na linha | Amarela (Aguardando Warehouse) |
| Nenhum consumo e sem chassi na linha | Não iniciada |

- **Quando roda:** no fim de cada rodada do robô, ao abrir o BOM × OP com a senha de ADM (a cada leitura da MB51 ou OK manual) e no botão **Conferir todas as OPs agora**, em Atualizar saldos → Situação das OPs. Esse botão não abre o SAP.
- **Verde que volta para amarela:** só em BOM marcada em produção, e só depois que o robô ler a OP no SAP de novo. O portal põe a OP na próxima MB51 e decide com essa leitura.
- **O que a equipe decide vale:** se ela fechar de novo uma OP que o robô reabriu, ou tirar o verde que ele pôs, ele não insiste. OP reaberta para Não iniciada é conferida outra vez.
- **MIGO:** OP que estava verde e voltou para amarela não é lançada no SAP sozinha, nem em 10, 20, 30 ou Todas. Precisa da marca da equipe no BOM × OP, ou de um pedido daquela OP.
- **Antes:** a situação só andava para a frente, a OP precisava de 5 materiais consumidos para começar e a verde com falta continuava verde.
- Regra em `lib/op-auto-status.ts` e gravação em `worker/op-auto.ts`. O conector Windows não mudou.

---

# MB51-223 — BOMs em produção no e-mail automático

Em **Atualizar saldos → E-mail do BOM × OP** há a lista **BOMs em produção**: a marcada recebe o e-mail do dia, a desmarcada não.

- **Antes:** a BOM só entrava no e-mail se tivesse OP em Aguardando Warehouse, ou concluída pela MIGO nas últimas 24 horas. Uma BOM com OPs só concluídas e não iniciadas ficava de fora sem aviso.
- **Agora:** a BOM marcada sai todo dia, mesmo só com OP concluída. Se não houver nenhuma OP em Aguardando Warehouse ou Concluída, não há o que mostrar, e a tela diz qual BOM ficou sem e-mail.
- **Sem escolha salva:** fica marcada a BOM que ainda tem OP em aberto, menos o BC22, que saiu de produção. A regra está em `inProduction` (`worker/email-parcels.ts`).
- **Enviar agora o que falta:** monta só os e-mails das BOMs marcadas que ainda não saíram hoje, com os dados que o site já tem. Não abre o SAP e não procura consumo extra.
- A escolha vale só para o e-mail. A MIGO, a MB51, a situação das OPs e o BOM × OP continuam iguais.
- O conector Windows não mudou.

---

# MB51-222 — Preto e azul

O portal passou a usar preto e azul, no claro, no escuro e na tela de entrada.

- Topo preto, aba aberta, marca, ícone da página e botões principais em azul. Página branca (ou preta, no escuro).
- As cores ficam em `app/theme.css`. Os três blocos (claro, escuro e "segue o sistema") precisam mudar juntos. A tela de entrada tem as próprias cores em `worker/auth.ts`.
- Classes A, B e C em preto, azul e azul claro, iguais no BOM × OP e no Inventário.
- Verde, âmbar e vermelho só dizem situação e alerta.

---

# MB51-221 — Autoria no rodapé

O rodapé do portal mostra "Desenvolvido por Wesley Ribeiro · Produção" em todas as abas (em inglês, "Developed by Wesley Ribeiro · Production").

---

# MB51-220 — Acabamento do portal

Mudança só de aparência e de texto. Nenhuma consulta, cálculo, botão ou permissão mudou.

- **`app/ficha.css`** é a última camada de estilo (carregada por `main.tsx` depois de `visual.css`). As cores ficam nas variáveis de `app/theme.css`, em claro e escuro.
- **Letra Barlow** (e Barlow Semi Condensed nas tabelas), servida pelo próprio portal em `app/fonts/`. Licença OFL em `public/licenses/Barlow-OFL.txt`.
- **Topo** em azul-aço, com as abas em uma linha e separadas por grupo. O Assistente PCP virou botão do topo e não cobre mais as tabelas.
- **Faixa da BOM** dividida por linhas: BOM ativa, cadastro e última leitura.
- **Indicadores** em uma régua só, no lugar de cartões soltos. Tabelas mais compactas, cantos retos, nenhuma letra abaixo de 12px.
- **Textos**: títulos repetidos e frases longas saíram. As abas deixaram de ser escritas em maiúsculas ("Check BOMs", "Warehouse", "Scrap Form"; "7000 / 7001 × PROJETOS" virou "Saldo × Projetos").
- **Tela de entrada** com as mesmas cores.

---

# MB51-219 — Queda da conexão do SAP: o robô percebe, entra de novo e continua

- Erro **"connection to partner ... broken / WSAECONNRESET 10054"**: quem corta é o servidor do SAP ou a rede. O robô não evita a queda, mas agora não perde a fila por causa dela.
- Caiu **antes do Registrar**: nada foi gravado naquela OP. Com o login do SAP salvo (`Configurar-Automatico.cmd`), ele espera 30 segundos, entra de novo e segue com as OPs que faltam. A OP que derrubou volta uma vez, no fim da fila; se derrubar de novo, fica para a próxima rodada. Cinco quedas na mesma rodada param tudo.
- Caiu **com o Registrar já enviado**: ninguém sabe se o SAP gravou. Os registros ficam travados até você conferir na MB51, como antes.
- `sap-queda.ps1`: o aviso do SAP segura o robô até alguém clicar em OK. Quando a tela para de andar, este script procura **só esse aviso** (janela do SAP com o texto da conexão) e clica em OK. O que fechou fica em `%LOCALAPPDATA%\WBYD-Atualizar-Saldos\quedas-sap.log`.
- Em Consumo na MIGO, o site mostra as quedas das últimas 24 horas: horário, OP e **passo exato** (abrir a OP, rolar, Enter, Verificar, ordenar, Registrar).
- O robô não mexe mais no tamanho da janela do SAP.
- Item de estorno interrompido por queda não espera mais 24 horas para tentar de novo.
- **O conector do Windows mudou**: baixe o novo em Atualizar saldos.

---

# MB51-218 — MB51 do robô só com as OPs do BOM × OP

- O robô coloca no campo **Ordem** da MB51 só as OPs das BOMs do **BOM × OP** que ainda não estão Concluídas. A COOIS não entra mais nessa escolha: com a COOIS antiga, OP nova do BOM × OP ficava de fora da leitura.
- Em Atualizar saldos, o cartão **OPs do BOM × OP** mostra quantas vão para a MB51 e de qual BOM. **Ver as OPs** lista uma por uma. Os botões Importar COOIS e Ler COOIS da planilha saíram dessa tela, porque só serviam para isso. A COOIS da planilha continua no BOM × VIN e nas etiquetas.
- OP Concluída fica com a última leitura; se ainda tem item em aberto, o robô relê.
- Conector novo: depois de colar as OPs, confere no SAP que elas entraram no campo Ordem. Se outro programa mexeu na área de transferência, cola de novo; sem as OPs certas, não consulta. O conector anterior também funciona com a regra nova, só não faz essa conferência.

---

# MB51-217 — MIGO até a última linha, ordenando pelo Status e bem mais rápida

- **Corrigido: OP com mais de 400 linhas.** O robô parava na linha 400 e deixava o resto sem Recebedor e sem OK. Agora ele vai até a última linha que existe e para quando a lista acaba. Linha que a MIGO não deixa marcar é pulada e aparece no site com o motivo.
- **Vermelhos separados pela ordenação.** Depois do Verificar, o robô ordena a coluna Status (Ctrl+Shift+F4; se os verdes ficarem em cima, Ctrl+F4), tira o OK só do bloco vermelho no topo e verifica de novo. Se o SAP não ordenar, ele lê a lista inteira, como antes.
- **Menos passadas e leitura por página.** Uma passada para preencher, o bloco vermelho e uma conferência final. No SAP GUI 7.70 PL3 ou mais novo, a página é lida de uma vez (`GetObjectTree`); a primeira leitura é comparada com a normal e, se não bater, ele volta ao modo antigo sozinho.
- **Conferência final obrigatória.** Só registra se, da primeira à última linha, tudo que está marcado tiver a OP no Recebedor e o depósito da rodada, e nada tiver mudado depois. Linha que perdeu o Recebedor ou o OK é preenchida de novo.
- No site, OP com 400 linhas ou mais agora também recebe OK e fica verde quando tudo foi consumido. Lista cortada por conector antigo não fecha a OP.
- Rodada com mais de 5.000 linhas é entregue em partes; o resto segue sozinho.
- **O conector do Windows mudou**: baixe o novo em Atualizar saldos.

---

# MB51-216 — CHECK BOMS: consumo extra com e-mail e estorno na MIGO

- Novo painel **Consumo extra** no CHECK BOMS, só para o ADM com senha. **Analisar** compara a BOM do site com a MB51 que o robô leu no SAP e lista o que foi consumido a mais por OP. O SCRAP do 1500 fica fora da conta.
- O robô procura cada material na **caixa de entrada do Outlook** (90 dias): assunto, texto e nome dos anexos. Só lê; não marca, move nem apaga nada. Para o site vão assunto, remetente, data e o trecho que cita o material. O conteúdo de planilhas e PDFs anexados **não** é lido.
- Com e-mail, a linha fica para a pessoa decidir. Sem e-mail, pode ser estornada: **documento inteiro** (MIGO A03) quando o excesso é um lançamento inteiro, ou **262 na ordem** só com a quantidade que passou. Volta para o depósito de origem.
- **Estornar sozinho** é liberado depois do primeiro documento confirmado. Ele não lança: material fora da BOM (há uma opção para incluir), mais de 40 itens de uma vez, item que já foi estornado e voltou, leitura do Outlook incompleta, MB51 com mais de 3 horas e OP que não entrou na última MB51.
- O robô só grava se a linha marcada mostrar **262**. Sem confirmação do SAP, trava os próximos registros, como na MIGO.
- Material estornado não é consumido de novo pela MIGO automática. Se a BOM passar a pedir mais, ele é liberado.
- **O conector do Windows mudou**: baixe o novo em Atualizar saldos.
- Tabelas novas: `extra_runs` (últimas 20 análises) e `extra_reversals`.

---

# MB51-215 — Custo unitário sempre com duas casas

- Na Baixa em CC e no Scrap Form, o custo unitário vai sempre com **duas casas**: planilha Excel, Relatório de Avarias, Scrap Form incluído, MM60 e valor digitado (arredonda ao sair do campo). O servidor aplica a mesma regra ao salvar.
- O total de cada linha é quantidade × custo já arredondado, para a conta fechar no papel. Ao importar, a mensagem diz quanto o total ficou diferente do arquivo.
- Item que custa menos de meio centavo entra com R$ 0,01, porque zero seria "sem custo".
- Rascunho antigo com mais casas é arredondado ao abrir. Formulário já emitido e PDF importado ficam como estão.
- O conector do Windows não mudou.

---

# MB51-214 — Relatório de Avarias com valores

- O PDF do Relatório de Avarias com as colunas **Valor unit.** e **Valor total** entra na baixa com o custo do próprio relatório. Antes, os valores se misturavam com a descrição.
- Item sem valor no relatório ("---") recebe o custo da MM60, e o aviso diz quais foram.
- A linha VALOR TOTAL e a observação embaixo dela não entram na lista.
- Se o total de uma linha não bate com quantidade × unitário, vale o unitário e aparece um aviso.
- O número da rev.01 ("Nº Rel. 10/2026") também vai para o Remarks.
- O conector do Windows não mudou.

---

# MB51-213 — Baixa em CC pelo PDF do Relatório de Avarias

- **SCRAP FORM → Baixa em CC → Baixa pelo Excel ou PDF** aceita o PDF do **Relatório de Avarias** (FO.QA.A.049, rev.01 e rev.02). A baixa abre com o código, a quantidade (negativa = saída) e a descrição de cada linha da tabela de Rastreabilidade. O mesmo vale para **Importar Excel ou PDF** dentro da baixa.
- O custo unitário vem da MM60. Material que não está nela aparece no aviso, para digitar.
- O relatório não informa depósito nem centro de custo: entram os últimos usados. A barra **WH de todos os itens / Centro de custo de todos os itens** troca todos de uma vez e agora aparece em qualquer baixa com mais de um item.
- Remarks só diz o que está no relatório (número, segregado, aguardando descarte). Texto já digitado não é trocado.
- Quantidade que não der para ler fica vazia e é avisada. PDF escaneado (só imagem) não tem texto para ler: use o PDF salvo pelo Excel.
- Em **Adicionar PDFs**, o Relatório de Avarias não vira mais um formulário vazio: aparece o botão **Criar baixa em CC com estes itens**.
- O conector do Windows não mudou.

---

# MB51-212 — Cópia da MB51 e dos depósitos em Downloads

- A cada leitura, o robô salva o Excel do SAP na pasta **Downloads** do usuário do Windows: `WBYD_MB51.xlsx`, `WBYD_MB52_7000`, `WBYD_MB52_7001`, `WBYD_MB52_2000` e `WBYD_MB52_1500` (`.xlsx` ou `.xls`, conforme o SAP exportar).
- A leitura nova substitui a anterior. O robô só troca os arquivos `WBYD_` que ele mesmo cria. Com o arquivo aberto no Excel, a leitura nova sai com a hora no nome (`WBYD_MB51_14h05.xlsx`).
- Se a cópia falhar, a atualização do site segue normal e a janela do conector mostra o motivo.
- **Precisa do conector novo**: baixe em Atualizar saldos.

---

# MB51-211 — MIGO: escolher quais OPs de BC12 e BC10 consumir

- Em **Atualizar saldos → Consumo na MIGO** há a escolha **Quais OPs consumir**: **Só amarelas**, **Normal · BOM × VIN** (as amarelas e as OPs até o último chassi da linha), **10**, **20**, **30** ou **Todas**. Ela substitui o botão "Seguir a linha" e vale para simular, registrar e para a rotina de 1 hora. Nada muda até alguém escolher.
- Com 10, 20, 30 ou Todas entram também as OPs abertas que ainda não começaram. Ordem: amarelas e as da linha, depois pelo número da OP, alternando BC12 (7000) e BC10 (7001). Concluída nunca entra.
- A quantidade é **por rodada**. OP em que só falta peça sem saldo no depósito não ocupa a vez: volta quando o saldo aparecer. OP vazia ou com erro na MIGO tenta de novo em 24 horas.
- "Todas" vai em partes de até 100 OPs. Se o SAP não confirmar um registro, nenhuma outra parte é registrada.
- Trocar para 10, 20, 30 ou Todas com o registro automático ligado pede confirmação.
- O conector do Windows não mudou.

---

# MB51-210 — Situação da OP automática, BOM × OP preciso e e-mail uma vez por dia

- **Situação da OP**: no fim de cada rodada do robô (e ao abrir a BOM como ADM), a OP muda sozinha. **Não iniciada → Aguardando Warehouse** quando o chassi confirmado entra na linha (BOM × VIN) ou a MB51 já tem consumo de 5 ou mais materiais. **→ Concluída** quando a MB51 mostra todos os materiais da BOM consumidos. Só anda para a frente. Embaixo do botão aparece **Automático**, com o motivo ao passar o mouse.
- O que a equipe muda à mão vale: uma situação desfeita não volta sozinha. Se a MIGO ainda pede uma peça que não está na BOM do site, a OP não é concluída.
- **SAP**: a OP que ficou amarela só pela marcação do robô não é lançada na MIGO automática. Ela entra pela opção **seguir a linha**, quando alguém marca a OP à mão, ou uma por vez em Atualizar saldos.
- **BOM × OP**: OP que o robô consultou no SAP e que não tem nenhum movimento é consumo zero confirmado. Enquanto não começa, sai de Diferenças e de Conferir dados. No CHECK BOMS, a busca por part number responde **Não** em vez de Conferir.
- **E-mail do BOM × OP**: um por BOM por dia, depois da primeira rodada completa a partir do horário escolhido (padrão 07:00), já com a situação nova das OPs. Se o Outlook falhar, tenta na rodada seguinte.
- A rotina de 1 hora continua com a MB51 e os depósitos mesmo quando não há OP para a MIGO.
- O conector do Windows não mudou.

---

# MB51-209 — FO.FI.C.007 numa página só até 40 itens

- **Baixa em CC**: com até 40 itens, a tabela, os REMARKS e as quatro assinaturas saem na mesma página. Antes, de 25 a 40 itens as assinaturas iam para uma segunda página.
- Acima de 40 itens, o PDF continua em blocos de 40, e as assinaturas ficam sempre embaixo do último bloco, sem página separada.
- Os PDFs já gerados não mudam: a devolução assinada continua sendo conferida com o PDF guardado. Para usar o formato novo num formulário que ainda não foi assinado, reabra e gere o PDF de novo.

---

# MB51-208 — Arquivo do SAP incompleto e KOB1 cortada

- O erro **"Bad compressed size: 0 != 282"** aparecia quando a exportação do SAP parava antes do fim: o arquivo existe, mas falta o índice que fica no final. Agora, em todas as abas que leem planilha, a mensagem diz que o arquivo está incompleto e o que fazer.
- **CHECK BOMS → Enviar arquivos**: o aviso aparece dentro do quadro do arquivo com problema (KOB1 ou ZPP009), com o nome do arquivo escolhido ao lado do botão.
- **KOB1 com exatamente 5.000 lançamentos** (ou múltiplo) recebe um aviso, porque é o limite do SAP: o que ficou de fora aparece como sem consumo. Vale para o arquivo enviado e para a aba KOB1 do Sheets.

---

# MB51-207 — Part number em todas as OPs (CHECK BOMS)

- No CHECK BOMS, acima da lista de OPs, há a busca **Part number nas OPs**. Digite o código (com ou sem traço), um pedaço dele ou a descrição e veja uma tabela com uma linha por OP da BOM selecionada: **Sim**, **Parcial**, **Não**, **Conferir** ou **Fora da OP**.
- Quem responde é a **MB51** (261 − 262), sem o SCRAP do depósito 1500, que aparece na observação. A KOB1 fica em outra coluna: quando ela ainda está zerada e a MB51 já tem o consumo, a resposta é Sim.
- OP sem leitura na MB51 aparece como **Conferir**, nunca como Não. Se a MB51 não trouxer a OP mas a KOB1 tiver consumo, a resposta usa a KOB1 e avisa.
- Dentro da OP, quando a busca deixa um material só, o botão **Ver … em todas as OPs** abre a mesma tabela. **Exportar Excel** leva a tabela com os documentos da MB51.

---

# MB51-206 — O robô envia o e-mail do BOM × OP, e cada OP traz os itens OK e em falta

**E-mail automático = o do botão "Enviar por e-mail" do BOM × OP**
- No fim da rodada, o servidor deixa um pedido. O portal aberto com a senha de ADM (qualquer aba, em qualquer módulo) monta um e-mail por BOM com `lib/grafico-model.ts`, o mesmo código da janela do GRÁFICO: gráficos em PNG, materiais a enviar, SCRAP, fontes e planilha em anexo. O robô só entrega ao Outlook.
- Assim o automático lê as mesmas fontes da tela, inclusive a MB51 importada neste navegador. Montar no servidor daria outro número.
- As pessoas são as do BOM × OP (Para e Cópia salvos no navegador). Endereço de fora de byd.com só entra depois de confirmado em Atualizar saldos.
- Entra a BOM com OP em Aguardando Warehouse ou registrada na rodada. Só sai se um item ou status mudou desde o último envio dela.
- Sem nenhuma aba aberta em 1 minuto, o conector abre o portal no navegador padrão, uma vez por rodada. Sem ninguém como ADM em 3 horas, o pedido vence e a tela avisa.
- Se a MB51 ou um depósito falha, os outros relatórios da rodada continuam.
- O e-mail montado no servidor (MB51-200 a 203) saiu.

**Itens OK e em falta de cada OP**
- Todos os materiais da BOM contra a MB51 (261 − 262), sem marcação manual. No e-mail: quantos OK, quantos em falta e os primeiros materiais. Na planilha: abas `Situacao_por_OP` e `Itens_por_OP` (material × OP, com OK ou FALTA).
- OP que a equipe marcou como Concluída e ainda tem item em aberto aparece como "Concluída, em aberto na MB51", e o robô relê essa OP na MB51 seguinte.
- Precisa do conector novo no Windows (envio com imagens e anexo).

---

# MB51-205 — Acentos do e-mail automático

- O e-mail enviado pelo robô chegava com "Â·" e "Ã§": o Windows lia a resposta do site em outra codificação. Agora a resposta diz que é UTF-8 e só usa ASCII, então vale também para o conector já instalado.

---

# MB51-204 — E-mail do GRÁFICO: SCRAP das OPs e fontes legíveis

- Nova seção **SCRAP das OPs**, por material e OP, só com as OPs do e-mail: o que saiu do **depósito 1500** na MB51 (261 − 262), o que está em **SCRAP FORM** no portal e o que a OP consumiu **acima da BOM**. Pode ser desmarcada em "O que vai no e-mail".
- O consumo do 1500 já faz parte do líquido da OP: a seção só mostra em separado, nada é somado de novo. Quando a BOM só fecha contando a peça do 1500, a linha avisa.
- Situações: Conciliado, Lançado no 1500 (classe C não precisa de SCRAP FORM), Lançado junto na OP, Sem SCRAP FORM, Sem saída do 1500, Quantidade diferente e Acima da BOM. Rascunho de SCRAP FORM não conta.
- Material que passa da BOM em mais da metade das OPs sai da lista e vira aviso: a diferença é da BOM, não SCRAP.
- **Fontes e atualização dos KPIs**: uma linha por MB51 lida (arquivo importado, Google Sheets, robô SAP), com quantidade e hora de cada uma, mais o SCRAP do 1500, os SCRAP FORM e o saldo do 1500. Saiu a linha "SCRAP conciliado · Leitura não informada".
- Código: `lib/scrap-orders.ts`; `mb51Sources` em `lib/automatic-client.ts`.

---

# MB51-203 — Fim da rodada: BOM × OP atualizado e um e-mail por BOM

- A ordem da rodada é MIGO → BOM × OP (faltas, OK e cor da OP) → MB51 → depósitos → **um e-mail para cada BOM**. Também vale para "Atualizar tudo" e para a atualização automática, que terminam na MB51 e nos depósitos.
- Entra a BOM que tem OP em **Aguardando Warehouse** ou OP registrada na rodada. Cada e-mail traz só as OPs, as faltas e os gráficos daquela BOM.
- BC12 e BC10: a falta é a que a MIGO deixou. BC22 não passa pela MIGO do robô: a falta é BOM − MB51, com as regras da aba Warehouse (item com OK, KIT e peça removida ficam fora).
- Só sai a BOM em que algo foi registrado ou a falta mudou desde o último envio dela.
- O saldo do 2000 é sugerido uma vez só na rodada, mesmo quando duas BOMs pedem o mesmo material.
- Os e-mails da rodada são montados juntos (`email_outbox`) e o Outlook envia um por vez. Se ele cair no meio, a tela diz o que saiu e o que ficou, e o que ficou volta na próxima rodada.
- "Ver como fica" e "Enviar teste para mim" usam a BOM escolhida.
- O conector é o mesmo do MB51-202.

---

# MB51-202 — Seguir a linha, CO11N, gráficos no e-mail e MB51 direto no BOM × OP

**E-mail de faltas com gráficos**
- O e-mail automático leva o status de cada OP e os materiais atendidos por OP (com A, B e C), de até 4 BOMs da rodada. São células coloridas no corpo da mensagem, sem imagem nem anexo, para o Outlook não bloquear.

**MB51 do robô no BOM × OP**
- Quando o robô grava uma MB51 nova, o BOM × OP aberto se atualiza sozinho, sem apagar a tela. Os depósitos da aba de faltas também.
- A consulta inclui as OPs que a MIGO acabou de lançar, mesmo que a COOIS do robô esteja desatualizada.
- As OPs que saem da consulta (concluídas) mantêm a última leitura, até 30 mil linhas.

**MIGO seguindo a linha (Atualizar saldos → Consumo na MIGO)**
- O servidor cruza o controle de produção importado com a COOIS e acha, em cada BOM BC12/BC10, o último chassi que entrou na linha com OP. As OPs até ele entram na fila da MIGO, junto com as amarelas.
- Começa desligado: primeiro "Ler a linha agora" mostra as OPs, depois "Seguir a linha" liga. A lista depende do último controle importado no BOM × VIN.
- Vínculo previsto entra na MIGO, marcado como "prevista". Na CO11N, nunca.
- Depois do registro, a OP fica amarela se faltou algo e verde se não faltou nada. OP que a MIGO mostra vazia espera 24 h para ser consultada de novo.

**Apontamento na CO11N (Atualizar saldos, só ADM)**
- Uma OP por vez, só OP de BOM do site. "Conferir" digita a OP, dá Enter e mostra os campos sem gravar. "Registrar" libera depois da conferência da mesma OP, por 24 h.
- O robô só grava com a OP na tela, quantidade boa 1 e nenhum aviso, erro ou janela do SAP. Só a mensagem de confirmação conta como apontada. Sem ela, todos os registros travam até alguém conferir e liberar.
- Uma OP apontada pelo robô não é apontada de novo.
- Código: `lib/line-orders.ts`, `worker/line-orders.ts`, `worker/co11n.ts`, `app/line-follow.tsx`, `app/co11n-panel.tsx` e `RunCo11n` em `stock-connector/worker.vbs`.
- Precisa do conector novo no Windows.

---

# MB51-201 — MIGO: Recebedor é sempre a OP

- Depois de preencher, o robô relê **todas** as linhas, marcadas ou não. O **Recebedor** tem que ser o número da OP e o **Depósito**, o da rodada. A linha errada é preenchida de novo e volta para o consumo.
- Se o SAP não aceitar em duas tentativas, a linha é desmarcada, não é consumida e aparece no site com o motivo.
- Cada campo é conferido pelo nome técnico e relido logo depois de escrito, para um valor nunca cair na coluna vizinha.
- A leitura vai até a lista acabar de verdade, sem confiar só na contagem de linhas da tabela.
- Precisa do conector novo no Windows.

---

# MB51-200 — E-mail automático de faltas e visual novo

**E-mail de faltas (Atualizar saldos → E-mail de faltas, só ADM)**
- No fim da rodada MIGO → MB51 → depósitos, o site compara o que a MIGO deixou em falta com o BOM × OP (BOM − MB51) e com os saldos, e o conector envia o resultado pelo **Outlook clássico** do computador, com a conta de quem está logado. Nenhum serviço externo.
- O e-mail traz: o que falta por material, quanto transferir do 2000 (cada unidade sugerida uma vez só), diferenças entre BOM × OP e MIGO, OPs conferidas com o documento e OPs que precisam de conferência.
- Sai só em rodada completa com registro. Simulação e "Registrar esta OP" não enviam. Se nada foi registrado e a falta não mudou, não envia outro.
- Se a MB51 ou um depósito falhar, o e-mail ainda sai e diz o que ficou desatualizado. Cancelar limpa a fila inteira.
- Os destinatários são cadastrados na tela. Endereço fora de byd.com pede confirmação. "Enviar teste para mim" manda só para o próprio usuário do Outlook.
- Código: `lib/shortage-email.ts` (conteúdo), `worker/shortage-email.ts` (dados), fila em `worker/stock-updater.ts` (tipo EMAIL), `SendOutlook` em `stock-connector/worker.vbs`.

**Visual**
- `app/visual.css`, carregado por último, com as cores em `app/theme.css`: fundo neutro, sem degradê, brilho ou moldura dupla. Cor forte só para agir (azul) e para situação (verde, âmbar, vermelho).
- Topo claro no tema claro; PT/EN e sol/lua voltam a ser legíveis. A tela de login segue o mesmo desenho.

---

# MB51-199 — MIGO: verde consome, vermelho só desmarca

- Depois do **Verificar**, o robô lê o farol da coluna **Status** linha por linha, rolando a lista inteira. Linha **vermelha** (ou amarela) é desmarcada e fica em falta; linha **verde** é registrada.
- Antes ele dependia da lista de mensagens do SAP, que só mostra as primeiras linhas: numa OP com muitas faltas, desistia e ia para a próxima, deixando os verdes sem consumir.
- **Não há mais consumo parcial.** Se a linha pede 10 e só há 6, ela fica vermelha e não é consumida.
- O registro continua exigindo o "Documento está O.K." do SAP. Se o ícone do farol for desconhecido, o robô testa os grupos no Verificar para descobrir qual é o verde.
- Precisa do conector novo no Windows.

---

# MB51-181 — MB51 unificada, "Marcar tudo como OK" de volta e visual clássico

- **MB51 unificada no BOM × OP.** O site junta todas as MB51 que conhece: o arquivo do botão **Adicionar MB51**, o retrato do conector SAP e a aba MB51 do Google Sheets. Lançamento do SAP não muda (estorno é outro documento), então a união é sempre a visão mais completa. O mesmo Doc.material + Item + ano conta uma vez só, mesmo vindo em formatos diferentes (ex.: 4901995370 e 4901995370.0).
- **O arquivo importado não some mais.** "Adicionar MB51" guarda a exportação neste navegador e soma às anteriores. Ela continua valendo depois de recarregar a página ou clicar em Atualizar dados. Antes, ela valia só até a próxima atualização, e uma planilha mais antiga escondia os lançamentos novos (ex.: OP 19000004752, mangueira 18191108-00 lançada em 11/12).
- **Marcar tudo como OK** voltou ao cabeçalho do BOM × OP (só ADM), marcando os itens pendentes da lista filtrada.
- **Visual:** volta o cabeçalho clássico (abas numa linha, sem ícones) e o estilo de antes, sem perder a busca Ctrl K, o botão Aa e o Assistente PCP.

---

# MB51-167 — MB51 e saldos do conector antigos não escondem mais a planilha

- Quando o banco tem um retrato da MB51 (ou de um depósito) enviado pelo conector SAP de "Atualizar saldos", o site usava esse retrato e ignorava a planilha Google. Depois da troca de conta, o banco novo veio com um retrato antigo, e o que o Robô SAP gravava na planilha não aparecia.
- Agora o retrato do conector só vale por **12 horas**. Mais velho que isso, o site lê a planilha (o que o robô atualiza). Se o Google falhar, o retrato antigo ainda é usado em vez de deixar a tela vazia.

---

# MB51-166 — MB51 sem a coluna UM também fecha o item no BOM × OP

- A MB51 do robô não traz a coluna "UM básica", e a regra da MB51-160 exigia essa coluna para a MB51 passar à frente da ZPP009 colada. Resultado: nada fechava (ex.: OP 19000004197, 45 itens pedidos ao 2000 quando o SAP tinha 2).
- Agora a quantidade da MB51 conta mesmo sem a coluna, porque ela já vem na UM básica. Continua bloqueando: unidade informada diferente da do componente, aviso de dados da MB51 e estorno maior que a saída.
- O caso OP 4031 passa a fechar pela MB51 os componentes lançados; o que não tem lançamento segue pela ZPP009.

---

# MB51-165 — SCRAP FORM: Trazer do site antigo (com assinaturas e PDFs)

- Botão **Trazer do site antigo** na lista de Scrap Forms (só ADM). Informe o endereço do portal antigo (`…workers.dev`) e a senha de ADM de lá, clique em **Conferir** e depois em **Trazer**.
- Cada Scrap Form e cada baixa em CC vem com o **mesmo id e número**, a situação, as assinaturas (com os IDs digitais conhecidos), PR/PO, data de envio e **todas as versões dos PDFs**, conferidas por tamanho e SHA-256.
- Substitui aqui só cópias: o rascunho com o mesmo número criado pelo Importar Excel e o formulário que entrou por Adicionar PDFs com um PDF idêntico a uma versão do antigo. Qualquer outro formulário com o mesmo número fica como está e aparece como conflito.
- Um formulário por vez (limite do Worker). Repetir não duplica: o que já veio aparece como "Já trazido". O contador volta ao maior número que existe aqui. Nada do site antigo é alterado, e a senha não fica guardada.

---

# MB51-164 — SCRAP FORM: Importar Excel recria os Scrap Forms com o mesmo número

- Novo botão **Importar Excel** na lista de Scrap Forms (Analista e ADM). Ele lê o arquivo do próprio botão **Baixar Excel** (abas "Formulários" e "Itens").
- Cada Scrap Form volta com o **mesmo número** (SCRAP-aaaa-nnnn), a data, os itens (P/N, descrição, classe, quantidade, valor unitário, OP, VIN, defeito, causa), centro de custo, documento SAP, PR/PO e os nomes de quem estava pendente.
- Entra como **rascunho**: o Excel não traz o PDF nem as assinaturas. A situação da planilha ("Assinado", "Falta Financeiro"…) e as datas de assinatura/envio ficam em Observações.
- Número que já existe no portal não é tocado; importar de novo não duplica. O próximo Scrap Form novo continua depois do maior número recriado.

---

# MB51-163 — Volta o visual de antes (abas no topo), sem perder funções

- Sai a barra lateral "bydproduction"; volta o cabeçalho WBYD · CONTROLE DE PRODUÇÃO com as abas no topo, BR02, PT/EN, tema, ADM, Acesso e Sair, e a linha "01 / CONTROLE DE CONSUMO" acima do título.
- Continua tudo o que veio depois: busca Ctrl K (botão de lupa no cabeçalho), menu ☰ no celular, voltar/avançar do navegador, aviso e "Tentar novamente" quando a lista de BOMs falha, e todas as telas e cálculos.
- O estilo da barra lateral (app/production-ui.css) só vale com a classe `.production-shell`, que a tela não usa mais; as cores voltam a vir de app/theme.css.
- Publicação: a Cloudflare publica a partir do repositório **T-800009/controlofproduction** (branch main). O repositório antigo Controle-de-produ-o-Wesley não publica mais.

---

# MB51-160 — Itens já lançados na MB51 voltam a fechar sozinhos no BOM × OP

- **O problema**: desde a MB51-150 a pendência usa o "consumo atual" (Actual input of raw material) da **ZPP009**. Essa aba é colada à mão, então o número fica parado no dia em que foi colada. A MB51 é extraída de novo do SAP. Um item lançado depois da última colagem (ex.: previsto 4, ZPP009 0, MB51 4) ficava em "Em estoque 7000 · falta apontamento" com "ZPP009 e MB51 divergem", mesmo já consumido.
- **Agora**: quando a MB51 está **à frente** da ZPP009 colada, ela conta. O item fecha sozinho (verde, "Atendido no SAP") ou a diferença cai para o que ainda falta lançar.
- **Só vale com MB51 completa**: todo documento com UM básica, a mesma unidade do componente, sem aviso de dados e líquido 261 − 262 não negativo. Sem unidade, com unidade diferente ou com estorno maior que a saída, continua valendo a ZPP009 (o caso da OP 4031 segue pendente).
- A ZPP009 à frente da MB51 continua decidindo; estorno líquido na ZPP009 continua indo para conferência; OK do ADM e OP concluída não mudaram.
- **Na tela**: a coluna de consumo mostra "MB51 · lançamento mais recente" e "ZPP009 colada: 0"; a prova do cálculo explica que a ZPP009 foi extraída antes dos lançamentos. No Excel, "Consumo ZPP009" traz o número da ZPP009 e "Fonte do consumo" diz "MB51 · 261 − 262 (à frente da ZPP009)".
- Para as duas fontes baterem de novo, basta colar a ZPP009 atual na planilha.

---

# MB51-91 — Cores no estilo Aero Glass

- **Só as cores mudaram**: layout, vidro e botões continuam iguais.
- **Topo em vidro fumê**, como a barra do Windows Aero, com textos claros, no tema claro e no escuro.
- **Fundo aço claro** (tema claro) e **grafite** (tema escuro), sem bolhas, sem o azul-céu e sem o verde; fica só um reflexo diagonal discreto no vidro.
- **Azul de ação mais sóbrio** nos botões em gel; o título da página volta a ter cor sólida. Verde, âmbar e vermelho continuam só para situação.
- Tela de entrada, página de erro e e-mail do BOM × OP no mesmo tom.

---

# MB51-90 — E-mail do BOM × OP remodelado

O e-mail **Enviar por e-mail** do GRÁFICO (acompanhamento das OPs e materiais para o Warehouse) agora sai em formato de relatório:

- **Cabeçalho** com a BOM e a data, e **indicadores** logo no começo: OPs no e-mail (concluídas e aguardando), materiais a enviar (transferir, reposição, conferir), % de materiais atendidos e saída da linha.
- **O pedido vem primeiro**, em destaque ("O que precisamos do Warehouse"), com a contagem do que transferir, do que precisa de reposição e onde estão as quantidades por OP.
- **Lista dos materiais** antes dos gráficos, com a situação em selo colorido (Transferir do 2000, Reposição, Conferir saldo), o "faltam" junto do saldo do 2000 e as OPs em faixas (5007 a 5010).
- **Barras por classe** (A, B, C) na cor de cada classe, gráficos de status e de consumo, tabela de chassi e saída da linha com o status em selo.
- **Botão** "Abrir o acompanhamento no portal" no lugar do endereço solto, e rodapé com a hora da MB51 e do controle de produção.
- Funciona no Outlook do Windows (tudo em tabela, cores sólidas onde o degradê não aparece), no Gmail e no celular. O texto simples (Copiar texto, Abrir no e-mail) continua o mesmo.

---

# MB51-89 — Segurança: assinatura falsa, envio em massa e planilha maliciosa

- **Assinatura com ID digital falso não fecha mais um formulário.** Uma assinatura "válida" no PDF só prova que o arquivo não mudou depois de assinado: qualquer pessoa cria no Adobe um ID digital com o nome que quiser. Antes, quem tinha o endereço do portal (sem senha) podia assinar o quadro de outra pessoa com um ID falso e o formulário contava como assinado.
  - Agora o PDF devolvido sem senha só conta uma assinatura nova se o ID digital dela já foi confirmado antes. Se for um ID novo, o PDF é guardado, a assinatura aparece como **ID digital a confirmar** e o formulário não avança.
  - O Analista ou o ADM abre o formulário, confere no Adobe e clica em **Confirmar ID digital**, uma vez por pessoa. Daí em diante, as assinaturas desse ID contam direto, e o mesmo ID esperando em outros formulários também passa a contar.
  - Quem anexa o PDF com senha (Analista/ADM) já confirma os IDs daquele arquivo.
  - Um PDF devolvido também não pode tirar uma assinatura já recebida, mesmo a que ainda espera confirmação.
- **Freio contra envio em massa sem senha:** no máximo 30 PDFs guardados por hora por endereço, e 40 leituras do Google (MB51, saldos, fontes da Ana) por minuto por endereço. ADM e Analista não têm freio.
- **Planilha preparada de propósito não alcança a tela.** O leitor de Excel usado pelo portal (SheetJS 0.18.5) tem duas falhas conhecidas com arquivo malicioso, e a versão corrigida não está no npm. Agora toda importação de planilha abre o arquivo num processo separado (Web Worker): um arquivo malicioso não chega à sessão nem às telas e, se travar, só esse processo é encerrado.
- **Biblioteca ws** atualizada para 8.22 (dois alertas da 8.18; ela não vai para o Worker publicado).
- **O que continua aberto e depende de você:** com o acesso **Aberto**, quem tiver o endereço vê tudo, inclusive os VINs e os PDFs assinados. Para fechar: **Acesso → Fechado** e mande à equipe o **link de consulta**.

---

# MB51-88 — Visual Aero: vidro, céu e gel

- **Novo visual em todas as abas**, no claro e no escuro. No claro, o fundo é um céu azul com água e folhagem desfocadas; no escuro, uma aurora sobre o oceano. Os painéis são de vidro translúcido, os botões principais são de gel com brilho, e campos, tabelas e menus continuam opacos para a leitura não sofrer.
- **Cores:** as ações principais ficam no azul Aero. O vermelho BYD fica na marca (logo e ícone da aba do navegador).
- **Tela de entrada e página de erro** no mesmo visual.
- **Celular:** as abas ficam numa grade compacta de 3 linhas, os avisos não quebram mais palavras no meio, e os cartões da visão geral ficam em 2 colunas.
- **BOM × OP:** na lista de OPs, o número da OP vem em cima e o status embaixo (o seletor de status não fica mais esticado). As barras de "Diferenças por classe" usam a cor de cada classe, e os cartões da visão geral não esticam mais com espaço vazio.
- **BOM × VIN:** a situação na linha e o status no portal aparecem como selos coloridos.
- **Rodapé:** lista as abas atuais, com BOM × VIN no lugar do DOSSIÊ.
- **Acessibilidade:** quem liga "reduzir transparência" no Windows ou no celular vê os painéis opacos, e o vidro só desfoca os painéis grandes (cartões e tabelas não), para não pesar em computador mais simples.

---

# MB51-87 — Aba BOM × VIN no lugar do DOSSIÊ

- **BOM × VIN:** escolha a BOM e veja cada OP com o chassi (VIN) do controle de produção do Rogério, a linha e as datas de **entrada** e **saída da linha**, mais o status da OP no portal (Concluída, Aguardando Warehouse, Não iniciada).
- **Como liga OP e VIN:** pela ordem, como no e-mail do GRÁFICO. O lote vem do número da BOM (BOM 1363 → DWB1363). A menor OP fica com o 1º chassi do lote que entrou na linha, a 2ª com o 2º, e assim por diante; chassi que ainda não entrou fica no fim, na ordem da planilha.
- **Quando os números não batem:** se o lote tem mais chassis que a BOM tem OPs, os que sobram aparecem como **Chassi sem OP nesta BOM**; se faltam chassis, as OPs aparecem como **Sem chassi no controle** até o Rogério lançar os próximos.
- Cartões com OPs, chassis do lote, saídas da linha, na linha e OPs sem chassi; busca por OP ou VIN; filtro por situação; **Baixar Excel (OP × VIN)**.
- O ADM importa o controle atualizado ali mesmo (**Importar controle atualizado (.xlsx)**). É o mesmo controle do e-mail do GRÁFICO: importar numa aba vale para as duas.
- O **DOSSIÊ** saiu do menu. Os dossiês salvos continuam guardados e o endereço `?modulo=dossie` ainda abre a tela.

---

# MB51-86 — PDF assinado de formulário importado volta a ser aceito

- **O problema:** um formulário importado (ex.: o PDF da **CC-2026-0003** importado como **CC-2026-0013**) continua com o número de origem impresso no PDF. Ao devolver esse PDF com a assinatura nova pelo **Anexar PDF assinado** no perfil Consulta, o portal comparava o número impresso com o número novo e recusava: "Envie o PDF assinado do formulário CC-2026-0013".
- **Agora:** vale o número do portal ou o número impresso no PDF guardado do próprio formulário. PDF de outro formulário continua recusado, e as outras conferências continuam iguais: assinaturas válidas, mesmos itens e valores, assinaturas anteriores preservadas.
- **Sessão de ADM que terminou:** a sessão de ADM/Analista dura 8 horas. Se a aba ficou aberta de um dia para o outro, a tela continuava mostrando os botões, mas o portal já tratava a pessoa como Consulta. Agora aparece no topo **Sua sessão de ADM terminou**, com o botão **Entrar de novo**.
- Testes: `tests/scrap-return.test.cjs` (formulário importado com outro número, PDFs e certificados fictícios) e `tests/ui.test.cjs` (aviso de sessão).

---

# MB51-84 — Controle gerencial de excessos no 7000 × Projetos

- **O que exige ação** fica no topo: entrega **Acima do solicitado** em vermelho; **Saldo além da montagem** em destaque próprio; dados não confirmados e entregas pendentes separados. O quadro apresenta PN, modelos, origem, solicitado, recebido líquido, necessidade restante e saldo 7000. **Ver documentos e cálculo** exibe documento, itens, movimento, data e usuário.
- O ADM pode baixar o **modelo de solicitações**, importar a planilha Excel e a **MB51 de transferências**, informar o período e confirmar que os dois arquivos cobrem todas as solicitações/transferências desse período para o 7000, centro BR02. **Salvar conferência compartilhada** publica esses dados para os demais usuários. Antes de salvar, a tela indica **Prévia local**. Nova importação substitui o arquivo anterior; versões concorrentes não se sobrescrevem.
- Compare o recebimento líquido por **PN + unidade + origem**: entradas 311 − estornos 312 − devoluções 311 + estornos de devolução 312. As duas pernas do mesmo documento contam uma vez. A data usada é a de lançamento. Um depósito com excesso não compensa outro com entrega incompleta.
- A MB51 deve trazer saída/entrada dos depósitos (ou depósito receptor explícito), centro, material, unidade, documento, ano, item e data. Outros tipos de transferência e comprovação incompleta ficam em **Conferir documentos**. Consumo 261/262 não comprova recebimento. A planilha de solicitações aceita Material, Unidade, Quantidade solicitada, Origem, Solicitação e Data; Origem ausente usa o depósito indicado no formulário.
- Ausência de pedido significa **Sem solicitação vinculada**, não quantidade zero. Quantidade solicitada zero deve estar expressa na planilha. Solicitações com data fora do período são excluídas. O responsável deve incluir também as solicitações em aberto pertinentes ao período antes de confirmar a base.
- Exemplo: foram solicitadas 100 PCS e recebidas 150 PCS do 2000, sem estorno/devolução: **50 PCS acima do solicitado**. Se o saldo atual é 150 PCS e a necessidade restante dos modelos é 120 PCS, o saldo excedente é **30 PCS**. São contas diferentes; não some 50 + 30 e não atribua automaticamente uma sobra atual a uma entrega do período.
- O valor de entrega excedente é uma estimativa pelo preço médio atual do saldo 7000, quando disponível. Materiais sem preço ficam identificados. Não soma quantidades de unidades diferentes nem valores dos dois alertas.
- **Exportar análise completa** inclui Resumo_gerencial, Entregas_x_Solicitado e Documentos_Transferencia, além das abas anteriores e dos critérios. A visão gerencial inclui todos os materiais; os detalhes do estoque respeitam os filtros próprios. Projetos e OEBOM continuam acessíveis em **Projetos e critérios de montagem**.
- A sugestão de saldo excedente é suspensa quando faltam BOMs, há unidade incompatível ou uma BOM considerada está sem OPs cadastradas. PNs distintos por separadores/zeros não são misturados na demanda desta análise. Materiais comuns continuam protegidos pela necessidade conjunta dos projetos considerados.

Depois da publicação, confira **MB51-84** no rodapé.

---

# MB51-83 — Escolher BOM no CHECK ANA e excluir a BOM inicial

- No topo do **CHECK ANA**, **BOM da conferência** seleciona uma BOM cadastrada. A conferência considera as OPs dela nos totais, gráficos, cobertura, observações, CSV e e-mail. **Todas as OPs das fontes** mantém a visão completa. Mudar a seleção reaproveita a leitura atual; **Atualizar conferência** consulta as fontes de novo.
- O link guarda a BOM escolhida. OPs da BOM ausentes das duas fontes são indicadas para conferência, sem criar falta ou valor financeiro. Uma BOM sem OPs mostra um aviso e não vira uma conferência global.
- O ADM pode usar **Apagar esta BOM** também na primeira BOM (BC22X OP1268). A janela mantém a confirmação e **Baixar cópia antes**. A remoção só acontece ao confirmar **Apagar definitivamente**.
- A BOM inicial tinha uma proteção fixa porque vinha embutida no pacote. Sua exclusão agora mantém um pequeno marcador na tabela existente, para ela não reaparecer nas listas, leituras e consultas de materiais. A checagem de versão, o acesso de ADM e a validação de origem continuam obrigatórios.
- Ao excluir a última BOM, o portal mostra o cadastro vazio e mantém **Cadastrar nova BOM** disponível. Depósitos, outras BOMs e notas da Ana continuam independentes.

Depois da publicação, confira **MB51-83** no rodapé.

---

# MB51-82 — Comparar part numbers entre todas as BOMs

Na aba **7000 × PROJETOS**, cada material com saldo mostra se seu PN é **comum a todas as BOMs**, **comum entre algumas**, **exclusivo de uma BOM** ou **não consta nas BOMs lidas**.

- A comparação inclui todas as BOMs carregadas, inclusive **Fora da análise**, OPs concluídas e BOMs do plano com zero ônibus restantes. Quantidades, classes e postos diferentes não tornam um PN exclusivo.
- **Comparar PN nas BOMs** mostra os projetos e a quantidade por OP/ônibus em cada unidade. PNs diferentes não são agrupados só por terem a mesma descrição; zeros à esquerda e sufixos são preservados.
- O filtro **Comparação de PN** seleciona materiais comuns, exclusivos ou ausentes. A planilha inclui as classificações no resumo e o detalhe na aba **PN_entre_BOMs**.
- A presença é conferida nas linhas cadastradas de cada BOM. Componentes fixos adicionados ao cálculo de demanda continuam valendo para a reserva, mas não inventam presença na BOM.
- A reserva e a devolução continuam dependendo dos projetos selecionados e da demanda restante; unidades diferentes não são convertidas. Se alguma BOM falhar na leitura, a comparação é indicada como incompleta, sem afirmar exclusividade nem presença em todas as BOMs.

Depois da publicação, confira **MB51-82** no rodapé e clique em **Atualizar análise**.

---

# MB51-81 — Cota de gravação do Cloudflare: entrar como ADM e gravar bem menos

O plano grátis do Cloudflare D1 grava até **100 mil linhas por dia**, somando todos os bancos da conta (se o Scrap QA estiver na mesma conta Cloudflare, os dois dividem a mesma cota). A cota volta às **00:00 UTC (21h em Brasília)**. Quando ela acabava, entrar como ADM mostrava um JSON de erro.

- **Entrar como ADM sem gravar:** se o banco recusar gravações, a entrada sai com uma sessão assinada, que não grava nada e funciona igual. Trocar a senha, gerar link novo ou **Encerrar as outras sessões** (janela Acesso) derruba também essas sessões.
- **Aviso único:** com a cota esgotada, aparece no topo **Gravação pausada até as 21h**. A consulta continua normal; importar, marcar OK, mudar status e salvar observações voltam na renovação da cota.
- **Erro em página, não JSON:** se o servidor falhar ao entrar ou ao abrir o portal, aparece uma página com a explicação e os botões **Tentar de novo** e **Voltar ao portal**. Nas telas, a falha de gravação vem com o código da cota, e não com a mensagem técnica do D1.
- **Gravações bem menores:**
  - Marcações OK ficam em páginas (uma por OP e grupo). Marcar 30 mil itens passou de ~90 mil linhas gravadas para ~500; marcar ou desmarcar 1 item grava 1 ou 2 linhas. **Limpar marcações** pede confirmação e vai num pedido só.
  - BOMs, planos e depósitos ficam em blocos de até 90 KB. Importar uma BOM de 579 linhas passou de ~1.700 linhas gravadas (mais ~1.700 para apagar a versão anterior) para ~20.
  - Saíram dois índices repetidos, que custavam 1 gravação a mais por linha.
  - O controle de chassis do Rogério também fica em blocos, e cada linha do banco cabe na cópia do banco (`scripts/copiar-banco-d1.mjs`).
- **O que já está salvo continua valendo:** BOMs e marcações antigas aparecem normalmente. A BOM passa para o formato novo na próxima importação e as marcações, na primeira alteração (custa poucas dezenas de gravações).


## Consumo na MIGO: simular e registrar (MB51-196)

Em **Atualizar saldos → Consumo na MIGO**. Entram só as OPs em **Aguardando Warehouse** (BC12 pelo 7000, BC10 pelo 7001).

- O robô abre a MIGO uma vez e troca a OP no mesmo campo. OP sem itens: digita a próxima. Só sai no fim da rodada.
- O próprio SAP decide o que tem saldo: o robô marca tudo, clica em Verificar, lê os déficits, reduz ou desmarca as linhas e verifica de novo. Sem a confirmação do SAP, não registra.
- O **Recebedor** de cada linha recebe o número da OP. Linha marcada sem a OP no Recebedor impede o registro (MB51-197).
- **Registrar** fica num lugar só do código (`MigoPost`) e exige o modo de registro, movimento 261, o título com a OP certa e um depósito único.
- **Registrar todas** faz uma OP atrás da outra (até 100). Erro numa OP não para a fila; 3 seguidas, sim. Rodada que passa de 45 minutos continua sozinha antes da MB51. **A cada 1 hora** libera depois do primeiro documento confirmado (MB51-198).
- No fim da MIGO e **antes** da MB51, o BOM × OP de cada OP registrada fica igual à MIGO: o que ela ainda pede aparece em **Em falta na MIGO** (tabela `migo_open`) e perde o OK manual antigo; o que ela não pede mais ganha OK manual. Dá para desfazer com **Remover OKs desta OP**. Só depois rodam MB51 (se houver COOIS) e depósitos.
- Se o SAP não confirmar o documento, ou o Windows cair no meio, nenhum outro registro roda até o ADM conferir a MB51 e clicar em liberar.
- Diário no Windows: `%LOCALAPPDATA%\WBYD-Atualizar-Saldos\migo-registros.log`.

## MIGO automática em modo simulação (MB51-192)

Em **Atualizar saldos**, o painel **MIGO automática · modo simulação** liga a rodada de **1 em 1 hora** (ou **Simular agora**). Em cada rodada:

- Entram só as OPs em **Aguardando Warehouse** no BOM × OP (MB51-195). **BC12 consome do 7000** e **BC10 do 7001**; os outros modelos ficam de fora até ter depósito definido.
- O robô abre a MIGO (Saída de mercadorias · Ordem), coloca a OP, preenche o depósito, marca OK e clica em **Verificar**.
- **Ele nunca registra.** O código da simulação não tem caminho para Registrar/Gravar (teste automático confere). A MIGO abre uma vez só: entre as OPs ele usa **Começar de novo** e digita a próxima no mesmo campo; no fim da rodada, a MB51 e os depósitos são atualizados. Ao trocar de OP, ele descarta os dados; se o SAP fizer uma pergunta que o robô não reconhece, ele para sem responder.
- O resultado por OP (linhas, quantidade proposta, com saldo / sem saldo / erro e a mensagem do Verificar) fica no painel. São guardadas as últimas 48 rodadas (tabela `migo_simulations`).
- A primeira OP de cada rodada traz também os nomes das colunas da tela da MIGO, para ajustar o robô ao layout real.
- Só o conector novo recebe esse pedido: ele avisa o site com `features:["migo-sim"]` a cada consulta.

## MB51 do robô: só OPs em andamento, MBLNR limpo e sempre no BOM × OP (MB51-191)

- **Só as OPs em andamento:** o robô consulta as OPs das BOMs cadastradas que não estão marcadas como **Concluída** no BOM × OP, filtradas pela COOIS quando ela traz essas OPs. Se nenhuma BOM tiver OP cadastrada, ele usa a COOIS inteira, como antes. O pedido no site mostra "MB51 de N OPs em andamento".
- **MBLNR/MJAHR limpos:** a MIGO deixa o último documento de material gravado na memória do SAP, e ele aparecia no MBLNR da MB51. O robô agora limpa MBLNR e MJAHR (valor único, intervalo e seleção múltipla) antes de executar. Se o SAP mantiver algum valor, ele para sem consultar.
- **Robô sempre no BOM × OP:** a MB51 enviada pelo conector entra na união do BOM × OP mesmo depois de 12 h (`/api/automatic?…&source=sap`), junto com a planilha Google e o arquivo importado.

## Atualizar saldos: modo automático no Windows (MB51-190)

- O ZIP do conector agora aponta para o endereço de onde foi baixado. Antes ele ainda falava com o site antigo (wesleyoriginal31).
- **Configurar-Automatico.cmd** (no ZIP) salva o login do SAP criptografado pelo Windows (DPAPI, só aquele usuário naquele computador) e coloca o conector para abrir junto com o Windows. A senha nunca vai para o ZIP, para o repositório nem para o site.
- Antes de cada consulta, o conector roda `sap-login.vbs`. Se não houver sessão SAP logada, ele abre o SAP Logon, abre a conexão salva e faz o login. Ele continua sem derrubar outras sessões e para com aviso se o SAP pedir troca de senha.
- A conexão do conector com o site fica salva (DPAPI) e se renova a cada contato: 8 h de folga, até 30 dias do pareamento.
- O intervalo da atualização automática ganhou a opção **5 horas**.
- Também troquei os links antigos (wesleyoriginal31) dos e-mails do PCP e da Baixa em CC pelo endereço atual.

## Baixa em CC: 3º aprovador Warehouse Manager ou SCM Manager (MB51-189)

O 3º quadro de aprovação da FO.FI.C.007 agora sai como **Warehouse Manager** por padrão, como pedido pelo Christian. No formulário, o rótulo do 3º aprovador é uma lista: dá para escolher **Warehouse (Warehouse Manager)** ou **SCM (SCM Manager)** em cada baixa, e o PDF sai com o cargo escolhido.

O campo de assinatura continua `Assinatura_SCM`, para os PDFs já gerados continuarem sendo reconhecidos.

## BOM × VIN: previsão pelo andamento da linha (MB51-188)

O botão **"Prever pela linha"** fica ligado por padrão. Ele completa as OPs da BOM que ainda não têm VIN com os **próximos chassis livres do mesmo lote**:

- As OPs seguem a **data de conclusão** (COOIS) e os chassis seguem a **ordem da linha** (entrada/saída, coluna Aux).
- Só entram OPs com modelo compatível com a BOM e chassis sem OP SAP de outra BOM.
- O par aparece em amarelo tracejado ("Previsto · …", critério "Previsão pelo andamento da linha (a confirmar)") e **não conta** como VIN vinculado. O filtro **Previstos pela linha** lista só esses pares.
- O vínculo por OP SAP do controle, por data e o manual continuam valendo primeiro.

## Inventário (MB51-182)

Nova aba **INVENTÁRIO** (grupo Materiais e estoque). Ela mostra os materiais de maior valor total nos depósitos **7000 e 7001**, a partir do saldo do SAP, e os **postos** de cada um, lidos do Posto a Posto de todas as BOMs.

- Os filtros são: depósito (7000, 7001 ou os dois), posto (ou "Sem posto cadastrado"), Top 20/50/100/200/500 e uma busca por material, descrição ou posto.
- Na coluna **Contado** você anota a quantidade contada. O site calcula a diferença em quantidade e em R$ contra o saldo do SAP.
- Os postos também são lidos da aba **POSTO A POSTO** da planilha do site (colunas Posto, Uso no posto, SAP, Qtd BC10 / posto, Qtd BC22 / posto). Se o mesmo posto aparecer na planilha e numa BOM, ele aparece uma vez só (MB51-183).
- Os postos e endereços mapeados no **site de etiquetas** (aba Posto a posto, com os endereços editados lá) também entram, pela ligação de serviço `ETIQUETAS` do Worker. O site de etiquetas precisa estar na mesma conta Cloudflare (MB51-185).
- **Curva ABC (MB51-186):** cada material recebe a classe A, B ou C pelo valor total (quantidade × valor unitário), ou seja, volume × valor, como a produção conta. A vai até 80% do valor acumulado, B de 80% a 95% e C fica com o resto. Assim um item barato com muito volume também sobe para A. Os cartões A/B/C filtram a lista, e o Excel traz a coluna Classe.
- **Contagens compartilhadas (MB51-187):** a contagem fica salva no banco do site (tabela `inventory_counts`, criada sozinha) e aparece no celular, no PC e para os colegas em até 15 segundos. Quem entra com senha (ADM ou analista) anota; o link de consulta só vê. Só o ADM usa **Limpar contagens**, que apaga para todos. Contagens antigas que estavam só no navegador sobem sozinhas na primeira abertura. **Exportar Excel** baixa a lista com contagem e diferença.

## Publicação

1. Envie ao GitHub como sempre; o build publica sozinho. As tabelas novas (`manual_check_pages` e `chassis_parts`) são criadas sozinhas.
2. Confira **MB51-81** no rodapé.
3. **Não volte para uma versão anterior** pelo painel do Cloudflare depois de importar ou marcar algo: as versões antigas não leem os blocos e as páginas novas.
4. Testes: `tests/quota.test.cjs` mede as linhas gravadas no D1 local e simula o banco sem cota de gravação.

---

# MB51-80 — Visual novo, tema claro e escuro

O portal inteiro ganhou um visual mais leve e profissional, nos **dois temas**:

- **Sol / lua no topo** (ao lado do PT/EN): cada pessoa escolhe **claro** ou **escuro**. A escolha fica lembrada no navegador; quem nunca escolheu segue o tema do Windows/celular. A página já abre no tema certo, sem piscar, e a tela de entrada também acompanha.
- **Claro:** fundo cinza bem claro, cartões brancos com sombra suave, texto quase preto. **Escuro:** grafite (não mais preto puro), menos bordas, mais respiro.
- **Vermelho BYD com moderação:** aba ativa, botão principal de cada tela e detalhes do título. Status seguem cores próprias (verde concluído, amarelo aguardando, vermelho só para problema). OP **não iniciada** agora é cinza-azulado (antes vermelho): é o estado normal, não um erro.
- Gráficos (status das OPs, consumo por classe, CHECK ANA) seguem o tema; o gráfico por classe não é mais uma folha branca fixa no tema escuro.
- Letra Segoe UI (a do Windows), números alinhados nas tabelas, tabelas e campos redesenhados, diálogos e avisos com o mesmo acabamento. Logo e ícone da aba novos (visíveis em barra clara ou escura).
- No celular, o topo cabe ao lado do logo (Acesso e Sair viram só ícone).
- E-mails, PDFs e planilhas exportadas **não mudam**: continuam com o visual próprio deles.
- Google Sheets segue como fonte (como na MB51-79).

---

# MB51-79 — Replicar a observação da Ana em outras OPs

No **CHECK ANA**, ao escrever uma observação (de um material ou geral da OP), aparece **Replicar em outras OPs**:

- A lista mostra as OPs que têm o mesmo material, com a diferença e a situação dele em cada uma. Na observação geral, aparecem todas as OPs da conferência.
- **Até a OP:** marca de uma vez todas as OPs depois desta até a escolhida. Dá para tirar ou pôr cada OP na lista.
- **Mesma situação:** marca só as OPs em que o material está na mesma situação (ex.: Consumo abaixo da BOM). Também tem **Todas** e **Nenhuma**.
- Ao salvar, a mesma observação vai para esta OP e para cada OP marcada, numa gravação só (até 100 OPs). Se a internet cair e você salvar de novo, nada é duplicado.

---

# MB51-78 — Peça KIT e remover peça da BOM

Na aba **BOM × OP**, embaixo do botão de OK de cada linha, o ADM tem dois botões novos. Os dois valem para a peça em **todas as OPs da BOM**.

- **KIT:** a peça continua na conferência (a diferença SAP aparece e conta no percentual), mas **não vira pedido ao 2000** nem entra no WAREHOUSE, na planilha do Warehouse ou na lista do e-mail. O kit chega por outro fluxo. A linha ganha a etiqueta **KIT** e o filtro novo **KIT · fora do pedido ao 2000**. Clique de novo em KIT para desmarcar.
- **Remover:** para peça que não é usada. Ela sai da conferência, do WAREHOUSE, dos gráficos e do e-mail. Fica em **Peças removidas desta BOM**, em cima da lista, com o botão **Restaurar**.
- Quem só consulta vê a etiqueta KIT e a lista de removidas, mas não altera.

---

# MB51-77 — Item marcado OK não pede ao 2000 e conta 100%

- Na aba **BOM × OP**, item **marcado como OK** pelo ADM ou de uma **OP concluída** sai de "Tem no 7000", "Transferir do 2000", "Sem saldo suficiente nos dois" e "Conferir saldos" e vai para o filtro novo **OK · não pede ao 2000**. A linha continua na lista, com a diferença SAP registrada para auditoria, mas as colunas 7000/2000 mostram que não precisa pedir nada.
- No **GRÁFICO** (consumo por classe) e no e-mail, item OK conta como atendido: a OP concluída fica com 100%, e não com 97%.
- No **WAREHOUSE** e na lista do e-mail nada muda: item OK e OP concluída já não pediam material.

---

# MB51-76 — Aviso para importar o controle de produção

- Na janela **Enviar por e-mail** do GRÁFICO, quando o controle do Rogério ainda não foi importado (ou não tem o lote da BOM), um aviso no topo explica de onde vem a data de cada OP e traz o botão **Importar controle (.xlsx)**. Depois de importar, o aviso some e o e-mail passa a mostrar o chassi e a data de saída da linha.

---

# MB51-75 — E-mail do GRÁFICO só com as OPs que começaram, com chassi e data de saída

- **Só as OPs marcadas vão no e-mail:** **Aguardando Warehouse** e **Concluída**. As não iniciadas ficam de fora (o resumo diz quantas). Os dois gráficos usam só essas OPs, e a lista de materiais (e a planilha anexa) só considera as OPs aguardando Warehouse.
- **Chassi (VI) e data de saída de cada OP:** na janela do e-mail, o ADM clica em **Importar o controle de produção (.xlsx)** e escolhe a planilha do Rogério. O portal lê a aba **Controle de Chassi** e guarda só chassi, modelo, lote (Ordem de Produção), linha e as datas de entrada e saída. Cliente, RH e as outras abas não saem do computador.
- **Como liga OP e chassi:** o lote vem do número da BOM (BOM 1363 → DWB1363). Pela ordem, a menor OP da BOM fica com o 1º chassi do lote que entrou na linha, a 2ª com o 2º, e assim por diante.
- No e-mail, a tabela **Chassi e saída da linha de cada OP** vem logo depois do gráfico de status: OP, chassi, data de saída da linha ("na linha desde…" se ainda não saiu) e status. O gráfico mostra a data embaixo de cada OP.
- Para atualizar as datas, importe o controle de novo: a importação nova substitui a anterior. Quem só consulta vê os dados, mas não importa.

## Publicação

1. Envie ao GitHub como sempre; o build publica sozinho. A tabela nova do banco (`chassis_control`) é criada sozinha.
2. Confira **MB51-75** no rodapé. No GRÁFICO, abra **Enviar por e-mail** e importe o controle de produção.

---

# MB51-74 — Português/English, CHECK ANA mais legível e e-mail das diferenças em 3 idiomas

- **PT | EN** no topo troca a tela inteira: abas, botões, avisos, mensagens do servidor e confirmações. A escolha fica lembrada no navegador. Números e datas continuam no formato brasileiro. Não são traduzidos os dados do SAP (OP, material, descrição), as observações, os PDFs, as planilhas e os e-mails.
- **CHECK ANA:** resumo em 5 cartões (ordens no filtro, divergências, sem diferenças, aguardando, diferença financeira), cobertura compacta, filtros rápidos por situação com a contagem de cada um, tabela com cabeçalho fixo e cor por situação. As observações começam recolhidas. A conferência ficou mais rápida.
- **Enviar diferenças por e-mail** (CHECK ANA): e-mail formal em português, inglês e mandarim (1, 2 ou 3 idiomas), só com as divergências (os itens a conferir são opcionais), do filtro atual ou de todas as OPs, com a planilha trilíngue em anexo. Botões: E-mail pronto (Outlook), Abrir no e-mail, Copiar texto e Baixar planilha.
- **Acesso → Uso do Cloudflare (só ADM):** tamanho real do banco D1 contra o limite grátis de 500 MB, quanto ocupam os PDFs e os prints, crescimento por mês e quanto tempo falta.
- No modo consulta, o botão da linha do CHECK ANA vira **Ver notas**.
- Carregamento: React e ícones ficam num arquivo separado, que o navegador reaproveita entre versões; o dicionário de inglês só baixa quando alguém escolhe EN.
- Testes novos: todo texto de tela tem inglês (`tests/i18n.test.ts`), a tradução não mexe em dado do SAP, e-mail trilíngue e texto da planilha sem virar HTML.

## Publicação

1. Envie ao GitHub como sempre; o build publica sozinho. Não há nada novo para cadastrar no Cloudflare.
2. Confira **MB51-74** no rodapé e clique em **EN** no topo.

---

# MB51-73 — Senha de ADM para alterar; sem senha, só consulta

**Antes desta versão o portal publicado abria sem senha e com perfil ADMINISTRADOR para qualquer pessoa com o endereço** (dava para importar, marcar, editar e apagar). Agora:

- **Sem senha = Consulta.** Vê todas as abas, gráficos, PDFs e e-mails, mas nenhum botão de alterar aparece e o servidor recusa qualquer gravação (403), mesmo que alguém chame a API direto.
- **Senha de ADM = altera.** No topo, **Entrar como ADM** abre a página de entrada; depois de entrar, o topo mostra **ADM**, o botão **Acesso** e **Sair**. A sessão dura 8 horas.
- A senha de ADM é o Secret **`PORTAL_PASSWORD`** do Worker (mínimo de 12 caracteres). Se ele não existir, o portal fica só em consulta e a faixa azul avisa "A senha de ADM ainda não foi cadastrada".
- Analista (`PORTAL_ANALYST_PASSWORD`, opcional) continua escrevendo as observações da Ana e os formulários.

## Acesso (só ADM)

- **Aberto para consulta:** qualquer pessoa com o endereço vê tudo, sem alterar (o pedido desta versão).
- **Fechado (recomendado para dados sensíveis):** o endereço sozinho pede senha. Quem só consulta entra pelo **link de consulta** (fica 30 dias naquele navegador).
- **Gerar link novo** desliga o link anterior e todas as sessões abertas por ele. **Encerrar as outras sessões** derruba todo mundo menos você.

## Segurança

- Corrigido: o formulário de entrada mandava `Origin: null` (política `no-referrer`) e o servidor recusava a senha certa com "Origem inválida".
- Cabeçalhos em todas as respostas: CSP (sem script de fora nem `eval`), HSTS, `X-Frame-Options: DENY`, `nosniff`, `Referrer-Policy`, `Permissions-Policy`, COOP/CORP e `noindex`.
- Proxy genérico `/api/sheets` (não era usado pela tela) removido.
- Freio contra robôs na consulta sem senha (600 pedidos por minuto por endereço) e limite de tentativas de senha e de link.
- Redirecionamento depois do login só para páginas do próprio portal.

## Publicação

1. Cloudflare → **Workers & Pages → controlofproduction → Settings → Variables and Secrets**: confira se existe o Secret **`PORTAL_PASSWORD`** com **12 caracteres ou mais**. Se não existir (ou for menor), **Add → Secret**. O `wrangler.jsonc` agora tem `REQUIRE_PASSWORD="false"`: a consulta começa aberta, e alterar sempre pede a senha.
2. Envie o pacote ao GitHub como sempre; o build publica sozinho.
3. Confira **MB51-73** no rodapé. Sem entrar, o topo mostra **CONSULTA**. Clique em **Entrar como ADM** e use a senha.

---

# MB51-72 — Enviar o GRÁFICO por e-mail para o Warehouse

Na aba **GRÁFICO**, o botão **Enviar por e-mail** (ao lado do número de OPs) monta um e-mail formal para o Warehouse com:

- **Gráfico do status das OPs**: todas as OPs da BOM, verdes (concluídas), amarelas (aguardando Warehouse) e vermelhas (não iniciadas), com a contagem de cada uma.
- **Gráfico de consumo por classe**: o percentual de materiais atendidos (MB51 + SCRAP) por OP nas classes A, B e C, igual ao da tela.
- **Materiais a enviar pelo Warehouse**: o que o saldo do 7000 não cobre, com a quantidade a enviar, o saldo do 2000 e a situação (transferir do 2000, reposição ou conferir o saldo), classe A primeiro. O corpo lista até 40 materiais; o resto fica na planilha.
- **Planilha em anexo**: a mesma do WAREHOUSE (Total_por_Item, Falta_por_OP e Criterios), só com os materiais a enviar.
- Resumo no começo (OPs por status, percentual atendido de cada classe, quantos materiais a enviar) e o pedido no fim: transferência do 2000 para o 7000 e previsão de reposição do que não tem saldo.

Os gráficos do e-mail têm fundo branco e trazem todas as OPs, sem paginar. Na janela dá para escolher o que vai (os dois gráficos, a lista, a planilha) e ver a prévia.

- **E-mail pronto (Outlook):** baixa um rascunho .eml. Ao abrir, o Outlook mostra a mensagem com os gráficos no corpo e a planilha anexada. É só conferir e enviar.
- **Abrir no e-mail:** abre o programa de e-mail padrão com um texto curto e baixa a planilha para anexar (link de e-mail não leva imagens).
- **Copiar texto:** copia o e-mail formatado, sem os gráficos.
- **Baixar gráficos:** baixa os dois gráficos em PNG.
- **Para**, **Cc** e **Assinar o e-mail como** ficam salvos no navegador. Na primeira vez, o Para vem dos destinatários do DOSSIÊ.

Sem **Atualizar dados**, a MB51 não foi lida: o e-mail leva só o status das OPs. A lista de faltas entra depois que os saldos do 7000 e do 2000 e as marcações da equipe terminam de carregar, a mesma regra da aba WAREHOUSE (OP concluída e item OK não entram).

---

# MB51-71 — Adicionar qualquer PDF, e-mail formal pronto e aba sempre na versão nova

## Adicionar PDFs (antes "Importar PDFs existentes")

Nas abas Scrap Forms e Baixa em CC, **Adicionar PDFs** guarda qualquer PDF de Scrap Form ou FO.FI.C.007: feito no Excel, emitido pelo portal, assinado ou não. O portal lê os itens e as assinaturas e guarda o arquivo.

- **PDF sem assinatura:** entra com o PDF guardado, em "Aguardando assinatura". Antes virava rascunho sem o arquivo.
- **PDF de um formulário que já está no portal** (por exemplo, o CC-2026-0003 assinado): entra como versão nova desse formulário.
  - Se esse PDF tiver menos assinaturas do que o formulário já tem, ele vem desmarcado. Marque para guardar mesmo assim.
- **PDF emitido pelo portal com um número que não está na lista:** entra como formulário novo.
- **Arquivo que já está guardado:** aparece como "Já está guardado no portal (nº)" e não é repetido.
- **FO.FI.C.007 com várias páginas:** a leitura passa por todas, tanto no formato antigo (20 itens na página 1) quanto no novo (40 por página). Descrições quebradas em duas linhas vêm inteiras, e o custo unitário vem com as casas que reproduzem o total.
- **PDF escaneado (sem texto):** entra com o PDF guardado e os itens vazios, para preencher em "Salvar dados".
- **Dados gravados no PDF:** os PDFs emitidos a partir desta versão levam os dados do formulário (Info "WBYDData"). Quando um deles volta ao portal, os dados entram exatos, sem depender da leitura do texto.

O único limite que continua é 1,5 MB por PDF.

## E-mail formal pronto

No quadro **Enviar** do Scrap Form e da Baixa em CC, o e-mail já vem escrito, em tom formal:

- saudação pela hora do dia;
- resumo (itens, quantidade, valor, centro de custo, depósito, motivo);
- lista dos itens (até 15; o resto fica no PDF);
- quem já assinou e quem falta;
- como assinar;
- despedida com o seu nome.

No formulário já assinado, o e-mail encaminha o documento e pede o lançamento no SAP. Se o Doc. SAP já estiver preenchido, o e-mail só informa o número.

- **E-mail pronto com PDF:** baixa um rascunho .eml. Ao abrir o arquivo, o Outlook mostra a mensagem nova formatada, com o PDF anexado. É só conferir e enviar.
- **Abrir no e-mail:** abre o programa de e-mail padrão com um texto mais curto e baixa o PDF para anexar.
- **Copiar texto:** copia formatado, pronto para colar no Outlook ou no Teams.
- **Assinar o e-mail como:** o nome que vai na despedida. O portal guarda esse nome no navegador.
- O assunto e a prévia do e-mail ficam logo abaixo dos botões.

## Aba sempre na versão nova

Uma aba aberta antes de uma atualização continuava com o código antigo e gerava o PDF no formato velho. Agora:

- **Gerar PDF para assinatura** confere a versão publicada. Se a aba estiver velha, o portal salva o rascunho, recarrega a página e gera o PDF já na versão nova, uma vez só.
- Quando a aba volta a ficar em foco e há versão nova, aparece a faixa **O portal foi atualizado → Atualizar agora**.
- A versão fica num lugar só (`lib/version.ts`), o mesmo no Worker (`/api/version`) e no rodapé.

---

# MB51-70 — Anexar qualquer PDF e FO.FI.C.007 com as assinaturas no fim

## Anexar PDF assinado aceita qualquer PDF

Scrap Form e Baixa em CC: **Anexar PDF assinado → Salvar esta versão** guarda qualquer PDF como nova versão do formulário. Não há mais bloqueio nem aviso para:

- PDF de outro formulário (outro número);
- PDF sem nenhuma assinatura;
- PDF com outro número de páginas ou outro conteúdo;
- arquivo igual à versão anterior;
- assinatura que não dá para conferir (arquivo regravado depois de assinado).

**Vale o que está no arquivo anexado.** Quem assinou num quadro conta como assinado. Um PDF sem assinatura deixa o formulário em "Aguardando assinatura".

O **Baixar PDF** e o **Ver PDF** usam sempre a última versão anexada. As anteriores ficam em **Histórico de PDFs**.

O único limite que continua é o tamanho: até 1,5 MB por PDF.

## FO.FI.C.007 com as assinaturas no fim

- O número do formulário (Nº CC-…, em vermelho) saiu do cabeçalho. Ele continua no rodapé e no nome do arquivo.
- **Até 20 itens:** tudo numa página, como antes.
- **Mais de 20 itens:** são 40 itens por página. O TOTAL, o REMARKS e o quadro de aprovação (as quatro assinaturas) ficam embaixo do último item. Por exemplo, 57 itens dão 40 na página 1 e 17 na página 2, com as assinaturas na página 2.
- Se a última página tiver mais de 24 itens, as assinaturas vão para uma página só delas, no fim.
- Para um formulário que já foi emitido no formato antigo: **Reabrir para corrigir → Gerar PDF para assinatura**.

---

# MB51-69 — DOSSIÊ: cobrança de transferências ao Warehouse

Nova aba **DOSSIÊ** (link direto `?modulo=dossie`). Para cada material transferido sem justificativa (por exemplo, 311 do 2000 para o 7000), o portal monta o dossiê com a prova da MB51 e acompanha a cobrança até o encerramento.

## Como abrir um dossiê

1. Na MB51, filtre o material (centro BR02). No layout, deixe também **Data de lançamento**, **Hora de entrada** e **Nome do usuário**: é o que mostra quem transferiu e quando.
2. Exporte com **Exportar ▸ Arquivo local… ▸ Na área de transferência**.
3. No portal: **DOSSIÊ ▸ Novo dossiê (colar MB51)**, cole (Ctrl+V) e clique **Ler MB51**. Também aceita o arquivo exportado (xlsx, xls, csv ou txt) e linhas copiadas do Excel com a linha de títulos.
4. A prévia mostra um dossiê por material que tem transferência para o depósito de destino (padrão 7000). Transferência que já está em outro dossiê aparece bloqueada. Clique **Abrir dossiê**.

A leitura entende números do SAP nos dois formatos (1.573,49- e 1,573.49-) e datas em dia/mês, mês/dia ou ano.mês.dia. Quando a data é ambígua, a prévia deixa escolher o formato.

## O que o dossiê mostra

- **Transferência cobrada:** documento, itens, TMv, de → para, quantidade, data e hora, usuário e texto do documento.
- **Depois da transferência, no destino:** consumo (261 menos 262), saída para outro depósito, sucata e o que continua parado, com valor e dias. As saídas abatem primeiro a entrada mais antiga do depósito (FIFO).
- **Constatações automáticas:** documento sem texto, nenhum consumo, material fora das BOMs cadastradas no portal (BOM × OP e plano) e colunas que faltaram na MB51.
- **Saldos e valor:** saldo de cada depósito pelos lançamentos colados. O botão **Conferir saldo atual na planilha** lê as abas 7000/2000/1500 e guarda o resultado no dossiê.
- **Preço:** o digitado no dossiê; senão o valor do estoque na planilha; senão a média dos lançamentos com valor na MB51.
- **Lançamentos da MB51:** todos os colados, com a transferência em destaque. **Colar mais lançamentos** inclui o que aconteceu depois, sem repetir documento.

## Cobrança e andamento

- **Copiar cobrança** (para e-mail ou Teams), **E-mail com PDF** (baixa o PDF e abre o e-mail) e **Baixar PDF**. O PDF é A4 e traz a prova, as constatações, os lançamentos, o texto da cobrança, o andamento e os prints.
- **Marcar como cobrado** registra a 1ª cobrança. **Registrar nova cobrança** registra os reforços, e o texto passa a dizer "Reforçando a cobrança enviada em …".
- **Resposta do Warehouse** e **Encerrar**: devolvido, justificado, estornado, baixa/ajuste ou outro, com o documento SAP. **Reabrir** volta o dossiê.
- **Prints:** até 5 por dossiê, em PNG ou JPG de até 1,5 MB. Com o dossiê aberto, Ctrl+V cola o print.
- **Histórico** de tudo, com data e perfil.
- **Lista:** situação, prazo vencido destacado, valor parado em andamento, **Copiar resumo** (todos os dossiês em andamento num texto só) e **Baixar planilha**.

Administrador e Analista abrem, cobram e encerram. O perfil Consulta vê, copia e baixa o PDF. Dossiê já cobrado ou com prints só o Administrador apaga. A numeração é DOS-2026-0001…, nunca reaproveitada.

**Publicação:** sem Secret novo. As tabelas `dossies`, `dossie_counters` e `dossie_files` são criadas sozinhas no primeiro acesso; os scripts de cópia do D1 e de preparação do Turso já incluem as três. Confirme **MB51-69** no rodapé ou `dossies: true` em `/api/version`.

---

# MB51-68 — Baixa em CC direto de uma planilha Excel

Na **Baixa em CC (FO.FI.C.007)**, o botão **Importar Excel** preenche todos os itens de uma vez a partir de uma planilha como a `LOSS 7000.xlsx` (exportada da MB52).

- **Colunas lidas:** Material, Texto breve material, Centro, Depósito, Utilização livre e Val.utiliz.livre. Comentários é opcional.
- **Nomes alternativos:** Código, Descrição, Qtd/Quantidade, Custo unitário e Centro de custo também servem. O cabeçalho pode estar abaixo de linhas de título.
- **Quantidade:** "Utilização livre" (estoque) vira saída do estoque, com quantidade negativa. Uma coluna "Quantidade" entra com o sinal que tiver.
- **Custo unitário:** é o valor da linha dividido pela quantidade, com as casas necessárias para o total bater com a planilha.
- **Linhas ignoradas:** linhas sem material ou com quantidade zero (por exemplo, a linha de total) ficam de fora, e a mensagem informa quantas.
- **Remarks:** com um único comentário (por exemplo, LOSS), o portal preenche Reason, Main reason e Action. Texto que você já digitou não é trocado.
- **Lista longa:** a partir de 13 itens, os itens aparecem numa tabela compacta e editável. Nela, **Centro de custo de todos os itens → Aplicar** troca o CC de uma vez, e a Action acompanha. **Limpar itens** esvazia a lista.
- **Até 300 itens por formulário.** O PDF traz 20 itens e os quatro quadros de assinatura na 1ª página. Os demais itens vão em páginas de continuação (40 por página), com "Página x/y" e o TOTAL geral. A conferência do PDF assinado compara todas as páginas.

---

# MB51-67 — Importação sem aviso de "regravado" e PR/PO em qualquer formulário

- **Importar PDFs existentes:** quem assinou o PDF antigo conta como assinado, mesmo que o arquivo tenha sido regravado depois. Saíram da importação os avisos de "não confere", "alterações depois da última assinatura" e "ID autoassinado". Quando alguém assina de novo um formulário importado, só essa assinatura nova é conferida.
- **PR, Data da PR, PO, centro de custo e Doc. SAP:**
  - **Rascunho** (inclusive um Scrap Form novo): o quadro **Reposição e baixa no SAP** aparece e salva junto com **Salvar rascunho**.
  - **Formulário importado:** salva com **Salvar dados**.
  - **Formulário emitido pelo portal:** ao mudar algum campo aparece **Salvar PR e PO** no rodapé. Na Baixa em CC, o botão é **Salvar Doc SAP**.

---

## Histórico da MB51-66 — BOMs do plano de produção (OEBOM) no 7000 × PROJETOS

A aba **7000 × PROJETOS** ganhou o quadro **BOMs do plano de produção (OEBOM)**. Serve para os projetos que não têm OPs cadastradas: você sobe o arquivo OEBOM da China e informa quantos ônibus ainda faltam, conforme o plano de produção.

## Como usar

1. **Adicionar BOMs (OEBOM)** → escolha um ou vários arquivos `…-DWB1339_OEBOM_A7_V9….xlsx`.
2. O portal lê no navegador:
   - a aba **采购明细（统计表）BOM（Stats）**, coluna **Overseas Factory Use Total** (quantidade usada no Brasil por ônibus; peças com 0, soldadas na China, ficam fora);
   - a aba **自制件KD清单 Self-made Part KD list** (peças KD). O mesmo material nas duas abas conta uma vez (vale a maior quantidade);
   - modelo, DWB e revisão pelo nome do arquivo (`BC22S02 · DWB1339`, `A7_V9`).
3. Informe os **ônibus restantes** de cada um (0 = projeto concluído) e clique **Salvar**. Mandar o mesmo DWB de novo substitui a BOM anterior.
4. **Analisar saldo 7000**. Demanda do projeto = quantidade por ônibus × ônibus restantes. Não usa OPs nem MB51.
5. Mudou o plano? Altere o número no card e clique **Salvar**: a análise já aberta recalcula na hora, sem ler o 7000 de novo.

As BOMs do plano entram junto com as BOMs × OP, com os mesmos papéis (Em produção, Vai entrar, Fora da análise) e a mesma planilha de devolução (coluna "Ônibus restantes (plano)"). Se um DWB do plano também estiver cadastrado como BOM × OP, a tela avisa para deixar um deles **Fora da análise** e não contar duas vezes.

Somente o **Administrador** cadastra, altera e apaga. O perfil Consulta vê. As BOMs do plano não aparecem no seletor da BOM × OP.

Conferência com os arquivos reais (12 OEBOMs + EXPORT 7000 de 02/10/2026): 597 manter, 19 excedente, 120 devolver tudo, R$ 512.246,36 para devolver — igual à planilha de análise feita à parte.

**Publicação:** igual às anteriores. Sem Secret novo e sem tabela nova (usa `datasets`/`entries` com id `plano:…`). Confirme **MB51-66** no rodapé ou `planBoms: true` em `/api/version`.

---

## Histórico da MB51-65 — Importar os formulários que já existem

Nas duas abas (Scrap Forms e Baixa em CC) há o botão **Importar PDFs existentes**. Ele cadastra os Scrap Forms e FO.FI.C.007 feitos antes do portal: PDF do Excel, assinado no Adobe.

1. Escolha vários PDFs de uma vez. Para cada um, o portal lê no próprio navegador:
   - o **tipo**: Scrap Form ou FO.FI.C.007. Dá para trocar na lista;
   - os **itens**: data, P/N, quantidade, descrição, defeito, causa, VIN, OP, preço e classe; no FO.FI.C.007, company/plant/WH, quantidade com sinal, custo e centro de custo;
   - a **data do formulário** e os **nomes** impressos no quadro de aprovação;
   - as **assinaturas**. Nos PDFs antigos os campos se chamam "Signature2…": cada um vale pela posição na linha de assinaturas (Produção, Qualidade, Logística, Financeiro, da esquerda para a direita) ou, no FO.FI.C.007, de cima para baixo (Solicitante, Gestor, SCM, Financeiro). O campo **Assinatura_Financeiro** já existente fica no quadro do Financeiro.
2. A lista mostra como cada um vai entrar. Por exemplo:
   - "Entra aguardando: falta Financeiro";
   - "Sem assinatura: entra como rascunho";
   - avisos de assinatura inválida, ID autoassinado ou PDF escaneado (sem texto).
3. **Importar**. Os formulários ganham número do portal em ordem de data (SCRAP-2026-0001…, CC-2026-0001…).
   - O PDF original fica guardado como versão 1, sem nenhuma alteração.
   - PDF sem nenhuma assinatura vira **rascunho**: o portal gera o PDF dele para assinar.
   - O mesmo PDF não entra duas vezes.
   - PDF assinado acima de 1,5 MB não cabe no portal e aparece bloqueado.
4. **Depois de importado:**
   - Os dados são só a transcrição do PDF e podem ser corrigidos com **Salvar dados**, sem mexer nas assinaturas. Use isso para preencher os itens de um PDF escaneado ou corrigir algo que a leitura errou.
   - Quando a Rosy assinar, anexe o PDF com **Anexar PDF assinado**, como num formulário do portal. A conferência compara a página com o PDF importado.

---

## Histórico da MB51-64 — Baixa em CC (FO.FI.C.007) no portal

A aba **SCRAP FORM** agora tem dois documentos, cada um com sua lista: **Scrap Forms** e **Baixa em CC · FO.FI.C.007**. O portal guarda e cria os PDFs dos dois. A aba BAIXA CC da planilha continua no Google Sheets e o portal não a lê.

## Fluxo da baixa em CC

1. **Nova baixa em CC**, ou **Criar baixa com eles** no quadro "Scrap Forms prontos para baixa". Esse quadro conta os Scrap Forms assinados por todos que ainda não estão em nenhum FO.FI.C.007.
2. **Origem: Scrap Forms.** Marque os formulários e clique em **Incluir itens dos selecionados**. Cada peça vira um item com:
   - **quantidade negativa**, que é a saída do estoque;
   - o **preço unitário do Scrap Form** como custo unitário;
   - BR00 / BR02 / 7000 e o centro de custo **BR000411 – Operational - Chassis** como padrão. O portal lembra o último centro de custo usado e tudo pode ser editado.

   Os textos de REMARKS (motivo principal, REASON e ACTION) são preenchidos em inglês, como no modelo. Texto editado à mão não é trocado.
3. **Itens à mão** também funcionam: company, plant, WH, código, descrição (vem da BOM), quantidade, custo unitário (MM60 ou último Scrap Form), centro de custo e a descrição dele. Quantidade positiva é entrada (sobra no inventário), e o portal avisa. Limite: 20 itens.
4. **Gerar PDF para assinatura.** O PDF sai em uma página A3 paisagem, no layout do *FO.FI.C.007 - INVENTORY ADJUSTMENT*:
   - cabeçalho com o mês de referência e o número **CC-2026-0001…**, uma numeração própria que nunca é reaproveitada;
   - tabela de itens com TOTAL de quantidade e de custo;
   - REMARKS;
   - quadro **APPROVAL** com os **4 campos de assinatura digital obrigatórios**: Assinatura_Solicitante (Requester), Assinatura_Gestor (Direct Manager), Assinatura_SCM (SCM Manager) e Assinatura_Financeiro (Finance Department).
5. **Enviar, assinar no Adobe e anexar o PDF assinado** funcionam como no Scrap Form, com as mesmas conferências (certificado, conteúdo igual ao emitido, cópia antiga, assinatura reaproveitada). A baixa só fica **Assinada** com os quatro quadros conferidos. Uma assinatura feita num campo do Scrap Form não conta aqui.
6. Depois de emitido, anote o **Documento SAP da baixa**. Ele fica só no portal.

Na lista de Scrap Forms, cada formulário incluído numa baixa mostra **Baixa CC-…**. O botão **Conferir um PDF** confere os dois tipos.

### Banco de dados

Há duas tabelas novas, `cc_forms` e `cc_counters`, que o portal cria sozinho no primeiro acesso. Os PDFs ficam na mesma tabela `scrap_files`. Os scripts de cópia do D1 e de preparação do Turso já incluem as tabelas novas.

---

## Histórico da MB51-63 — SCRAP FORM sem leitura da planilha

- O portal **não lê mais a aba BAIXA CC** do Google Sheets. A aba continua na planilha, do jeito que está; o portal só não depende dela.
- Saíram o botão "PDFs da planilha (BAIXA CC)", a rota que lia a aba e o arquivo `BAIXA_CC_modelo.xlsx`.
- Os Scrap Forms e os PDFs (gerado e assinados) ficam guardados no próprio portal, como na MB51-62.
- Novo quadro **Reposição e baixa no SAP** em cada formulário emitido: **PR**, **Data da PR**, **PO**, centro de custo e documento SAP da baixa. Ficam só no portal (não mudam o PDF assinado), aparecem na lista e entram na busca.

---

## Histórico da MB51-62 — SCRAP FORM: preencher, gerar o PDF para assinatura e guardar o PDF assinado

A aba **BAIXA CC** virou **SCRAP FORM**. O link antigo (`?modulo=baixas`) continua funcionando. A leitura da aba BAIXA CC da planilha continua disponível no botão **PDFs da planilha (BAIXA CC)**.

## Fluxo

1. **Novo Scrap Form.** Para cada item, preencha data, P/N SAP, quantidade, descrição do defeito, causa (A–H), N° VIN, ordem de produção e preço unitário.
   - Ao digitar o P/N, o portal busca a **descrição e a classe (A/B/C) nas BOMs cadastradas**. Se o P/N estiver em mais de uma BOM, vale a classe mais alta.
   - Se a descrição ou a classe digitada for diferente da BOM, aparece um aviso com o botão **Usar a da BOM**.
   - **Buscar preços na MM60** lê a aba MM60 e preenche os preços vazios (Preço ÷ Unidade preço).
   - Formulários anteriores sugerem o último preço do P/N e o VIN de cada OP.
   - **Duplicar** cria outro item com a mesma OP, VIN e defeito.
   - Limite: 18 itens por formulário.
2. **Gerar PDF para assinatura.** Se faltar algum campo, o portal salva o rascunho e destaca o que falta. Com tudo preenchido, ele gera o PDF e baixa o arquivo. O PDF tem:
   - uma página Carta paisagem, no layout do Scrap Form;
   - número próprio (SCRAP-2026-0001…), que nunca é reaproveitado;
   - datas em dd/mm/aaaa, valores em R$ e o total do formulário;
   - legenda das causas e nomes dos responsáveis;
   - **um campo de assinatura digital vazio em cada quadro**: Assinatura_Producao, Assinatura_Qualidade, Assinatura_Logistica e Assinatura_Financeiro.
   - O Financeiro só é exigido se houver item classe A ou B. Se todos os itens forem classe C, o quadro sai como "N/A".
3. **Enviar para assinatura.** O botão **E-mail com PDF** baixa o PDF e abre o e-mail já com o texto ("Falta: …"); é só anexar. Também dá para usar **Compartilhar…** (quando o navegador permite) ou **Copiar texto** para o Teams.
4. **Assinar no Adobe**, como hoje. Cada responsável abre o PDF, clica no campo do **próprio quadro** e assina com o ID digital.
5. **Anexar PDF assinado.** Toda vez que um PDF voltar com mais assinaturas, anexe-o no formulário. O portal confere no navegador:
   - **quem assinou** e em que quadro, pelo nome do certificado, não pelo nome digitado no Adobe;
   - se **cada assinatura é válida**: o conteúdo coberto não mudou e a assinatura criptográfica confere com o certificado. Uma assinatura que não dá para conferir não preenche o quadro;
   - se a página é **a mesma emitida pelo portal**, sem itens, valores ou nomes trocados e sem nada desenhado por cima;
   - se o arquivo é **mais antigo** que o já guardado, por faltar uma assinatura já registrada;
   - se a **mesma assinatura** foi reaproveitada em dois quadros;
   - **quem ainda falta**.

   Arquivo que falha nessas conferências não é salvo.
6. Com os quadros obrigatórios assinados, o formulário fica **Assinado**. O PDF final fica guardado no portal: **Baixar PDF assinado**, **E-mail com PDF** (marca como enviado), **Copiar texto**. Opcional: anote centro de custo e documento SAP da baixa.

## Outros pontos

- **Conferir um PDF**: confere as assinaturas de qualquer Scrap Form, inclusive os antigos feitos no Excel. Roda só no navegador; o arquivo não é enviado.
- Avisos que **não bloqueiam**:
  - mesma pessoa em dois quadros;
  - quem assinou é diferente do nome previsto (aparece "Previsto: …");
  - ID digital próprio (autoassinado);
  - alterações depois da última assinatura.
- O portal **não confere a cadeia do certificado** até a certificadora da BYD; isso continua sendo feito pelo Adobe.
- **Reabrir para corrigir** volta o formulário para rascunho. As assinaturas deixam de valer e os PDFs anteriores ficam no **Histórico de PDFs**. Um formulário já assinado por todos só pode ser reaberto pelo administrador.
- **Perfis**: Administrador e Analista preenchem e anexam. Consulta vê, baixa e envia. Apagar formulário já emitido: só o administrador.
- **Limites**: PDF de até 1,5 MB (o gerado tem cerca de 15 KB; com 4 assinaturas, cerca de 100 KB). O PDF fica no banco em partes, dentro dos limites do D1 e do Turso.

## Publicação

Envie o pacote para o GitHub como antes. **O pacote não traz o `wrangler.jsonc`**, e o do repositório fica como está. Não há Secret novo. As tabelas `scrap_forms`, `scrap_counters` e `scrap_files` são criadas sozinhas no primeiro uso. Nova dependência: `pdf-lib`, que o build instala pelo `package.json`/`pnpm-lock.yaml`. Confira **MB51-62** no rodapé.

Validação:
- 187 testes de regras. Os 18 novos do Scrap Form cobrem preenchimento, PDF, leitura de assinaturas válidas, adulteradas, forjadas, sem certificado, reaproveitadas e em campo fora do quadro, RSA-PSS, ECDSA, certificado por SKI e conteúdo trocado entre assinaturas.
- 49 testes de interface. Os 3 novos cobrem gerar, anexar o assinado e conferir um PDF.
- 6 testes da API e a suíte do banco em D1 e Turso: numeração sem reaproveitar, versões em partes, conflito, perfis, reabertura e exclusão.
- As assinaturas dos 16 PDFs reais do Scrap Form foram conferidas com o resultado idêntico ao do pyHanko.
- Build aprovado. Fluxo completo conferido no Chromium (desktop e celular): gerar no navegador, assinar os 4 quadros e anexar.

---

## Histórico da MB51-61 — Aba 1300 removida; nova aba BAIXA CC

## O que mudou

- A aba **1300 · ADITIVOS** saiu do portal (menu, rotas, leitura do Sheets e textos). Links antigos `?modulo=aditivos` abrem a tela inicial.
- Nova aba **BAIXA CC**: baixas de centro de custo (FO.FI.C.007) com o PDF de cada uma.

## Como montar a aba na planilha do portal

1. Crie uma aba chamada **BAIXA CC** (também vale `BAIXAS CC`, `BAIXA CENTRO DE CUSTO` ou `BAIXAS`).
2. Na primeira linha, coloque os títulos. A ordem não importa:

| Coluna | Obrigatória | Observação |
|---|---|---|
| Centro de custo | sim | ex.: CC1001 |
| Documento | sim, ou PDF | nº do FO.FI.C.007 / documento SAP |
| PDF | sim, ou Documento | link de compartilhamento do arquivo no **Google Drive** |
| Data | não | data da baixa (dd/mm/aaaa) |
| Descrição do centro de custo | não | nome da área |
| Material, Descrição, Quantidade, UMB | não | |
| Valor | não | em R$ |
| Motivo, Solicitante, OP, Status | não | |

3. Uma linha por baixa. Suba o PDF no Drive (botão direito → **Compartilhar → Copiar link**) e cole o link na coluna PDF, como texto. `=HYPERLINK("link";"texto")` também funciona quando o portal usa a conta de serviço Google. Chip de arquivo do Google ("@arquivo") não funciona: o portal não recebe o link do chip.

O arquivo `BAIXA_CC_modelo.xlsx` tem os títulos e uma linha de exemplo. Importe-o como nova aba da planilha (Arquivo → Importar → Inserir nova página) e renomeie a aba para **BAIXA CC**.

## Na tela

- A aba é lida uma vez ao abrir; depois, só em **Atualizar**.
- Indicadores: total de baixas, valor baixado, centros de custo e linhas sem PDF.
- Filtros: busca, centro de custo, mês e com/sem PDF. Os cartões por centro de custo também filtram.
- **Ver PDF** abre o arquivo do Drive dentro do site. Quem não tiver acesso ao arquivo no Google vê "Acesso negado"; aí é preciso compartilhar o arquivo ou a pasta com essa pessoa. **Abrir no Drive** abre em outra aba.
- **Baixar Excel** com todas as linhas do filtro e o total por centro de custo.
- O portal só consulta. Não grava na planilha, no Drive nem no SAP. Só links `http(s)` viram botão; o resto aparece como "Link inválido".

## Publicação

Pacote MB51-61: sem Secret novo e sem mudança de tabelas.

Validação: 169 testes de regras (7 novos da BAIXA CC: colunas, datas, links, PDF do Drive, leitura protegida contra a aba errada), 46 de interface, 6 da API e suíte do banco em D1 e Turso. Build aprovado. Conferido no Chromium em desktop e celular.

---

## Histórico da MB51-60 — Botão "Tudo OK"

Novo botão **✓ Tudo OK (N OPs)**, somente para o administrador. Fica na barra da **BOM × OP** (ao lado de "Marcar tudo como OK") e no **GRÁFICO**.

- Um clique, com confirmação, marca **todas as OPs da BOM ativa como Concluídas**. Os cartões e as barras ficam verdes (100%), e **todos os itens aparecem como OK** ("✓ OK · OP concluída", linha verde).
- É **uma única gravação** no banco (status das OPs), não uma marcação por material. Uma BOM com 74 OPs e 43 mil itens não gasta a cota de gravações do D1.
- As OPs concluídas saem dos pedidos do **Warehouse** e da reserva do **7000 × PROJETOS**.
- Nada é lançado no SAP. As diferenças BOM × MB51 continuam nas abas e no Excel para auditoria, com a observação de que a OP foi concluída pela equipe.
- Com todas as OPs concluídas, o botão vira **Reabrir todas as OPs**, que volta todas para "Não iniciada". As marcações feitas item a item continuam salvas.
- Uma OP pode continuar sendo concluída ou reaberta sozinha, no botão de status dela; os itens acompanham.
- "Marcar tudo como OK" (item a item) agora ignora itens de OPs já concluídas.

Validação: 162 testes de regras, 45 de interface (2 novos: Tudo OK/Reabrir e perfil consulta sem o botão), 6 da API e suíte do banco (lote de 74 OPs numa transação, OP de outra BOM recusa o lote, só admin). Build aprovado.

---

## Histórico da MB51-59 — Publicar no Worker `controlofproduction` (conta nova)

**Leia `MUDAR-DE-CONTA.md` antes de publicar.**

- O `wrangler.jsonc` usa o nome `controlofproduction` e **não tem `database_id`**. O deploy liga (ou cria) o banco `controle-producao-db` da conta onde publica. Isso resolve o erro `D1 binding 'DB' references database 'c21fba5e…' which was not found [code: 10181]`.
- `REQUIRE_PASSWORD=true` agora vem do próprio arquivo. Um Worker novo sem `PORTAL_PASSWORD` fica bloqueado, nunca aberto sem senha.
- Novo `scripts/copiar-banco-d1.mjs`: converte o `wrangler d1 export` da conta antiga num SQL que pode ser aplicado na conta nova. Funciona mesmo se as tabelas já existirem, não duplica nada ao repetir e não apaga o que já está lá. Copia BOMs, status, marcações e notas da Ana; não copia sessões.
- Ensaio feito com dois bancos D1 locais: exportar, converter e aplicar duas vezes num banco que já tinha uma nota nova. Resultado: contagens corretas, nota nova preservada, quebras de linha, aspas e acentos intactos.
- Nenhuma mudança nas regras do portal. 162 testes de regras, 43 de interface, 6 da API e suíte do banco (D1 e Turso) aprovados.

---

## Histórico da MB51-58 — Cadastro de BOM no formato SAP (sem OPs no cabeçalho)

## Por que a BOM 1363 não entrava

O arquivo `BOM BC22S02_1363.xlsx` tem as abas COMPARAÇÃO, **BOM SAP**, KIT ENC, MB52 e MM60.

- A janela abria na **primeira aba (COMPARAÇÃO)**, que não tem coluna UMB.
- A BOM de verdade está na aba **BOM SAP** (Item lista técnica, Material, Qtd.necessária, UMB, CLASSIFICAÇÃO), mas **não tem números de OP** em lugar nenhum. A versão anterior só aceitava BOM com as OPs nas colunas, como na aba CONSUMO da BOM 1268.
- O erro aparecia só num aviso rápido, e **Confirmar importação** ficava cinza sem explicação.

## O que mudou

- **Escolhe a aba certa sozinha.** Cada aba aparece com um resumo, por exemplo `BOM SAP · 582 materiais · sem OPs no cabeçalho`. Abas MB52, MM60, KOB1 e COOIS não são tratadas como BOM.
- **Confere sozinho** ao abrir o arquivo e a cada mudança. O erro fica **dentro da janela**, dizendo o que falta e qual aba usar.
- **OPs coladas.** Se a aba não tem OPs nas colunas, aparece o campo **OPs desta BOM**. Cole os números (um por linha, ou separados por espaço/vírgula). Também aceita uma aba **Ordens** com Modelo + Ordem.
- **Cabeçalho abaixo de título** e colunas SAP comuns (`Item lista técnica`, `SAP No.`, `BOM QTY`, `Unit`) são reconhecidos. `Qtd.necessária` tem prioridade sobre uma coluna "Quantidade" genérica.
- **Aba MB51 no arquivo é opcional.** Se ela não cruzar, a BOM entra assim mesmo e a MB51 do Google Sheets é lida em **Atualizar dados**.
- Modelo e revisão vêm do nome do arquivo (`BOM BC22S02_1363.xlsx` → **BC22S02**, **BOM 1363**). Dá para trocar antes de confirmar.
- **Corrigir nome/OPs**: além de nome e revisão, dá para **incluir OPs novas** liberadas para a mesma BOM. Depois clique em **Atualizar dados**.
- A janela rola por dentro em telas baixas (notebook 1366×768).

Teste com o arquivo real: aba BOM SAP detectada, 582 materiais (A 15 · B 42 · C 525; PCS, M, KG, L), cadastro enviado com as OPs coladas (~130 KB).

## Como cadastrar a BOM 1363

1. **BOM × OP → Cadastrar nova BOM** → escolha o arquivo.
2. Confira **Modelo** e **Revisão** e mantenha a aba **BOM SAP**.
3. Cole as **OPs desta BOM** e clique **Confirmar importação**.
4. Clique **Atualizar dados** para ler a MB51 dessas OPs.

## Validação

160 testes de regras (8 novos da importação), 43 de interface (importação completa pelo arquivo, erro na janela, OPs coladas), 6 da API e a suíte do banco em D1 e Turso (edição de OPs). Build aprovado. Publicação igual à anterior; confirme **MB51-58** no rodapé. Sem Secret novo e sem mudança de tabelas.

---

## Histórico da MB51-57 — Apagar/corrigir BOM, isolamento por BOM e revisão geral

## Apagar uma BOM cadastrada errada

Em **BOM × OP**, abaixo de **Cadastrar nova BOM**, o administrador tem:

- **Corrigir nome** — muda só o modelo/revisão que aparece no seletor (ex.: `BC22X — CONSUMO` → `BC22X — BOM 1339`). Linhas, OPs, status e marcações continuam iguais.
- **Apagar esta BOM** — abre uma confirmação com o resumo da BOM. **Baixar cópia antes** gera um Excel no formato de importação. **Apagar definitivamente** remove, numa única transação, a BOM, os **status das OPs** e as **marcações OK** dela. Não altera SAP, planilhas, depósitos, outras BOMs nem notas da Ana.

Proteções: somente **Administrador**; mesma origem; a BOM precisa estar na mesma versão aberta na tela (se outra pessoa reimportou, a exclusão é recusada). A BOM de referência do pacote (**BC22X — OP1268 · 02/09/2026**) não pode ser apagada nem renomeada, porque ela volta pelo pacote. Perfil **Consulta** não vê os botões.

Depois de apagar, o seletor passa para outra BOM automaticamente. Um link antigo para a BOM apagada também volta para uma BOM válida.

## Conferência: cada BOM puxa só os próprios dados

Conferido no código e em testes automáticos:

- A tela só aceita a resposta cujo `id` é a BOM selecionada; respostas atrasadas de outra BOM são descartadas.
- A MB51 é cruzada somente com as OPs da BOM ativa. Teste: a MB51 tem 9 PCS do mesmo material numa OP de outra BOM, e o consumo exibido continua sendo só o da OP desta BOM.
- Status das OPs e marcações OK são gravados por BOM. Apagar uma BOM não mexe nos status da outra.
- A tela da BOM é recriada ao trocar de BOM, sem herdar filtros, saldos ou marcações da anterior.
- A BOM ativa aparece no título da Visão geral (ex.: **BC22X · OP1268 · 02/09/2026 · Todas as 74 OPs desta BOM**) e fica no endereço (`?bom=`). Recarregar a página mantém a mesma BOM.

Correções encontradas na revisão:

- **Cadastrar nova BOM do rodapé** importava direto, usando o **nome da BOM que estava aberta** e o nome dela para escolher abas/OPs da planilha. Agora o rodapé abre o mesmo cadastro com **Modelo** e **Revisão**.
- O cadastro enviava junto os dados de MB51/SCRAP da BOM aberta (podia passar do limite de 15 MB). Agora envia só as linhas e OPs do arquivo novo.
- Ao conferir o arquivo, o cadastro avisa se **já existe BOM com o mesmo modelo e revisão** ou se **as OPs já estão em outra BOM**. Cada BOM tem status e marcações próprios, então OPs repetidas costumam indicar BOM duplicada.
- **7000 × PROJETOS**: com duas BOMs repetindo as mesmas OPs, uma OP **Concluída** numa BOM era contada como aberta na cópia. Agora a OP concluída em qualquer BOM considerada vale para todas, e a tela sugere apagar a BOM duplicada.
- **Marcar tudo como OK** mostrava, por exemplo, 42.846 itens, mas o servidor aceita até 5.000 por envio, então a ação falhava. Agora envia em partes de 1.000, mostra o progresso e ignora itens já atendidos pela MB51 (menos gravações no D1). O mesmo vale para **Limpar marcações**.
- Seletor de BOM mostra a quantidade de OPs e corta nomes longos com reticências no celular.

## Validação

- TypeScript e build aprovados.
- 152 testes de regras, 42 de interface (6 novos), 6 da API e a suíte do banco em **D1 e Turso** com exclusão/renomeação (permissão, origem, versão, BOM protegida, remoção de status/marcações só da BOM apagada).
- Varredura no Chromium de todas as 9 abas em desktop e celular com a BOM real do pacote e duas BOMs como as do seu print: sem erros de tela e sem rolagem horizontal da página.

## Publicação

Igual às anteriores: envie para a raiz do repositório, `pnpm run build`, deploy Wrangler. **Sem Secret novo e sem mudança de tabelas.** Confirme **MB51-57** no rodapé ou em `/api/version` (`bomDelete: true`).

---

## Histórico da MB51-56 — Saldo 7000 × Projetos (devolução ao 2000)

Nova aba **7000 × PROJETOS**. Ela cruza **todo o saldo livre do 7000** com **todas as BOMs cadastradas** (cada BOM = um projeto) e mostra, material por material:

- em qual projeto ele é usado (BC22X · OP1268, BC10X · BOM 1400…);
- quanto as OPs abertas desses projetos ainda precisam;
- quanto **manter no 7000** e quanto **devolver ao 2000** antes da entrada do próximo projeto.

Nada é reservado, movimentado ou lançado no SAP. É uma orientação para o Warehouse, com planilha para enviar.

## Como usar

1. Cadastre a BOM do projeto que vai entrar (rodapé **Cadastrar nova BOM**), com as OPs no cabeçalho, como nas outras BOMs.
2. Abra **7000 × PROJETOS**. Em **Projetos (BOMs)**, escolha o papel de cada BOM:
   - **Em produção** — segura saldo primeiro;
   - **Vai entrar** — segura o que sobrar depois dos projetos em produção;
   - **Fora da análise** — projeto encerrado: não segura saldo, aparece só como informação.
3. Clique **Analisar saldo 7000**. A leitura do 7000, da MB51 e do SCRAP acontece **somente nesse clique**. A MB51 é lida **uma única vez** e conciliada com todas as BOMs.
4. Filtre **Devolver ao 2000** e clique **Baixar planilha de devolução** (`Devolucao_2000`, `Uso_por_Projeto`, `Criterios`).

Trocar o papel de um projeto recalcula na hora, sem nova leitura. A escolha fica salva no navegador de quem usa; não altera BOMs, status das OPs nem o banco.

## Como a conta é feita

1. **Demanda restante por projeto** = soma, nas OPs abertas, de máximo(BOM − consumo efetivo MB51/SCRAP, 0) — a mesma conciliação da BOM × OP.
   - OP **Concluída** e item marcado **OK** pelo administrador não contam.
   - OP sem nenhum 261/262 na MB51 = ainda não iniciada → conta a **BOM cheia**.
   - Consumo sem conciliação confiável → conta a BOM cheia (lado seguro: devolve menos).
   - Com **Descontar o que a MB51 já consumiu** desmarcado, ou se a MB51 falhar, a demanda é a BOM cheia das OPs abertas.
2. O saldo do 7000 (material + unidade, centro BR02) é reservado **uma única vez**: primeiro **Em produção**, depois **Vai entrar**, na ordem da lista.
3. **Devolver ao 2000** = saldo livre 7000 − quantidade reservada.

| Saldo 7000 | BC22X (em produção) | BC10X (vai entrar) | Manter no 7000 | Devolver ao 2000 |
|---:|---:|---:|---:|---:|
| 20 PCS | precisa 6 | precisa 10 | 16 | **4** |
| 20 PCS | Fora da análise | precisa 10 | 10 | **10** |
| 20 PCS | precisa 0 (OPs já consumiram) | não usa | 0 | **20** |
| 8 PCS | precisa 6 | precisa 10 | 8 (faltam 8) | **0** |

| Situação | Significado |
|---|---|
| Devolver tudo ao 2000 | Nenhum projeto considerado usa o material, ou as OPs abertas não precisam mais dele. |
| Devolver excedente ao 2000 | Parte do saldo fica reservada; o restante volta. |
| Manter no 7000 | Todo o saldo é necessário; pode mostrar quanto ainda falta. |
| Conferir antes de mover | Unidade do 7000 diferente da BOM, saldo negativo/desconhecido ou BOM sem quantidade. Não há conversão automática. |

Cada linha tem **Ver conta** com a reserva de cada projeto. A mesma OP cadastrada em duas BOMs consideradas conta só na primeira (aviso na tela). Códigos com saldo zero ficam fora da lista.

**Limites:** o projeto novo precisa estar cadastrado como BOM; o saldo do 2000 não é consultado (a sugestão é só a quantidade a devolver); os papéis não são compartilhados entre usuários — o Excel registra em `Criterios` quais papéis foram usados.

## Outras mudanças da MB51-56

- Links diretos (`?modulo=projetos`, `?modulo=ana`, depósitos) não baixam mais a BOM padrão e os status antes de abrir a tela. Menos leituras no D1.
- Menu superior em 3 colunas no celular (9 módulos em 3 linhas).
- Leitura MB51/SCRAP reorganizada em funções reaproveitadas; as regras da BOM × OP, Warehouse e SCRAP não mudaram.

## Validação

- TypeScript e build de produção aprovados.
- 151 testes de regras (15 novos da aba 7000 × PROJETOS), 36 testes de interface em DOM (2 novos) e 6 testes da API aprovados.
- Teste no Chromium com a BOM real do pacote (BC22X OP1268, 74 OPs, 579 linhas), o 7000 do pacote (1.749 materiais) e uma segunda BOM de teste: análise em cerca de 1,7 s com 22 mil movimentos MB51 processados no Web Worker, sem erros no console e sem rolagem horizontal no celular. Os preços usados nesse teste visual eram fictícios; o pacote não altera dados.

## Publicação

Igual à MB51-55: envie o conteúdo para a raiz do repositório **Controle-de-produ-o-Wesley**, `pnpm run build` e o deploy Wrangler que já funciona. **Não há Secret novo nem mudança de tabelas.** Confirme **MB51-56** no rodapé ou em `/api/version` (`stock7000Projects: true`). Não envie `dist`, `node_modules` ou `.vite-cache`.

---

## Histórico da MB51-55 — integração Turso preparada

A versão permite escolher D1 ou Turso por configuração. A integração foi testada localmente; a conexão online, a migração dos dados reais e a publicação ainda dependem da conta e do backup do banco atual.

**Comece pelo arquivo `TURSO-PASSO-A-PASSO.md`.** Ele orienta o cadastro gratuito, a exportação do D1, a conferência da cópia e a ativação no Worker.

O padrão continua sendo D1. `DATABASE_PROVIDER=turso` exige URL, Secret e a cópia validada do banco. Um banco Turso vazio não é ativado. As regras do painel permanecem as da MB51-54.

## Histórico da MB51-54

# Consultas leves e erro do servidor identificável


## Correção da falha de carregamento

O print da MB51-53 mostra que o servidor falhou ao consultar a BOM e os status. A mensagem antiga era um retorno genérico HTTP 503, sem o motivo original. O erro exato do banco em produção ainda não pôde ser confirmado: as consultas externas ao portal foram bloqueadas e não houve acesso ao log da conta Cloudflare.

Nesta revisão:

- **Consulta das marcações mais leve:** quando a revisão não mudou, lê apenas uma linha de `manual_check_state`. A versão anterior contava todos os itens marcados a cada consulta. Essa varredura repetida aumentava o uso do banco; dependendo da quantidade de itens e usuários, pode contribuir para atingir a cota diária.
- Marcações antigas sem revisão continuam disponíveis por uma consulta indexada `LIMIT 1`; nenhuma marcação foi removida ou recriada.
- O erro do servidor informa um código: limite diário de leitura/gravação, limite de armazenamento, estrutura incompatível ou vínculo DB incorreto. O detalhe técnico fica no log com uma referência, sem colocar SQL na mensagem pública.
- Após erro, as consultas automáticas de status/marcações deixam de insistir a cada cinco segundos. Respeitam o prazo informado pelo servidor; falhas comuns usam intervalos progressivos de 30 segundos até cinco minutos.
- Em funcionamento normal, as marcações continuam sincronizando a cada cinco segundos na aba visível. MB51, SCRAP e depósitos continuam sob atualização manual.
- **Tentar novamente** recarrega a BOM, a lista de modelos e os status juntos. **Tentar status novamente** reinicia somente a consulta dos status.

A atualização não altera o vínculo D1, o esquema das tabelas, as BOMs ou os lançamentos SAP. Corrige uma consulta excessiva e torna o diagnóstico acessível; não garante remover uma limitação já ativa na conta Cloudflare.

### Se continuar bloqueado após publicar

Confirme **MB51-54** no rodapé e copie o código da nova mensagem. Não é necessário apagar o banco nem importar a BOM novamente para testar.

| Código | Significado / próximo passo |
| --- | --- |
| D1_DAILY_READ_LIMIT | Cota diária de leitura atingida. Conferir uso do D1 no painel Cloudflare. |
| D1_DAILY_WRITE_LIMIT | Cota diária de gravação atingida. Conferir uso do D1 no painel Cloudflare. |
| D1_STORAGE_LIMIT | Armazenamento atingiu o limite; avaliar a base antes de qualquer alteração. |
| D1_SCHEMA_MISMATCH | Tabelas/colunas não correspondem ao código; enviar o código e a referência para conferir a estrutura existente. |
| D1_NOT_FOUND / D1_BINDING_INVALID | Conferir o vínculo D1 chamado DB no Worker do Controle de Produção. |
| D1_QUERY_FAILED / SERVER_ERROR | Conferir no log do Worker o evento `portal_request_failed` com a referência exibida. |

Segundo a [documentação oficial do D1](https://developers.cloudflare.com/changelog/post/2026-09-01-d1-free-tier-limit-enforcement/), o limite diário do plano gratuito bloqueia consultas até a renovação à meia-noite UTC, sem apagar dados. Esse horário corresponde a **21h em São Paulo**. Só se aplica quando a mensagem confirmar limite diário.

Validação específica: testado que uma revisão inalterada executa **uma consulta indexada de revisão, sem COUNT**, que dados legados permanecem visíveis, que uma falha simulada de cota aparece com o código correto e que o botão de nova tentativa recupera BOM e status quando o serviço volta.

## Publicação

1. Extraia o ZIP. Envie o conteúdo para a **raiz do repositório Controle-de-produ-o-Wesley**, mantendo as pastas `app`, `lib`, `worker`, `scripts` e `public`.
2. Preserve o banco D1, as BOMs cadastradas e as variáveis/Secrets existentes. Build: `pnpm run build`. Mantenha o comando de deploy Wrangler que já funciona.
3. Publique interface e Worker juntos. Confirme **MB51-54** no rodapé ou em `/api/version`.
4. Em **BOM × OP**, selecione a revisão correta e clique em **Atualizar dados**. A conferência de consumo precisa da MB51 atual. Para os depósitos, use **Atualizar depósitos**; em **1300 · ADITIVOS**, use **Atualizar dados**.

Este ZIP contém o código completo. Não envie a pasta `dist` ou `node_modules`. A preparação deste pacote não publicou alterações nem modificou seu banco de produção.

## O que mudou

- **1300 · ADITIVOS** é a única aba de aditivos e líquidos. Lê a aba `1300` do Sheets; não usa uma aba `ADITIVOS` separada. Links antigos com `modulo=aditivos` abrem o 1300.
- Nova marca **W branca / WBYD**, cabeçalho opaco e tabela principal com oito colunas. A largura disponível da página é aproveitada, e a rolagem da tabela continua acessível no topo.
- Cada material mostra **Ver lançamentos e cálculo**: saídas 261, estornos 262, documentos, depósito, revisão da BOM, ajuste SCRAP e diferença resultante. Até cinco lançamentos são exibidos como amostra; a soma usa todos os registros válidos.
- A leitura e a conciliação de MB51/SCRAP passam para um Web Worker do navegador. A interface pode continuar respondendo durante esse processamento. Há retorno de erro e limite de tempo para consultas interrompidas.
- Cabeçalhos e chaves são preparados uma vez por leitura. Filtros e busca usam os dados já carregados. A atualização pesada continua **somente por clique**.

## Como a conta é feita

1. A chave é **Material + Ordem** das colunas SAP. NEW COD não sobrescreve uma Ordem preenchida. Uma OP abreviada só é reconhecida se identificar uma única OP da BOM.
2. No centro BR02, consumo líquido = soma das quantidades absolutas 261 − soma das quantidades absolutas 262. O depósito não restringe esse consumo: lançamentos do **2000 também entram**. Outros tipos não são presumidos como consumo de produção.
3. Documento + ano + item identifica cópias repetidas. O ano pode vir da data do documento/lançamento. Valores conflitantes ou unidades básicas incompatíveis ficam para conferência.
4. SCRAP já presente na MB51, pelo mesmo documento/ano/item e mesmos dados, **não é somado novamente**. Um documento SCRAP separado só complementa o consumo se tiver quantidade e tipo 261/262 comprováveis. Documento conflitante ou quantidade ausente não gera uma peça presumida. A nova regra vale para a leitura atualizada do Sheets.
5. A quantidade prevista vem da **BOM selecionada**. Diferença = máximo(previsto − consumo efetivo, 0). Ausência na extração não comprova falta física; pode indicar revisão, código ou período diferentes. OP sem movimentos fica para conferência.
6. Só depois se consulta o estoque: **7000 primeiro**, **2000 para o restante**, **1500 separado**. O saldo do 1300 aparece em sua própria aba e não é duplicado na cobertura.

Uma OP marcada como **Concluída** fica verde e 100% no acompanhamento da equipe e sai dos pedidos Warehouse. Essa marcação não altera documentos SAP. Diferenças da fonte permanecem auditáveis, com mensagem explícita na OP concluída.

## Aba 1300 no Google Sheets

Cabeçalhos na primeira linha, em qualquer ordem:

| Campo | Uso |
| --- | --- |
| Material | Obrigatório; código SAP como texto |
| UM básica | Obrigatório; KG, L, PCS etc. |
| Utilização livre | Obrigatório; saldo disponível |
| Texto breve material | Descrição opcional |
| Centro | BR02, quando informado |
| Depósito | Se presente, só entram linhas 1300 |
| Val.utiliz.livre | Valor opcional; campo vazio não vira preço zero |

O filtro **Unidade** separa KG, L e outras unidades. Não há conversão automática. A aba `ADITIVOS` pode continuar no seu Sheets, mas esta versão não a consulta.

## A OP 19000002315 dos prints

Foi consultada a MB51 real do Sheets em 28/09/2026. Dois exemplos explicam por que não é seguro forçar 100% no consumo:

- **20513481-00**: consumo 2 e estorno 2 no depósito 2000 → líquido **0**.
- **19667866-00**: nenhum lançamento desse código nessa OP na extração consultada.

Confira `AUDITORIA-MB51-53.md` e a amostra salva em `audit/`. Isso não confirma falta física. A BOM atual do banco do site e os dados internos do SAP não ficaram acessíveis nesta sessão; a comparação completa das 108 diferenças do print ainda exige a revisão correspondente e a extração SAP completa.

## Recursos mantidos da MB51-51

- Abas do cabeçalho com espaço entre os nomes, principalmente Warehouse e Check Ana. A navegação se reorganiza em telas menores.
- Filtro **Classe**: Todas, A, B, C e A + B. Funciona junto da busca por material/OP e do filtro de situação.
- Indicadores, tabela e Excel acompanham os filtros escolhidos. **Limpar filtros** volta à lista completa.
- Busca e filtros reunidos em um painel; informações de cálculo recolhidas em **Fontes e critérios do resumo**; classes com etiquetas e solicitação com destaque na tabela.
- O filtro seleciona os materiais depois da consolidação. O saldo não é recalculado nem duplicado ao trocar a classe. Quando um mesmo material aparece em mais de uma classe, sua quantidade consolidada de todas as OPs permanece identificada.
- O Excel registra a classe selecionada em `Criterios` e contém todos os materiais do filtro, inclusive os de outras páginas.
- Filtrar não consulta Google Sheets novamente. A atualização das fontes continua manual.

## Recursos mantidos da MB51-50

- **GRÁFICO** abre as marcações salvas sem precisar atualizar a MB51. Ao salvar **Concluída**, a OP fica verde e **100%** no acompanhamento operacional. **Aguardando Warehouse** fica amarela, sem percentual ou quantidade presumidos.
- O administrador pode mudar o status nos próprios cartões do gráfico. Usuários de consulta recebem o status compartilhado, sem permissão para alterá-lo.
- Os números de diferenças SAP foram retirados dos cartões ao lado das OPs e do acompanhamento operacional. Quantidades originais continuam disponíveis em **Consumo por classe** e **Diferenças BOM × SAP**; a marcação manual não cria lançamentos SAP.
- A nova aba **WAREHOUSE** consolida **todas as OPs da BOM ativa**, agrupando material e unidade. O seletor de BOM continua separando revisões; o resumo não mistura modelos diferentes.
- OPs concluídas e materiais marcados como OK pelo administrador são retirados da solicitação. Reabrir a OP ou desmarcar o item devolve a diferença existente à lista.
- Cada saldo 7000 é usado **uma única vez** para a soma da demanda de todas as OPs abertas. O 2000 cobre somente o restante; o 1500 é referência. Não há reserva nem movimentação de estoque.
- Exemplo: duas OPs precisam de 5 e 4 PCS; saldo 7000 = 6, saldo 2000 = 2. Demanda = 9, cobertura 7000 = 6, solicitar = 3, transferível do 2000 = 2, reposição adicional = 1 PCS. O saldo 6 não é contado uma vez para cada OP.
- **Baixar planilha para o Lougas** exporta `Total_por_Item`, `Falta_por_OP` e `Criterios`, com todas as linhas do filtro, inclusive as de outras páginas. O saldo compartilhado aparece somente no total por material.
- A busca por OP localiza materiais; os totais mantêm a demanda das demais OPs abertas que usam o mesmo material. Expanda **ver quantidades** para consultar cada ordem.

A MB51, o SCRAP e os depósitos continuam sendo atualizados **somente por clique**. Marcações usam uma consulta pequena a cada 5 segundos na aba visível (15 segundos em segundo plano), sem reler Google Sheets. Falhas ao salvar não são apresentadas como conclusão. Resultados sem saldo ou consumo confiáveis ficam identificados para conferência.

## Layout e navegação preservados

- Corrigido o painel de observações da Ana: o estilo de outra área dividia o conteúdo em duas colunas dentro da lateral. Agora ele tem uma única coluna, com largura própria.
- O gráfico da direita usa cartões por OP, com número da ordem, situação, total de materiais e contagens identificadas por cor e texto. As barras mantêm a proporção documental e não são porcentagens de fechamento físico.
- **Conferência e observações** leva direto aos filtros e à tabela. Clicar em um cartão abre a OP, reabre as notas e leva à conferência.
- **Recolher observações** libera a largura da tabela. Reabrir mantém o rascunho enquanto o módulo continuar aberto. O texto só é compartilhado depois de **Salvar observação**.
- Cabeçalho, filtros, indicadores, cartões, bordas, tipografia e espaçamentos foram padronizados. O portal continua usando a largura da página, com margens pequenas.
- As tabelas mantêm rolagem interna e a barra horizontal superior. OP/material permanece visível na rolagem horizontal do Check Ana e das diferenças BOM × SAP.
- Em telas menores, os gráficos passam para uma coluna, as notas ficam abaixo da tabela e os controles se reorganizam. As cores continuam acompanhadas de texto.
- O tema permanece escuro com detalhes claros; foram reduzidos efeitos de desfoque nos painéis. Nenhuma nova biblioteca de gráficos ou fonte externa foi adicionada.

A conciliação SAP, a prioridade do 7000, a atualização manual e as permissões existentes foram mantidas. A nova visão Warehouse acrescenta a consolidação do saldo entre OPs; os detalhes abaixo descrevem a consulta individual da BOM × OP.

## Saldo 7000 e 2000, lado a lado

Em todas as classes A, B e C, a comparação começa na **BOM da revisão selecionada × consumo MB51 da OP**, com a conciliação SCRAP existente. Estoque disponível não é consumo já apontado.

1. **Diferença de consumo** = máximo(BOM − consumo efetivo, 0).
2. **Coberto no 7000** = mínimo(diferença de consumo, saldo disponível 7000).
3. **Necessário do 2000** = diferença de consumo − coberto no 7000.
4. **Pode transferir do 2000** = mínimo(necessário do 2000, saldo disponível 2000).
5. **Sem saldo nos dois** = necessário do 2000 − pode transferir do 2000.

| Diferença de consumo | Saldo 7000 | Saldo 2000 | Necessário do 2000 | Pode transferir | Sem saldo nos dois |
|---:|---:|---:|---:|---:|---:|
| 10 | 10 | 0 | 0 | 0 | 0 |
| 10 | 4 | 6 | 6 | 6 | 0 |
| 10 | 4 | 2 | 6 | 2 | 4 |
| 0 | 0 | 0 | 0 | 0 | 0 |

Os exemplos usam uma única unidade. Se o 7000 cobre tudo, a orientação é **“Não precisa solicitar ao 2000”**. Ter saldo somente no 2000 ainda exige transferência. O estoque do 1500 aparece separado e não entra nessa conta.

Na lista, **Ver conta 7000 + 2000** abre os números usados naquela OP/material. As fontes e horários consultados estão em **Fontes e critérios de cálculo**. Os mesmos números entram no resumo exportado.

| Cor das linhas BOM × OP | Significado |
|---|---|
| Verde | Consumo atendido ou marcação manual do administrador, identificada na linha. |
| Azul | Há saldo no 7000; o consumo SAP ainda precisa ser conferido/apontado. |
| Amarelo | O restante pode ser transferido do 2000. |
| Vermelho | O saldo dos dois depósitos é insuficiente para a diferença de consumo. |
| Cinza | A base de consumo, a classe ou um saldo necessário precisa de conferência. |

**Nenhum saldo é reservado por este painel.** Cada OP consulta o saldo disponível do mesmo material e unidade no centro BR02. A mesma quantidade pode aparecer em várias OPs; isso não significa que cubra todas simultaneamente. Para decidir sobre várias OPs ao mesmo tempo, é necessária uma regra de prioridade/reserva.

Saldos negativos são exibidos, mas valem zero para disponibilidade. Base ausente ou unidade incompatível fica **desconhecida**, nunca é convertida automaticamente em saldo zero. Um depósito explicitamente diferente é excluído da consulta.

## OP ausente na MB51 e pendências falsas

Quando nenhuma linha de movimento 261/262 da OP aparece na MB51 recebida, o resultado fica em **Conferir dados**, com a orientação para verificar o período e a extração. A ausência da OP não gera centenas de faltas nem um percentual de consumo igual a zero. O valor da soma original é preservado internamente para auditoria.

Uma OP com movimentos válidos continua sendo comparada material a material: item não localizado nessa extração tem consumo zero na soma. A presença de alguns movimentos não comprova que o período exportado esteja completo. Confirme a revisão da BOM e a abrangência do export para a OP analisada.

Status manual ou encerramento na COOIS não cria consumo nem apaga divergências. Os gráficos distinguem o acompanhamento da equipe da cobertura documental. Sem dados comparáveis, mostram **—**. A ausência de SCRAP sozinha aparece como **SEM SCRAP**; não é um motivo para acusar duplicidade.

A atualização das fontes pesadas continua **somente por clique**. Filtros, gráficos e a abertura da conta usam os dados já carregados. O Check Ana, as notas compartilhadas e as marcações da versão anterior continuam disponíveis.

## Gráficos dentro do CHECK ANA

O gráfico circular conta **OPs**. As barras contam **materiais por OP**, com números ao lado. Clique na legenda para filtrar uma situação, ou em uma barra para abrir a conferência da ordem e a caixa de observações. A classificação da OP sempre considera todos os seus materiais, mesmo quando a tabela está filtrada.

| Cor no Check Ana | Significado |
|---|---|
| Verde | Todos os materiais comparáveis da OP estão sem diferenças. |
| Amarelo | Há apontamento identificado na COOIS e material com consumo KOB1 abaixo da BOM ZPP009. |
| Vermelho | Há consumo abaixo da BOM, sem evidência de apontamento na COOIS recebida. |
| Lilás | Há consumo acima da BOM, sem item abaixo dela. |
| Cinza | Há quantidade ou unidade a conferir. |
| Azul acinzentado | A OP está ausente de uma fonte; a conclusão fica suspensa. |

A confirmação é identificada por CONF/CNF, PCNF/MCNF ou quantidade boa confirmada positiva. A interface informa quando a confirmação é parcial. FORN, TECO, entrega física ou encerramento isolados não comprovam apontamento. A ausência de confirmação nesta leitura não afirma que ela inexiste no SAP.

**COOIS não gera consumo e não zera diferenças.** Esta regra amarela é do Check Ana. As cores manuais da aba GRÁFICO e da BOM × OP continuam sendo as marcações salvas pela equipe. As novas barras não representam percentual de fechamento físico.

## Caixa de escrita da Ana

Na lateral direita da tabela, selecione uma OP ou clique na ordem do gráfico. Digite e clique em **Salvar observação**. Em telas pequenas, a caixa aparece abaixo da tabela.

- **Anotar material**, na linha da tabela, vincula o texto àquela OP e código SAP.
- **Ver toda a OP** mostra as anotações gerais e as dos materiais dessa ordem.
- O histórico fica no banco compartilhado do site e permanece após novas leituras da planilha, importações e recarregamento da página.
- Quem salva vê o texto após a confirmação do servidor. Outros usuários com a mesma OP aberta recebem as notas na próxima consulta, a cada **15 segundos**, enquanto a aba está visível. O botão ao lado de Histórico permite consultar imediatamente.
- Essas consultas leem apenas notas. Não atualizam Google Sheets nem recalculam o check.
- O texto só é compartilhado após salvar. Um erro de gravação mantém o rascunho para tentar novamente. Trocar a OP preserva rascunhos enquanto o Check Ana estiver aberto; sair do módulo ou recarregar descarta o que ainda não foi salvo.
- O histórico é acrescentado: uma pessoa não sobrescreve a observação de outra. Para corrigir, registre uma nova observação. Há limite de 4.000 caracteres por nota.

### Acesso de escrita para Ana

**Administrador** já pode escrever. O acesso **Consulta** apenas lê.

Para Ana escrever sem poder mudar marcações, status das OPs ou importar bases, existe o perfil **Analista**. No mesmo Worker, em **Settings → Runtime → Variables and Secrets**, adicione um Secret chamado `PORTAL_ANALYST_PASSWORD`, com uma senha exclusiva de pelo menos 12 caracteres, e publique a configuração. É uma variável do **Runtime**, não da seção Builds. Ana usa essa senha na entrada normal do portal; o cabeçalho mostra **ANALISTA**.

Mantenha `REQUIRE_PASSWORD=true`, a senha administrativa e a senha de consulta já existentes. Não inclua senhas no GitHub. O histórico identifica o perfil que escreveu, não a identidade de uma pessoa que compartilhe a senha. No modo sem autenticação existente, todos os acessos continuam administrativos.

## Descrições em português

A tela e o CSV mostram a descrição em português. **Ver descrição original** mantém o texto do export e informa a origem do nome utilizado.

A prioridade é a descrição portuguesa da MM60 da leitura atual, seguida do texto português do próprio export. Para descrições estrangeiras dos códigos conhecidos, o pacote inclui o cadastro português SAP de referência e traduções técnicas identificadas. Foram cobertos os **655 códigos com texto chinês** na ZPP009 disponível para esta atualização. A descrição é apenas apresentação: não participa da chave nem dos cálculos.

Para um código novo sem nome português disponível, o site mantém o original com indicação de tradução não cadastrada. Inclua a descrição portuguesa na MM60 ou atualize o cadastro. Não há envio de materiais a um serviço externo de tradução, nem tradução automática garantida de códigos futuros.

## Conta e atualização

**Diferença = soma Qtd.total entrada KOB1 − soma BOM QTY ZPP009, por OP + Material.**

Estornos mantêm o sinal. Uma OP inteira ausente de uma das fontes é Base incompleta, não falta comprovada. Unidades incompatíveis suspendem o cálculo. COOIS, cores e observações não alteram quantidade ou valor. A MM60 continua prioritária para preços; estimativas por custo e moedas são identificadas.

A leitura das planilhas continua **somente por clique**. Gráficos usam os dados já carregados, com seis OPs por página; a tabela continua com 50 materiais por página. O módulo do Check Ana e seu catálogo são carregados sob demanda.

## Validação desta versão

- TypeScript e build de produção aprovados.
- 136 testes de regras, 34 testes de interface em DOM e 6 testes da API aprovados. Incluem documento repetido, estorno, unidade incompatível, SCRAP já contabilizado, processamento em thread separada, 1300, persistência D1, perfis e atualização compartilhada das marcações.
- Comparação real dos 597 lançamentos da OP 19000002315, com extrato e achados documentados.
- Medição local da função de conciliação, com 44.178 registros, 579 materiais e 74 OPs: versão anterior 5.347 ms; versão nova 322 ms. Uma execução por versão em Node; não mede Google Sheets, rede, renderização ou dispositivo do usuário.
- O arquivo principal de JavaScript tem aproximadamente 154 KB comprimido; o processamento das fontes usa um arquivo separado. Excel e Check Ana continuam carregados sob demanda.

Não foi possível fazer uma validação visual no navegador real nesta sessão. Os testes de interface montam os componentes, navegam, atualizam dados e verificam os resultados em DOM. Nenhum resultado foi declarado como conferência integral do SAP.

Comandos: `pnpm check`, `pnpm test`, `pnpm test:ui`, `pnpm test:api`, `pnpm build`.

A auditoria anterior do Check Ana permanece em `AUDITORIA-MB51-46.md`. Para auditar uma planilha de referência: `pnpm audit:ana "/caminho/BR00 - Check OPs 09.2026.xlsx" relatorio.json`.

