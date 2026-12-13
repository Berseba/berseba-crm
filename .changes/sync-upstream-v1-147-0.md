---
impacto: exige_acao
secao: alterado
titulo: Sincronização com o DeskcommCRM v1.147.0 (vinha da v1.129.0)
---

O produto passa a incluir tudo o que o fornecedor lançou entre a v1.129.0 e a v1.147.0. As notas de cada versão estão nas releases dele:

- [v1.147.0](https://github.com/melgarafael/DeskcommCRM/releases/tag/v1.147.0)
- [v1.146.0](https://github.com/melgarafael/DeskcommCRM/releases/tag/v1.146.0)
- [v1.145.0](https://github.com/melgarafael/DeskcommCRM/releases/tag/v1.145.0)
- [v1.144.0](https://github.com/melgarafael/DeskcommCRM/releases/tag/v1.144.0)
- [v1.143.0](https://github.com/melgarafael/DeskcommCRM/releases/tag/v1.143.0)
- [v1.142.0](https://github.com/melgarafael/DeskcommCRM/releases/tag/v1.142.0)
- [v1.141.0](https://github.com/melgarafael/DeskcommCRM/releases/tag/v1.141.0)
- [v1.140.0](https://github.com/melgarafael/DeskcommCRM/releases/tag/v1.140.0)
- [v1.139.0](https://github.com/melgarafael/DeskcommCRM/releases/tag/v1.139.0)
- [v1.138.0](https://github.com/melgarafael/DeskcommCRM/releases/tag/v1.138.0)
- [v1.137.0](https://github.com/melgarafael/DeskcommCRM/releases/tag/v1.137.0)
- [v1.136.0](https://github.com/melgarafael/DeskcommCRM/releases/tag/v1.136.0)
- [v1.135.0](https://github.com/melgarafael/DeskcommCRM/releases/tag/v1.135.0)
- [v1.134.0](https://github.com/melgarafael/DeskcommCRM/releases/tag/v1.134.0)
- [v1.133.0](https://github.com/melgarafael/DeskcommCRM/releases/tag/v1.133.0)
- [v1.132.0](https://github.com/melgarafael/DeskcommCRM/releases/tag/v1.132.0)
- [v1.131.0](https://github.com/melgarafael/DeskcommCRM/releases/tag/v1.131.0)
- [v1.130.0](https://github.com/melgarafael/DeskcommCRM/releases/tag/v1.130.0)

## Requer atenção

O fornecedor pediu ação do operador nestas versões — leia antes de atualizar:

**v1.136.0**

- **Provedor personalizado ganha "Este modelo enxerga imagens" por modelo** Se você gravou à mão, no banco, uma linha em `ai_models` com `provider = custom`
  e `supports_vision = true` para o provedor personalizado ler fotos (o contorno
  descrito na #5523), essa linha deixa de valer nesta versão: a marca agora é da
  organização. Depois de atualizar, abra **Agente de IA → Provedores** e ligue
  **"Este modelo enxerga imagens"** no modelo. Até lá, as fotos não são lidas e a
  Central avisa.
