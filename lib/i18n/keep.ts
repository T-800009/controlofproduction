/**
 * Textos que o botão PT/EN deixa como estão, de propósito. Só o teste
 * tests/i18n.test.ts usa esta lista (ela não vai para o navegador): todo texto
 * de tela precisa estar no dicionário EN ou aqui, com o motivo.
 */
export const KEEP_TEXT: string[] = [
  // Sigla igual nos dois idiomas.
  "BOM",
  // Planilha OP × VIN exportada (BOM × VIN): fica em português, como as outras planilhas.
  "Lote do controle",
  "não encontrado",
  "Controle de produção",
  "Ligação",
  "Pela ordem: a menor OP com o 1º chassi do lote que entrou na linha, a 2ª com o 2º, e assim por diante.",
  "Resumo",
  "Gerado em",
  // Página de entrada: tem português e inglês próprios (worker/auth.ts).
  "Entrar · WBYD Controle de Produção",
  "Senha",
  "Sign in · WBYD Production Control",
  "Password",
  // Página de erro do servidor: tem português e inglês próprios (worker/server-errors.ts).
  "Production Control is temporarily limited",
  // FO.FI.C.007 (formulário de baixa por centro de custo): o formulário é em inglês.
  "Production Supervisor",
  "Responsible for Quality",
  "Logistics Supervisor",
  "Finance Department (If Class A or B)",
  "Requester",
  "Direct Manager",
  "SCM Manager",
  "Warehouse Manager",
  "Finance Department",
  "Damaged during assembly",
  "Improper Handling",
  "Malfunctioning",
  "Deteriorated",
  "Supplier Defect",
  "Broken",
  "Contaminated",
  "Wrong Application",
  // Nomes de quem aprova: nome próprio não se traduz.
  "André Ribeiro",
  "Marcus Gallo",
  "Gleiber Souza",
  "Rosymara Santos",
  "Wesley Souza",
  "Rogério Riese",
  "Luis Gomes",
  // Cobrança ao Warehouse (lib/dossie.ts): é o texto do e-mail, que sai em português.
  "Pedimos que o Warehouse informe: 1. o motivo da transferência e quem solicitou (requisição, e-mail ou chamado); 2. se a linha não precisa do material, a devolução ao depósito de origem (311) com o número do documento.",
  "Olá, Warehouse.",
  "as transferências abaixo",
  "a transferência abaixo",
  "Obrigado.",
  // Valores do CSV exportado do Check ANA (o arquivo sai em português).
  "NÃO",
  "Não informada",
];

export const KEEP_TEMPLATES: string[] = [
  // Planilha OP × VIN exportada (BOM × VIN).
  "{} OPs · {} chassis no lote · {} ligados · {} saíram da linha · {} na linha",
  // Cobrança ao Warehouse (e-mail em português).
  "[{}] Transferência {} sem justificativa · {}{}",
  "Reforçando a cobrança enviada em {} ({}ª cobrança).",
  "Encontramos {} para o depósito {} e precisamos do motivo.",
  "Dossiê: {}",
  "Material: {}{}",
  "Transferência: doc. {} ({}) · TMv {} · {} · {}{}",
  "Lançada: {}{}",
  "Texto no documento: {}",
  "Depois da transferência, no {}:",
  "• Consumo: {}",
  "• Saiu para outro depósito: {}",
  "• Parado: {}{}{}{}",
  "Prazo para resposta: {}.",
  // Resumo dos dossiês copiado para o e-mail/Teams (em português).
  "• {} · {} {} · {} · parado {} {}{} · {}",
  // Nome do arquivo da planilha do GRÁFICO.
  "Materiais a enviar {} {}.xlsx",
  // FO.FI.C.007 e Scrap Form: textos do formulário, em inglês.
  "Scrapped materials approved in Scrap Form {}. Parts damaged or defective in production, not repairable.",
  "Write off the scrapped quantities from warehouse {} through cost center {} - {}.",
  "Materials listed as {} in warehouse {}.",
  "Write off the quantities from warehouse {} through cost center {} - {}.",
  "Scrap Form {}{}",
];
