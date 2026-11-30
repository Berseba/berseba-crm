---
impacto: capacidade_nova
secao: adicionado
titulo: Token de integração que só envia WhatsApp, por um número
---

Em **Configurações › API Tokens**, o escopo novo **Enviar WhatsApp por integração (só envio)** pede o número de WhatsApp que vai enviar e não se combina com nenhum outro escopo (a tela trava os outros e a API recusa a mistura). A lista mostra só números que discam telefone, e o token aparece na lista com o nome e o telefone do número. O token criado assim só consegue enviar texto por telefone (`POST /api/v1/messages`) e só por aquele número: outro número da organização, conversa, mídia, template, envio em nome de alguém ou qualquer outra rota do CRM são recusados. Serve para o sistema de um parceiro mandar lembretes pelo número do cliente sem acesso a mais nada. Revogar o token na mesma tela corta o envio na hora. Os tokens que já existem não mudam.
