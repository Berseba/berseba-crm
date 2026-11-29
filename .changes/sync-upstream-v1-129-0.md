---
impacto: exige_acao
secao: alterado
titulo: Sincronização com o DeskcommCRM v1.129.0 (vinha da v1.123.0)
---

O produto passa a incluir tudo o que o fornecedor lançou entre a v1.123.0 e a v1.129.0. As notas de cada versão estão nas releases dele:

- [v1.129.0](https://github.com/melgarafael/DeskcommCRM/releases/tag/v1.129.0)
- [v1.128.0](https://github.com/melgarafael/DeskcommCRM/releases/tag/v1.128.0)
- [v1.127.0](https://github.com/melgarafael/DeskcommCRM/releases/tag/v1.127.0)
- [v1.126.0](https://github.com/melgarafael/DeskcommCRM/releases/tag/v1.126.0)
- [v1.125.0](https://github.com/melgarafael/DeskcommCRM/releases/tag/v1.125.0)
- [v1.124.0](https://github.com/melgarafael/DeskcommCRM/releases/tag/v1.124.0)

## Requer atenção

O fornecedor pediu ação do operador nestas versões — leia antes de atualizar:

**v1.126.0**

- **Conversões de etapa do Google Ads usam o clique do próprio negócio** Se a sua organização envia conversões de etapa e tem **mais de uma conta do Google Ads cadastrada**, inclua `google_customer_id` no modelo de rastreamento ou no sufixo de URL de cada conta. Use os dez dígitos da conta que veicula o anúncio. Se o anúncio leva ao seu site, o botão deve repassar esse parâmetro junto com o identificador do clique ao link de rastreamento do CRM. O ajuste vale para cliques futuros. Com várias contas, negócios já abertos cujo clique não traz o ID da conta continuam sem enviar a conversão de etapa.

**v1.125.0**

- **Atualização recusa antes de encher o disco, retenção de backup obedece BACKUP_KEEP e imagens antigas são podadas sem prune -a** Quem atualiza por uma VPS apertada pode ver o update recusar com "Falta espaço em disco": é a guarda funcionando, nada foi parado nem baixado. Rode bash hostgator-setup-kit/backup.sh --podar e docker image prune -f --filter "until=168h", ou aumente o disco, e repita o update. Não use docker image prune -a nem docker system prune --volumes: o primeiro leva embora a imagem para a qual a volta automática iria, e o segundo apaga o volume com a sessão do WhatsApp e o banco. Quem quiser manter mais ou menos backups escreve BACKUP_KEEP no .env; quem não escrever nada continua com 14, como antes.
