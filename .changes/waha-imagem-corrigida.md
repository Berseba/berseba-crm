---
impacto: exige_acao
secao: alterado
titulo: WhatsApp (WAHA) passa a usar a imagem corrigida do CRM
---

O serviço de WhatsApp (WAHA) passa a rodar a **imagem corrigida do CRM** (`waha-noweb`, versão 2026.10.1 com dois ajustes na biblioteca de conexão). Ela atende o problema de sessões que ficam "Conectado" mas deixam de receber mensagens e confirmações de entrega depois de uma reconexão (issue 183). É a mesma imagem para servidores x86 e ARM64, e a atualização do CRM leva a sua instalação junto, sem você editar arquivo nenhum.

**Não deve pedir QR de novo:** o motor (NOWEB) e o volume das sessões são os mesmos. O WAHA reinicia uma vez nesta atualização, então atualize fora do horário de atendimento. A troca só vale para quem usa a imagem que o próprio instalador gravou (`latest-2026.7.2`, `latest-2026.10.1` e as versões ARM64 equivalentes); WAHA Plus, registro próprio, digest ou outra versão escolhida por você ficam exatamente como estão.

Esta imagem corrigida existe só até a WAHA oficial trazer as correções; quando isso acontecer, o padrão volta para a imagem oficial em uma próxima atualização.

## Requer atenção

- Depois de atualizar, confira em **Conexões** que os números estão **Conectado** e que mensagens entram e saem. Se algum número pedir QR, avise a equipe antes de reconectar.
- Para voltar atrás: no `.env`, troque `WAHA_IMAGE` por `devlikeapro/waha:latest-2026.10.1@sha256:2fc1787ddbd343ed2e7d59482846d1b22aa5ca134e29aa8d42d0e88c54e24779` (ARM64: `devlikeapro/waha:noweb-arm-2026.10.1@sha256:fce6ae58ba819221521b2673704ef9e6d87f98571d67daec62eb737edd77c2c9`) e rode `docker compose -f docker-compose.prod.yml up -d waha`. Use o valor com o `@sha256:`: só ele fixa a imagem oficial, porque a atualização reconhece a tag simples `latest-2026.10.1` como a que o próprio instalador gravou e a troca de novo pela corrigida. Não apague a linha: sem ela a próxima atualização leva o WAHA para a imagem corrigida.
- A imagem corrigida é baixada do registro de pacotes do GitHub (o mesmo das imagens do CRM). Se o servidor não alcançar esse registro, a atualização para antes de mexer em qualquer coisa.
