# Controle de Produção em ribero731

O repositório `T-800009/controlofproduction` publica em https://controlofproduction.ribero731.workers.dev pela branch `main`. O Worker `controle-de-produ-o-wesley` desta mesma conta é outro projeto. A instância em `wesleyoriginal31` permanece independente.

## Publicação pelo Cloudflare

Mantenha `pnpm run build` no campo de compilação e `pnpm run deploy` no campo de publicação. O segundo comando executa as verificações do portal e o script de publicação. Para conferir o destino sem publicar, use `pnpm run deploy:preflight` em um ambiente autorizado com o token do Cloudflare. Nunca salve senhas e tokens no Git.

O script verifica o ID da conta, o subdomínio, o nome do Worker e o UUID do D1. Se o Worker ainda estiver sem vínculos, o script consulta os metadados do D1 existente e confirma seu nome e UUID antes de conectar DB, ASSETS e AI com REQUIRE_PASSWORD=true. Nos próximos envios preserva os vínculos existentes e interrompe a publicação em caso de divergência. O provisionamento automático de bancos fica desativado.

## Dados e acesso

A publicação do código não transfere dados. Consulte [Mudar de conta](./MUDAR-DE-CONTA.md). Configure os segredos no painel do Worker de destino, inclusive `PORTAL_PASSWORD` com no mínimo 12 caracteres. A consulta começa fechada. Uma configuração de acesso já gravada no banco tem precedência sobre o valor inicial.

Antes de mudar o endereço usado pela equipe, confirme os projetos e os vínculos, valide as quantidades por tabela e abra uma amostra dos PDFs assinados. Mantenha a origem disponível até concluir a conferência.
