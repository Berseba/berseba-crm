# Enviar WhatsApp por integração — token de um número só

> **Para quem é:** o sistema de outra empresa que precisa mandar mensagem de WhatsApp pelo
> número de **um** cliente do CRM (lembrete de aula, aviso de cobrança, confirmação), sem acesso a
> mais nada. **O que responde:** como o token é emitido, o pedido, as recusas, os limites e como
> testar em dois minutos. **Contrato em OpenAPI 3.0:**
> [`whatsapp-por-integracao.openapi.json`](whatsapp-por-integracao.openapi.json) (importa no
> Insomnia, no Postman ou no Hoppscotch). **Fonte da verdade no código:**
> `lib/api/token-channel-binding.ts` (as regras do token) e `app/api/v1/messages/route.ts` (a
> porta). O contrato geral da porta por telefone, que este guia estreita, está em
> [`envio-de-mensagem-por-telefone.md`](envio-de-mensagem-por-telefone.md).

---

## 1. O token — só envia, e só por um número

Quem administra o CRM do cliente emite o token em **Configurações › API Tokens › Criar token**:

1. marca **`whatsapp:send` · Enviar WhatsApp por integração (só envio)**. A tela desmarca e trava
   os outros escopos: o token de envio não leva nenhum outro, e a API de criação recusa a mistura
   (`422`);
2. escolhe o **número de WhatsApp** que vai enviar (a lista mostra só os números da organização que
   discam telefone; Telegram, chat do site, Instagram e Facebook ficam de fora, e a API também os
   recusa);
3. copia o `dsk_…` — ele aparece **uma vez só**.

O token guarda dois escopos: `whatsapp:send` e `channel:<id do número>`. O CRM confere, ao criar,
que o número é **desta organização**, não está arquivado e envia por telefone; ao enviar, confere de
novo. Na lista de tokens, o escopo `channel:<id>` aparece com o nome e o telefone do número: é ali
que se confere que o token está no número certo, e é dali que sai o id, caso o sistema parceiro
peça um "ID do canal" (o campo é opcional: sem ele, o CRM usa o número do token). Com esse token:

| Pode | Não pode |
|---|---|
| `POST /api/v1/messages` com `phone_number` e texto | ler ou alterar contato, negócio, conversa, agenda, configuração (toda outra rota pede `mcp:*`, `contacts:*`, `config:*`… e recusa) |
| enviar pelo número escolhido | enviar por qualquer outro número da organização, mesmo que ele exista e esteja conectado |
| | mídia, template, `conversation_id`, envio "em nome de", modo institucional, `metadata` |
| | usar o servidor MCP (`/api/mcp` pede `mcp:read`/`mcp:write`) |

Um token por cliente e por integração. Outro cliente da mesma empresa integradora ganha **outro**
token, emitido no CRM dele. Revogar é na mesma tela (**Revogar**), e vale na hora.

## 2. O pedido

```
POST https://<endereço do CRM>/api/v1/messages
Authorization: Bearer dsk_…
Content-Type: application/json
Idempotency-Key: <uuid>        (opcional, recomendado)
```

| Campo | Obrigatório | O que é |
|---|---|---|
| `phone_number` | sim | número do destinatário, E.164 com `+` ou só dígitos (8 a 32 caracteres) |
| `body` | sim | texto, 1 a 4096 caracteres |
| `type` | não | só `"text"` (o padrão) |
| `channel_session_id` | não | o id do número do token; se vier, tem de ser ele. Sem ele, o CRM usa o número do token |

```bash
curl -sS -X POST "https://<endereço do CRM>/api/v1/messages" \
  -H "Authorization: Bearer $TOKEN" \
  -H "Content-Type: application/json" \
  -H "Idempotency-Key: $(uuidgen | tr 'A-Z' 'a-z')" \
  -d '{"phone_number": "+5514999990000", "body": "Sua aula é amanhã às 7h."}'
```

Resposta `201`, com a mensagem em `data` (`data.id` é o id da mensagem, `data.status` começa
`queued`/`sent`). O contato e a conversa são achados ou criados pelo mesmo caminho do botão
"iniciar conversa" do CRM, **no número do token**, e a mensagem aparece no inbox do cliente.

## 3. Recusas

Toda recusa vem como `{ "error": { "code", "message", "details"? } }` e traz `X-Request-Id`.

| Status | `error.code` | Quando | O que fazer |
|---|---|---|---|
| 401 | `unauthenticated` | token ausente, inválido, revogado ou expirado | pedir outro token |
| 403 | `forbidden_role` | token sem `whatsapp:send` (nem `mcp:write`) | emitir com o escopo certo |
| 403 | `channel_binding_required` | token com `whatsapp:send` sem número escolhido | emitir de novo escolhendo o número |
| 403 | `channel_not_allowed` | `channel_session_id` que não é o do token (a resposta não diz se ele existe) | tirar o campo ou mandar o do token |
| 403 | `send_only_field_not_allowed` | campo além de `phone_number`, `body`, `type: "text"`, `channel_session_id`; `details.campos` lista quais | mandar só texto por telefone |
| 409 | `idempotency_conflict` / `idempotency_in_progress` | mesma chave com outro corpo / ainda em curso | ver §4 |
| 422 | `validation_error` | corpo inválido, telefone inválido; ou o número do token desligado/fora do ar (`details.campo: "channel_session_id"`) | corrigir o corpo; número fora do ar: avisar o cliente para reconectar |
| 422 | `numero_sem_whatsapp` | o destinatário não tem WhatsApp | não retentar |
| 429 | `rate_limited` | limite por token ou ritmo do número; `details.retry_after_seconds` e `Retry-After` | esperar e retentar com a mesma chave |

O número do token **nunca é trocado por outro**: fora do ar, o envio é recusado, não desviado.

## 4. Limites e idempotência

- **30 envios por minuto por token** (e 600 por minuto somando a organização) — `lib/mcp/rate-limit.ts`.
- **Ritmo do número:** espaçamento entre envios e teto diário do número (aquecimento e
  `daily_message_limit`), o mesmo freio anti-banimento de todo envio por token
  (`lib/messaging/ritmo-do-envio-por-token.ts`). Espera curta acontece dentro do pedido; acima de
  5 s volta `429` com `retry_after_seconds`.
- **`Idempotency-Key`** (UUID, vale 24 h): a mesma chave com o mesmo corpo devolve o mesmo `201`
  sem reenviar. Use o id do lembrete no sistema de vocês, convertido em UUID, para o reenvio
  automático nunca duplicar a mensagem.

## 5. Testar em dois minutos

Nada para instalar:

- **Terminal:** o `curl` da §2, com `TOKEN=dsk_…` exportado antes. Mande para o celular de quem
  está testando e confira a mensagem chegando pelo número do token.
- **No navegador:** [hoppscotch.io](https://hoppscotch.io) → Import → OpenAPI → cole o
  [`whatsapp-por-integracao.openapi.json`](whatsapp-por-integracao.openapi.json); preencha o
  endereço do CRM e o token em *Authorization → Bearer*.
- **Insomnia ou Postman:** importe o mesmo arquivo OpenAPI.

Prova de que o token está preso ao número: mande o mesmo pedido com `"channel_session_id"` de outro
número da organização — a resposta tem de ser `403 channel_not_allowed`, e nada sai.

## 6. O que este contrato NÃO faz

- **Não envia fora da janela de 24 h num número oficial da Meta.** Texto livre só sai pela API
  oficial dentro da janela; fora dela a porta devolve `422` pedindo template, e este token não
  envia template. Com número conectado pelo WhatsApp Web (WAHA), não há janela.
- **Não lê respostas.** Quem responde ao lembrete cai no inbox do CRM, como qualquer conversa.
- **Não decide horário.** O envio por token não espera a janela 7h–22h: quem integra decide quando
  mandar.
