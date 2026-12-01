---
impacto: capacidade_nova
secao: corrigido
titulo: A versão do WhatsApp Web que o WAHA anuncia agora vem do .env e sobrevive à atualização
---

Quando o WhatsApp deixa de aceitar a versão do WhatsApp Web embutida no WAHA, todas as sessões caem em `FAILED` com `Connection Failure` logo depois de `logging in` (aconteceu em 30/11/2026). A chave `WAHA_NOWEB_WA_VERSION` no `.env` (formato `x.y.z`, por exemplo `2.3000.1056616254`) faz o WAHA anunciar uma versão atual, e agora ela chega ao contêiner e continua valendo em toda atualização e rollback; antes, só editando o compose, e o `update.sh` desfazia. Vazia ou ausente, nada muda: vale a versão da imagem. Como achar a versão atual está no README do kit e no `.env.hostgator.example`.
