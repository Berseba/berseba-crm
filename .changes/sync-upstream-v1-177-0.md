---
impacto: exige_acao
secao: alterado
titulo: Sincronização com o DeskcommCRM v1.177.0 (vinha da v1.163.1)
---

O produto passa a incluir tudo o que o fornecedor lançou entre a v1.163.1 e a v1.177.0. As notas de cada versão estão nas releases dele:

- [v1.177.0](https://github.com/melgarafael/DeskcommCRM/releases/tag/v1.177.0)
- [v1.176.0](https://github.com/melgarafael/DeskcommCRM/releases/tag/v1.176.0)
- [v1.175.0](https://github.com/melgarafael/DeskcommCRM/releases/tag/v1.175.0)
- [v1.174.1](https://github.com/melgarafael/DeskcommCRM/releases/tag/v1.174.1)
- [v1.174.0](https://github.com/melgarafael/DeskcommCRM/releases/tag/v1.174.0)
- [v1.173.0](https://github.com/melgarafael/DeskcommCRM/releases/tag/v1.173.0)
- [v1.172.0](https://github.com/melgarafael/DeskcommCRM/releases/tag/v1.172.0)
- [v1.171.0](https://github.com/melgarafael/DeskcommCRM/releases/tag/v1.171.0)
- [v1.170.0](https://github.com/melgarafael/DeskcommCRM/releases/tag/v1.170.0)
- [v1.169.0](https://github.com/melgarafael/DeskcommCRM/releases/tag/v1.169.0)
- [v1.168.2](https://github.com/melgarafael/DeskcommCRM/releases/tag/v1.168.2)
- [v1.168.1](https://github.com/melgarafael/DeskcommCRM/releases/tag/v1.168.1)
- [v1.168.0](https://github.com/melgarafael/DeskcommCRM/releases/tag/v1.168.0)
- [v1.167.0](https://github.com/melgarafael/DeskcommCRM/releases/tag/v1.167.0)
- [v1.166.1](https://github.com/melgarafael/DeskcommCRM/releases/tag/v1.166.1)
- [v1.166.0](https://github.com/melgarafael/DeskcommCRM/releases/tag/v1.166.0)
- [v1.165.1](https://github.com/melgarafael/DeskcommCRM/releases/tag/v1.165.1)
- [v1.165.0](https://github.com/melgarafael/DeskcommCRM/releases/tag/v1.165.0)
- [v1.164.0](https://github.com/melgarafael/DeskcommCRM/releases/tag/v1.164.0)

## Requer atenção

O fornecedor pediu ação do operador nestas versões — leia antes de atualizar:

**v1.177.0**

- **Configurar o assistente de IA com token pede a permissão de configuração, pelo MCP e pela API** Um aplicativo ou uma integração com token de administrador sem as permissões
  de configuração (Claude Code, Codex, uma automação, um sistema que chama a API)
  deixa de alcançar, pelo MCP: ler as instruções e os turnos do assistente, salvar
  rascunho, testar, publicar e voltar a uma versão anterior, ler e anotar os
  aprendizados da empresa, listar os materiais e listar as sugestões de melhoria.
  E, pela API: listar as versões, criar assistente e criar rascunho; a lista de
  assistentes segue respondendo, sem o texto das instruções. Crie um token novo
  para ele. Em Configurações, na seção Dados e acesso, abra API Tokens e clique em
  Criar token. Marque `mcp:read` e `mcp:write` (ler e agir no CRM), `role:admin`
  (tratar o token como administrador) e as duas permissões de configuração:
  `config:read` (ler a configuração do agente de IA) e `config:write` (editar,
  testar e publicar o agente de IA). Troque o token no aplicativo e, na mesma
  tela, clique em Revogar na linha do token antigo.

  Um token de gerente, um token criado sem papel e a chave que a instalação
  entrega a um sistema parceiro ao criar uma organização deixam, pelo MCP, de ler os
  aprendizados da empresa e de listar os materiais e as sugestões de melhoria; o
  token de gerente deixa também de anotar aprendizados. Pela API, o token de
  gerente deixa de listar as versões de um assistente, e a lista de assistentes
  passa a vir para ele sem o texto das instruções. O caminho é um token de
  administrador com as permissões de configuração, criado como acima.

  Enquanto o aplicativo usar o token antigo, essas chamadas respondem "Token
  missing required scope", com o nome da permissão que falta. O token de gerente
  ou sem papel que já tinha `config:read` ou `config:write` recebe "Role 'manager'
  insufficient (required: 'admin').", com `agent` no lugar de `manager` no token
  sem papel. O token antigo
  segue valendo para todo o resto.

  Um módulo conectado com a área de agentes de IA deixa de listar as versões de
  um assistente pela API, e a lista de assistentes passa a vir para ele sem o
  texto das instruções: o token de módulo não leva permissão de configuração nem
  papel de administrador.

  O ChatGPT ou o Claude conectado pelo botão de autorização continua lendo e
  operando o CRM por ali, e ninguém precisa reconectar. Conectado por um
  administrador, ele lê as instruções e os turnos do assistente, os aprendizados,
  os materiais e as sugestões de melhoria e, com "Ler e alterar", salva rascunho
  e testa. Publicar e voltar a uma versão anterior são feitos na tela Agentes
  (menu Agente de IA), e anotar aprendizado, na tela Memória (Agente de IA › Ver
  tudo em IA); ou por um aplicativo que se conecta com token de administrador e
  as permissões de configuração, como o Claude Code, o Codex ou o Gemini CLI.

  Quem usa o CRM só pela tela não precisa fazer nada.

**v1.175.0**

- **O token de API acompanha o acesso de quem o criou** Se uma integração sua responder 401 depois da atualização, o token dela foi
  criado por alguém que não faz mais parte da empresa. Em Configurações, Tokens de
  API, gere um token novo com uma pessoa ativa e troque-o na integração.

  Se responder 403, o papel de quem criou o token não alcança a operação: gere
  outro com uma pessoa que tenha esse papel. Integração que segue respondendo não
  precisa de nada.

**v1.171.0**

- **Pedido de uma IA de fora com argumento que a ferramenta não tem agora é recusado** Só precisa agir quem tem uma integração ligada ao CRM pelo MCP que manda, em alguma chamada, um argumento que a ferramenta não tem. Essa chamada funcionava, porque o argumento era ignorado, e passa a voltar com erro, sem executar. Quem usa o CRM só pelas telas, só o assistente de atendimento do próprio CRM, ou o n8n sem argumento inventado por conta própria, não precisa fazer nada.

  Se uma integração parar depois de atualizar:

  1. Leia a mensagem de erro que ela recebeu. Ela traz o nome do argumento que sobrou (`unknown argument(s): ...`) e a lista dos que a ferramenta aceita.
  2. Se dá para corrigir a integração, tire esse argumento da chamada.
  3. Se não dá, porque é o programa usado na integração que acrescenta o argumento sozinho, abra o arquivo `.env` da instalação, acrescente a linha `MCP_UNKNOWN_ARGUMENTS=ignore` e recrie o app (o comando está em `docs/runbooks/deploy.md`). O CRM volta a ignorar argumento a mais, como fazia antes. Valor inválido continua recusado.
  4. Abra uma issue no repositório do DeskComm com o nome do argumento e o programa que o manda. Ele entra na lista do que o CRM ignora sozinho, e a linha do `.env` deixa de ser necessária.

**v1.169.0**

- **Parte das recusas do CRM a pedidos de uma IA de fora agora vem marcada como erro** Só precisa agir quem tem uma integração própria ligada ao CRM pelo MCP, e só se ela trata resposta com erro de um jeito diferente de resposta com sucesso (por exemplo, para o fluxo ou tenta de novo). Nessa integração, as recusas que passam a levar a marca caem agora no caminho de erro; antes caíam no de sucesso. O motivo da recusa continua no mesmo lugar. Antes de atualizar, confira com quem construiu a integração se ela segue lendo esse motivo.

  Quem usa o CRM só pelas telas, ou só o assistente de atendimento do próprio CRM, não precisa fazer nada.
