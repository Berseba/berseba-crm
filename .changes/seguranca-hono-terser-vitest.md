---
impacto: nada_mudou
secao: corrigido
titulo: Bibliotecas internas do servidor e ferramentas de build e teste sobem para versões corrigidas
---

O aviso automático de segurança do repositório apontou problemas em bibliotecas que o sistema usa por dentro. A `hono` e a `@hono/node-server` (a base do servidor MCP interno) sobem para as versões que fecham esses avisos. O `terser` (que compacta o código na montagem) e o `@vitest/mocker` (usado só nos testes) também sobem.

Nenhuma tela, nenhuma configuração e nenhum comando mudam: quem opera uma VPS só precisa atualizar como de costume.
