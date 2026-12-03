# Transferência do Controle de Produção

| Papel | Subdomínio | D1 controle-producao-db |
| --- | --- | --- |
| Origem, somente leitura | wesleyoriginal31.workers.dev | `1b4d3bd2-d4c9-453b-9783-37f316a65261` |
| Destino | ribero731.workers.dev | `b21c1b7f-8bc7-4f88-a8c8-401eb2330a1a` |

1. Confirme no painel de origem se o portal usa D1 ou Turso e se há armazenamento adicional. Uma cópia de D1 não inclui dados mantidos no Turso ou em buckets. Confira também os nomes das variáveis e segredos, sem imprimir valores.
2. Use a exportação autorizada do banco ativo da origem. Guarde a cópia fora do Git. Para D1, o [guia de importação e exportação](https://developers.cloudflare.com/d1/best-practices/import-export-data/) descreve o fluxo com Wrangler. Use uma pasta separada e confirme a conta selecionada antes de cada operação.
3. Em ambiente local protegido, `node scripts/copiar-banco-d1.mjs backup-d1.sql copia-d1.sql` prepara o SQL de um backup D1 confiável e exclui sessões e tentativas de login. Confira o modo de acesso e os links de consulta antes da importação. Evite reutilizar links privados, sessões ou credenciais de integração. Verifique o tamanho dos comandos SQL antes de importar documentos grandes.
4. Confira o UUID de destino e seu conteúdo antes de importar. Nunca sobrescreva registros divergentes. Não envie o SQL ao GitHub. Se a origem continuar recebendo lançamentos, planeje uma conferência final antes da troca.
5. Configure no painel do novo Worker os segredos de administrador, analista e consulta e as integrações realmente usadas. Valide os dados, os arquivos e o acesso antes de distribuir o novo endereço.

A publicação do Worker não copia os registros da origem. Os dois portais são independentes e não há sincronização automática.
