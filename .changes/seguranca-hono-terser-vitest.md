---
impacto: nada_mudou
secao: corrigido
titulo: Bibliotecas internas do servidor e ferramentas de build e teste sobem para versões corrigidas
---

O aviso automático de segurança do repositório apontou problemas em bibliotecas que o sistema usa por dentro. A `hono` e a `@hono/node-server` (a base do servidor MCP interno) sobem para as versões que fecham esses avisos. O `terser` (que compacta o código na montagem), o `@vitest/mocker` (usado só nos testes) e o `cross-spawn` (usado por ferramentas de montagem) também sobem. Junto entram as atualizações menores de rotina (`@sentry/nextjs`, `vite`, `eslint`, `postcss`, `ws`).

Nenhuma tela, nenhuma configuração e nenhum comando mudam: quem opera uma VPS só precisa atualizar como de costume.
