# Plano de Implementação — Sistema de Amigo Oculto (Spec-Driven Development)

Este documento define a ordem exata de desenvolvimento para construir o sistema de amigo oculto respeitando a especificação:
- **Capacidade:** 3 a 50 participantes por evento.
- **Regras:** Suporte a bloqueios (`cannot_draw`) e pares escolhidos pelo organizador (`must_draw`).
- **Entrega:** Envio individualizado por **WhatsApp** ou **E-mail**.

---

## Visão Geral da Ordem de Execução

1. **Fase 1:** Estrutura do Projeto e Contratos de Dados (Tipos + Schemas)
2. **Fase 2:** Motor de Sorteio e Suíte de Testes (Core puro)
3. **Fase 3:** Camada de Persistência (Banco de Dados)
4. **Fase 4:** Serviços de Notificação (WhatsApp e E-mail com idempotência)
5. **Fase 5:** API / Backend (Endpoints e Orquestração)
6. **Fase 6:** Interface do Organizador (Frontend)
7. **Fase 7:** Testes End-to-End (E2E) e Deploy

---

## Fase 1 — Estrutura do Projeto e Contratos de Dados

**Objetivo:** Criar a base do repositório e centralizar os tipos e validações antes de qualquer regra de negócio ou tela.

### Passo 1.1 — Inicializar o projeto
- [x] Criar repositório com TypeScript habilitado (`strict: true`).
- [x] Configurar executor de testes unitários (**Vitest** ou **Jest**).
- [x] Configurar biblioteca de validação de schemas (**Zod**) para validar entradas de e-mail e telefone.

### Passo 1.2 — Criar tipos e constantes globais (`src/domain/types.ts`)
- [x] Definir constantes `MIN_PARTICIPANTS = 3` e `MAX_PARTICIPANTS = 50`.
- [x] Criar interfaces/tipos:
  - `Event` (`id`, `title`, `organizerName`, `organizerContact`, `budgetInfo`, `eventDate`, `status`)
  - `Participant` (`id`, `eventId`, `name`, `deliveryChannel: 'whatsapp' | 'email'`, `contactValue`, `wishlist`)
  - `Constraint` (`id`, `eventId`, `giverId`, `targetId`, `type: 'cannot_draw' | 'must_draw'`)
  - `Assignment` (`id`, `eventId`, `giverId`, `receiverId`, `deliveryStatus`, `deliveryError`, `sentAt`)
- [x] Criar enum/union de códigos de erro de domínio (`SecretSantaDrawError`).

### Passo 1.3 — Criar validadores de entrada (`src/domain/validators.ts`)
- [x] Validar formato de e-mail quando `deliveryChannel === 'email'`.
- [x] Validar formato de telefone internacional E.164 (ex.: `+5524999999999`) quando `deliveryChannel === 'whatsapp'`.
- [x] Validar tamanho da lista de participantes (`3 <= N <= 50`) e unicidade de nomes no evento.

**Critério de pronto da Fase 1:** Tipos compilando sem erros e testes simples de validação de contato passando.

---

## Fase 2 — Motor de Sorteio e Testes Unitários (Core Puro)

**Objetivo:** Implementar o algoritmo de sorteio isolado de banco de dados e APIs externas, guiado pelos testes da especificação.

### Passo 2.1 — Escrever os testes unitários primeiro (`src/domain/draw.test.ts`)
- [x] Teste de limite inferior (`N = 2` deve falhar com `INSUFFICIENT_PARTICIPANTS`).
- [x] Teste de limite superior (`N = 51` deve falhar com `MAX_PARTICIPANTS_EXCEEDED`).
- [x] Teste de nomes duplicados no mesmo evento.
- [x] Teste de conflitos em `Constraint`:
  - `giverId === targetId` (auto-regra)
  - Mesmo participante com dois `must_draw`
  - Mesmo alvo recebendo dois `must_draw`
  - `must_draw` e `cannot_draw` simultâneos para o mesmo par
- [x] Teste de sorteio válido respeitando `must_draw` e `cannot_draw` (rodar múltiplas vezes para garantir aleatoriedade).
- [x] Teste de grafo impossível (direto e por efeito cascata).
- [x] Teste de carga e tempo de resposta com `N = 50` participantes e regras densas (`< 50ms`).

### Passo 2.2 — Implementar o validador e o algoritmo (`src/domain/draw.ts`)
- [x] Implementar `validateConstraints(participants, constraints)`.
- [x] Implementar `drawSecretSanta(participants, constraints, rng)` usando **Backtracking + MRV (Minimum Remaining Values) + Forward Checking**.
- [x] Garantir que a função seja pura e atômica (retorna todos os `N` pares ou lança `SecretSantaDrawError`).

**Critério de pronto da Fase 2:** 100% dos testes unitários do motor de sorteio passando.

---

## Fase 3 — Camada de Persistência (Banco de Dados)

**Objetivo:** Persistir eventos, participantes, restrições, resultados e status de envio com integridade referencial.

### Passo 3.1 — Modelar tabelas (`schema.prisma` ou migrations SQL)
- [x] Tabela `events`: status (`draft`, `drawn`, `notified`), metadados e data de criação.
- [x] Tabela `participants`: chave estrangeira para `events` com `ON DELETE CASCADE`; índice único `(event_id, name)`.
- [x] Tabela `constraints`: chave estrangeira para `events`, `giver_id` e `target_id`.
- [x] Tabela `assignments`: chave estrangeira para `events`, `giver_id` (único por evento), `receiver_id` (único por evento), `delivery_status` (`pending`, `sent`, `failed`), `delivery_error`, `sent_at`.

### Passo 3.2 — Implementar repositórios / queries transacionais
- [x] Criar operação transacional para salvar o resultado do sorteio:
  - [x] Apagar `assignments` anteriores do evento (caso seja um re-sorteio).
  - [x] Inserir os novos `N` registros com `delivery_status = 'pending'`.
  - [x] Atualizar `events.status = 'drawn'`.

**Critério de pronto da Fase 3:** Migrations aplicadas e testes de integração salvando e lendo um evento completo.

---

## Fase 4 — Serviços de Notificação (WhatsApp e E-mail)

**Objetivo:** Desacoplar o envio de mensagens por meio de uma interface única com suporte a simulação (`dry-run`) e reenvio idempotente.

### Passo 4.1 — Definir interface de envio (`src/services/notifications/types.ts`)
- [x] Criar contrato `NotificationPayload`:
  - `eventName`, `eventDate`, `budgetInfo`
  - `giverName`, `giverContact`, `deliveryChannel`
  - `receiverName`, `receiverWishlist`
- [x] Criar interface `NotificationProvider` com método `send(payload): Promise<{ success: boolean; error?: string }>`.

### Passo 4.2 — Implementar provedores
- [x] **Template de mensagem:** criar formatador padrão claro e amigável (ex.: *"Olá {giverName}! No amigo oculto {eventName}, você tirou: {receiverName}..."*).
- [x] **Mock / Dry-Run Provider:** loga no console sem disparar mensagens reais (essencial para desenvolvimento).
- [x] **Email Provider:** integrar com provedor escolhido (SMTP via Nodemailer).
- [x] **WhatsApp Provider:** configurado em dry-run conforme escolha; integração real com API/gateway fica para quando um provedor for selecionado.

### Passo 4.3 — Implementar orquestrador de disparo idempotente (`src/services/notifications/dispatcher.ts`)
- [x] Buscar apenas `assignments` do evento onde `delivery_status !== 'sent'`.
- [x] Disparar mensagens com controle de concorrência/rate-limit (ex.: lotes de 5 em 5 para evitar bloqueio da API de WhatsApp).
- [x] Atualizar cada `assignment` individualmente no banco (`sent` + `sent_at`, ou `failed` + `delivery_error`).
- [x] Atualizar `events.status = 'notified'` quando todos estiverem com status `sent`.

**Critério de pronto da Fase 4:** Teste de falha parcial comprovando que o reenvio dispara **apenas** para os registros `failed`/`pending`.

---

## Fase 5 — API / Backend

**Objetivo:** Expor os endpoints necessários para gerenciar o ciclo de vida do sorteio.

### Passo 5.1 — Endpoints de Evento e Participantes
- [x] `POST /events` — Criar novo evento em status `draft`.
- [x] `GET /events/:id` — Buscar detalhes do evento, participantes, regras e status de entrega (ocultando `receiver_id` por padrão para manter sigilo).
- [x] `POST /events/:id/participants` — Adicionar participante (bloqueando se já houver 50 ou se o evento já estiver sorteado sem reset).
- [x] `DELETE /events/:id/participants/:participantId` — Remover participante e suas regras associadas.

### Passo 5.2 — Endpoints de Regras (`Constraints`)
- [x] `POST /events/:id/constraints` — Criar regra `must_draw` ou `cannot_draw` rodando `validateConstraints` antes de salvar.
- [x] `DELETE /events/:id/constraints/:constraintId` — Remover regra.

### Passo 5.3 — Endpoints de Sorteio e Envio
- [x] `POST /events/:id/draw` — Executar `drawSecretSanta`, salvar `assignments` em transação e retornar sucesso (ou erro HTTP 422 com o código da falha).
- [x] `POST /events/:id/notify` — Disparar notificações para todos os `pending`/`failed`.
- [x] `POST /events/:id/assignments/:assignmentId/resend` — Reenviar para um único participante após correção de contato.
- [x] `PATCH /events/:id/participants/:participantId/contact` — Corrigir o canal/contato antes de reenviar uma notificacao.

**Nota:** A API esta restrita a `127.0.0.1`; autenticacao e deploy publico foram adiados. Nao exponha a API ate implementar autenticacao e autorizacao.

**Critério de pronto da Fase 5:** Fluxo HTTP coberto por testes de integração locais.

---

## Fase 6 — Interface do Organizador (Frontend)

**Objetivo:** Construir uma interface simples e guiada em etapas, evitando que o organizador configure regras inválidas.

### Passo 6.1 — Etapa 1: Dados do Evento
- [x] Formulário com nome do evento, dados do organizador, data e valor sugerido.

### Passo 6.2 — Etapa 2: Cadastro de Participantes (Contador `X / 50`)
- [x] Lista dinâmica para adicionar nome, canal (`WhatsApp` ou `E-mail`), contato e sugestão de presente opcional.
- [x] Exibir contador visual `Participantes: X / 50` e desabilitar inclusão ao atingir 50.
- [ ] Importação rápida opcional (colar lista de nomes/contatos).

### Passo 6.3 — Etapa 3: Configuração de Regras (Opcional)
- [x] **Seção "Quem tira quem" (`must_draw`):**
  - Seletores `Participante A` -> `Participante B`.
  - Desabilitar automaticamente na UI quem já foi escolhido como `giver` ou `target` em outro `must_draw`.
- [x] **Seção "Restrições" (`cannot_draw`):**
  - Permitir marcar pares que não podem se tirar (com opção rápida de "bloquear nos dois sentidos" para casais).

### Passo 6.4 — Etapa 4: Sorteio e Painel de Envios
- [x] Botão **"Realizar Sorteio"** com exibição clara de mensagens caso alguma regra torne o sorteio impossível.
- [x] Botão **"Enviar Resultados"** e tabela de acompanhamento por participante (`Pendente`, `Enviado`, `Falhou`).
- [x] Ação inline para **editar contato e reenviar** caso algum WhatsApp/E-mail falhe.
- [x] Modal de confirmação explícito para **refazer o sorteio**. A API recusa o pedido após qualquer envio confirmado e nunca revela pares.

**Nota:** A interface e a API compartilham a origem local `127.0.0.1`; mantenha a aplicação fora da rede até implementar autenticação.

**Critério de pronto da Fase 6:** Organizador consegue criar um evento, configurar regras, sortear e disparar mensagens sem precisar inspecionar banco ou logs.

---

## Fase 7 — Checklist Final de Qualidade e Deploy

- [ ] **Segurança de logs:** Garantir que `console.log` ou ferramentas de monitoramento em produção nunca imprimam o par `giver -> receiver`.
- [ ] **Proteção de acesso ao evento:** Gerar um `admin_token` secreto na URL de gestão do organizador (`/evento/:id?token=...`) para que ninguém adivinhe o ID do evento e altere o sorteio.
- [ ] **Teste End-to-End real:** Executar um evento de ponta a ponta com 5 participantes reais (misturando WhatsApp e E-mail) antes de abrir para usuários.