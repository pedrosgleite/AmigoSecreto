# AmigoSecreto

Sistema de amigo oculto desenvolvido por fases conforme o plano em
`plano_de_implementacao_amigo_oculto_sdd.md`.

## Fase 1 concluida

A estrutura inicial usa TypeScript em modo estrito, Vitest e Zod. Os contratos
de dominio ficam em `src/domain/types.ts`, e os validadores em
`src/domain/validators.ts`.

## Comandos

```powershell
npm install
npm run build
npm test
```

## Fase 2 concluida

O motor puro de sorteio fica em `src/domain/draw.ts`. Ele valida limites,
nomes, restrições e resolve pares com backtracking, MRV e forward checking.

## Fase 3 concluida

A camada de persistencia usa PostgreSQL no Neon via `pg`. A migration inicial
fica em `migrations/001_initial.sql`, e os repositorios ficam em
`src/persistence/repositories.ts`.

O comando de migration carrega `DATABASE_URL` automaticamente de `.env.local`
ou `.env`. Se preferir, configure a variavel manualmente:

```powershell
$env:DATABASE_URL = "postgresql://..."
npm run db:migrate
```

Mantenha a connection string em segredo e nao a coloque no codigo nem no Git.

### Fotos dos participantes

As imagens sao armazenadas em um bucket privado do Neon Object Storage. Ao
adicionar participante, a interface aceita JPEG, PNG e WebP de ate 5 MB; a foto
e exibida em tamanho grande no e-mail de quem tirar essa pessoa, logo abaixo do
nome e antes da data e do valor sugerido. O app persiste somente a chave do
objeto no Postgres.

Depois de autenticar o CLI Neon, execute `neon deploy` e `neon env pull` para
provisionar a configuracao de `neon.ts` e obter as variaveis `AWS_*` no `.env.local`
(ignorado pelo Git). A migration `002_wishlist_image_key.sql` adiciona a chave
da imagem ao participante.

O fluxo de upload esta em `src/storage/wishlist-images.ts`. O backend le o objeto
privado e o inclui como imagem em linha no HTML do e-mail. A rota de upload e
`PUT /events/:id/participants/:participantId/wishlist-image`.

## Fase 4 — Notificacoes

O dispatcher em `src/services/notifications/dispatcher.ts` envia em lotes de
cinco, atualiza cada assignment individualmente e considera apenas estados
`pending`/`failed` para novas tentativas. O evento passa a `notified` somente
quando todos os assignments foram enviados.

O canal de e-mail usa SMTP. Configure `SMTP_HOST`, `SMTP_PORT`, `SMTP_SECURE`,
`SMTP_USER`, `SMTP_PASS`, `SMTP_FROM` e `SMTP_FROM_NAME` no `.env.local` (veja
`.env.example`). `SMTP_FROM_NAME` define o nome exibido como remetente.
O canal WhatsApp esta em dry-run: simula sem enviar nem registrar dados do
participante nos logs. Dry-runs nao alteram o status de entrega.

## Fase 5 — API local

Inicie a API com `npm run start:api`. Ela usa `DATABASE_URL` de `.env.local` ou
`.env` e escuta exclusivamente em `127.0.0.1:3000` (ou na porta definida por
`PORT`). O endpoint `GET /health` confirma que o processo esta ativo.

Rotas implementadas: `POST /events`, `GET /events/:id`, operacoes de adicionar
e remover participantes/regras, `PATCH /events/:id/participants/:participantId/contact`,
`POST /events/:id/draw`, `POST /events/:id/notify` e reenvio individual em
`POST /events/:id/assignments/:assignmentId/resend`. Os detalhes do evento
omitem o destinatario de cada sorteio (`receiverId`).

A API ainda nao tem autenticacao e deve permanecer local. **Nao a exponha na
rede nem faca deploy publico** ate implementar autenticacao e autorizacao. As
credenciais SMTP sao carregadas sob demanda; sem configuracao, tentativas por
e-mail ficam registradas como falhas e as demais rotas continuam disponiveis.

## Fase 6 — Interface do organizador

Com a API em execucao, abra `http://127.0.0.1:3000` no navegador. A interface
guiada e servida pelo proprio servidor local e cobre evento, participantes,
edicao e remocao de participantes enquanto o evento esta em rascunho, regras,
sorteio, acompanhamento de envios e reenvio apos corrigir um contato.
O identificador do evento ativo fica salvo no navegador para retomar a sessao.

O painel nao revela os pares. Refazer o sorteio exige confirmacao e e recusado
se algum resultado ja foi enviado. O WhatsApp permanece em modo de simulacao.
Como a API ainda nao tem autenticacao, mantenha o servidor restrito ao proprio
computador.