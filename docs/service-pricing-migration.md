# Serviços e preços — revisão de 02/12/2026

Projeto exclusivo: `dhgyfncmvwnlehfelsth`. **Aplicada em 02/12/2026, após autorização explícita do proprietário, somente esta migration.**

SQL completo: [20261202172259_service_pricing.sql](../supabase/migrations/20261202172259_service_pricing.sql).

## Alterações propostas

- Acrescenta `services` em `public.site_settings`, com exatamente quatro configurações públicas. Todos os preços começam nulos (“Sob consulta”), sem valores definitivos inventados. Hospedagem e domínio têm valores separados; a periodicidade do domínio é anual e a hospedagem admite mês, trimestre ou ano.
- Acrescenta `service_key` e `service_details` em `public.projects`. Pedidos existentes recebem o tipo `creation`, sem modificar status, briefing, valores ou personalização. Permite `template_id` nulo exclusivamente para os três serviços sem modelo, com uma constraint que continua exigindo modelo para criação de sites.
- Novos pedidos têm snapshot do serviço/condições anunciadas, sem gerar orçamento, pagamento ou cobrança automática. Reutilizam o comando transacional de envio existente: consentimento, conta confirmada, limite diário, número NX, notificações e fluxo de análise/proposta/Pix permanecem ativos.
- Cria wrappers públicos `configure_services(payload)` e `request_service(payload)`, `SECURITY INVOKER`. Implementações privilegiadas ficam em `private`, com `search_path` vazio. Editar preços exige o administrador já autorizado, confirmado, com limite de ações e auditoria. Nenhum cliente recebe escrita direta nas tabelas.
- Um trigger impede novas criações/envios quando o serviço está desativado; pedidos já enviados continuam seu fluxo. A solicitação de serviço valida campos, identidade, titularidade e idempotência; não aceita um UUID já pertencente a outra conta ou a outro tipo de serviço.
- Mantém RLS, perfis administrativos e os 42 modelos, incluindo os três Premium. Os preços individuais do catálogo continuam separados da referência inicial de criação.

## Preservação e limites

Não há `DROP TABLE`, reset ou exclusão de registros. A aplicação não envia pedidos de teste nem promove administradores. O conteúdo público contém somente preços, descrições e condições comerciais, sem Pix privado, mensagens ou dados de clientes.

A migration é independente de `20261125133506_order_lifecycle.sql`, que continua sem aprovação. Após autorização, a aplicação será feita usando somente as cinco migrations já aplicadas e o SQL de serviços em um diretório temporário isolado, excluindo o SQL de lixeira; apenas o SQL novo estará pendente. O workflow Pages não altera o banco.

Anexos usam o fluxo protegido de Storage/finalização já existente. A nova migration não publica a Edge Function `finalize-upload`; se esse serviço ainda não estiver implantado, o pedido será recebido e a interface avisará que o anexo precisa ser reenviado pelo painel, sem criar outro pedido.

## Verificações locais

87 testes aprovados em PostgreSQL temporário e validação TypeScript: independência da migration de lixeira, preços nulos/independentes, bloqueio de clientes e anônimos, periodicidades, centavos e dados inválidos, serviços desativados, envio dos três serviços, idempotência, isolamento entre clientes, visibilidade administrativa e proposta aprovada com pagamento Pix pendente. Os valores usados em testes são fixtures locais e nunca são publicados como preços reais.

Antes da aplicação foram conferidos novamente histórico e schema. A CLI aplicou exatamente `20261202172259_service_pricing.sql` pelo diretório isolado. O histórico remoto confirmou seis migrations: as cinco originais e esta, sem a migration de lixeira. Foram preservados os dois pedidos existentes, os 42 modelos ativos e a única conta administrativa. RLS permanece ativa; clientes não têm escrita direta em pedidos/configurações e só leem seus próprios pedidos. As RPCs públicas são invoker, indisponíveis para anônimos, com autorização administrativa na implementação de preços. Os quatro preços permanecem nulos.

A homologação de envio real precisa de uma conta e solicitação controladas pelo proprietário; testes locais não são relatados como pedidos reais de produção.

Enquanto a migration não for aplicada, a página pública funciona com quatro serviços “Sob consulta”, o caminho de criação existente e formulários que informam indisponibilidade de envio. O painel mostra o motivo da configuração pendente e não chama funções inexistentes. Nenhum erro de migration é provocado durante a navegação normal.
