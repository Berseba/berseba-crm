---
impacto: nada_mudou
secao: corrigido
titulo: O WAHA deixa de imprimir senhas no log
---

A cada partida o WAHA gerava usuário e senha do painel e da documentação da API e os escrevia em texto claro no log do contêiner, mesmo com os dois painéis fechados. Agora a documentação fica desligada e as senhas vêm de um segredo que a instalação já tem, então o log não carrega mais nenhuma. Na atualização o WAHA é recriado uma vez: as sessões pareadas voltam sozinhas, sem novo QR, e o WhatsApp do CRM fica alguns segundos sem responder. Nada a fazer.
