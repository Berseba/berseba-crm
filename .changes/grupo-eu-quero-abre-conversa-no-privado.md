---
impacto: capacidade_nova
secao: adicionado
titulo: "Eu quero" no grupo abre a conversa no privado com a resposta pronta para revisar
---

Quando alguém responde "eu quero" a uma oferta num grupo ligado em Conexões › Grupos, o CRM abre (ou reaproveita) a conversa no privado com essa pessoa, no mesmo número, e deixa uma resposta sugerida que cita a oferta. Nada é enviado sozinho: a resposta aparece no painel de sugestões da conversa e só sai quando alguém da equipe aprova, e a equipe recebe um aviso no celular que abre a conversa. A regra vem desligada e é ligada por organização. Ela precisa de um agente publicado no número (é o painel de sugestões dele que mostra a resposta). Quem aparece no grupo só pelo identificador interno do WhatsApp, sem telefone na ficha, não ganha conversa.

As automações ganham o gatilho "Quando chegar mensagem num grupo ligado". A regra olha o texto da mensagem, o nome do grupo e o texto da oferta respondida, e age sobre quem escreveu no grupo (nunca sobre o grupo): adicionar ou tirar etiqueta, criar ou mover o card para uma etapa, criar tarefa, avisar a equipe, mudar o responsável e chamar webhook. Ações que escrevem para o cliente não aparecem neste gatilho e são recusadas se chegarem pela API. Quem escreveu e ainda não tem ficha ganha uma só quando a regra casa; quem aparece só pelo identificador interno do WhatsApp, sem telefone, não ganha ficha, e as ações que precisam de contato são puladas.
