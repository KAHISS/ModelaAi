# ModelaAi

Modelador de banco de dados: aplicação web e de desktop para modelar bancos de dados nos níveis **conceitual**, **lógico** e **físico**, inspirada no brModelo 3.2.0. Feita com Next.js, React e TypeScript.

## Como rodar

| Jeito | Precisa de | Comando |
| --- | --- | --- |
| [Docker](#executar-com-docker) | Docker com Compose | `docker compose up -d --build` |
| [Aplicativo de desktop](#aplicativo-de-desktop) | Nada, depois de instalado | `npm run desktop` gera os instaladores |
| [Desenvolvimento](#desenvolvimento) | Node.js 24 | `npm install` e `npm run dev` |

## Executar com Docker

Não precisa instalar o Node.js. Na pasta do projeto:

```bash
docker compose up -d --build    # monta a imagem e inicia
docker compose logs -f          # acompanha os registros
docker compose down             # para e remove o contêiner
```

Abra <http://localhost:3000>. O contêiner volta sozinho quando o Docker reinicia.

- **Outra porta:** `PORT=8080 docker compose up -d`.
- **Chaves de API (opcional):** crie um arquivo `.env` na pasta do projeto, como em [Chaves](#chaves), e rode `docker compose up -d` de novo.
- **Ollama nesta máquina:** use `COMPATIBLE_BASE_URL=http://host.docker.internal:11434/v1` no `.env`. No Linux, o Ollama também precisa aceitar conexões de fora do `localhost` (`OLLAMA_HOST=0.0.0.0`).
- **Atualizar:** depois de baixar uma versão nova do código, repita `docker compose up -d --build`.
- **Seus modelos:** ficam no navegador, não no contêiner. Remover o contêiner não os apaga.

## Aplicativo de desktop

Versão para Windows e Linux (64 bits), feita com Electron. Traz tudo dentro: não precisa de Node.js nem de Docker.

| Sistema | Arquivo em `desktop/dist/` | Como instalar |
| --- | --- | --- |
| Windows 10 ou mais novo | `modelaai-1.1.1-instalador.exe` | Execute o arquivo |
| Fedora e outros com `dnf` | `modelaai-1.1.1-x86_64.rpm` | `sudo dnf install ./modelaai-1.1.1-x86_64.rpm` |
| Debian e Ubuntu | `modelaai-1.1.1-amd64.deb` | `sudo apt install ./modelaai-1.1.1-amd64.deb` |

Os instaladores não têm assinatura digital. Por isso o Windows mostra o aviso do SmartScreen (**Mais informações > Executar assim mesmo**) e `rpm -i` recusa o pacote; use `dnf`.

- **Arquivos:** os projetos são salvos como `.mdai`. Arquivos `.mdai` e `.brM3` abrem com dois cliques.
- **Quem usava o Modelador, nome antigo do aplicativo:** o ModelaAi o substitui e, na primeira abertura, traz o projeto em andamento e as chaves.
- **Modelos do navegador:** o aplicativo guarda os próprios dados. Para levar um modelo, use **Arquivo > Salvar projeto** no navegador e abra o arquivo no aplicativo.
- **MCP:** com o aplicativo aberto, o endereço é `http://127.0.0.1:23710/api/mcp`, acessível só no próprio computador. O modelo criado aparece direto na janela.
- **Provedor compatível (Ollama, OpenRouter…):** informe o endereço em **Configurar**. Ele é gravado como `COMPATIBLE_BASE_URL` no `modelaai.env` e vale na hora.
- **Chaves:** informe na tela ou crie o arquivo `modelaai.env` em `~/.config/ModelaAi/` (Linux) ou `%APPDATA%\ModelaAi\` (Windows), com as mesmas variáveis do `.env`.

Para gerar os instaladores de novo:

```bash
npm run desktop                       # .deb, .rpm e .exe
node desktop/build.mjs --linux rpm    # só um deles
```

No Linux, os três saem do mesmo computador. No Fedora, instale antes `libxcrypt-compat` (`sudo dnf install libxcrypt-compat`), usado para montar o `.deb` e o `.rpm`. A versão fica em `desktop/package.json`.

## Desenvolvimento

```bash
npm install
npm run dev        # http://localhost:3000
npm test           # testes unitários
npm run typecheck
```

## Recursos

- **Conceitual:** entidade, relacionamento, autorrelacionamento, entidade associativa e fraca, especialização, união e atributos identificadores, opcionais, compostos e multivalorados.
- **Regras de negócio com IA:** escreva as regras uma a uma e gere o modelo conceitual ou lógico com Claude, OpenAI, Gemini ou um provedor compatível.
- **Conversão para lógico:** assistente com as decisões de projeto (fusão, chave estrangeira ou tabela própria; estratégias de especialização; destino de atributos compostos e multivalorados), cada uma com a opção recomendada.
- **Organização automática do conceitual:** **Diagrama > Organizar diagrama** reposiciona tudo para as ligações ficarem curtas e com poucos cruzamentos.
- **Lógico:** tabelas, tipos, chaves primárias, estrangeiras e únicas, ações `ON DELETE`/`ON UPDATE` e organização automática.
- **Físico:** SQL para PostgreSQL, MySQL/MariaDB, SQL Server, Oracle, SQLite e ANSI.
- **Arquivos:** abre `.brM3` do brModelo 3.x (conceitual e lógico), salva em JSON e exporta `.brM3`, PNG, SVG e SQL.

## Stack

| Parte | Tecnologias |
| --- | --- |
| Interface | React 19, TypeScript 7, CSS puro e diagramas em SVG |
| Servidor | Next.js 16 (App Router) sobre Node.js 24 |
| Estado | Zustand 5, com salvamento no `localStorage` |
| IA | SDKs oficiais da Anthropic, da OpenAI e do Google Gemini; Model Context Protocol (MCP) |
| Validação de dados | Zod 4 |
| Desktop | Electron 45 e electron-builder |
| Testes | Vitest 5 |
| Contêiner | Docker e Docker Compose, com imagem Node.js Alpine |

O projeto não usa banco de dados próprio: ele gera o SQL para você executar no seu.

## Gerar o modelo a partir de regras

1. No painel lateral, abra **Regras** e adicione as regras de negócio (uma por vez, colando uma lista ou um texto corrido de até 30.000 caracteres).
2. Em **Configurar**, escolha o provedor e informe a chave de API.
3. Escolha **conceitual** ou **lógico** e clique em **Gerar modelo**.

O ModelaAi tem um servidor MCP com as ferramentas `criar_modelo_conceitual` e `criar_modelo_logico`. O botão conecta o provedor a ele: a IA chama a ferramenta, que confere o modelo e devolve os erros para correção antes de desenhar.

### Chaves

| Onde | Como |
| --- | --- |
| Na tela | Fica só no navegador e vai ao servidor do ModelaAi a cada geração. Nunca entra no arquivo do projeto. |
| No servidor | Crie um arquivo `.env` com `ANTHROPIC_API_KEY`, `OPENAI_API_KEY`, `GEMINI_API_KEY` ou, para um provedor compatível, `COMPATIBLE_API_KEY` e `COMPATIBLE_BASE_URL`. Quem acessar a página usa essa chave, então não exponha a porta fora da sua rede. |

Em desenvolvimento, o Claude também funciona sem chave: `ant auth login   # or set ANTHROPIC_API_KEY, ant CLI: https://platform.claude.com/docs/en/cli-sdks-libraries/cli/quickstart`

### Sem chave, por um cliente MCP

```bash
claude mcp add --transport http modelaai http://localhost:3000/api/mcp
```

Peça ao cliente para criar o modelo a partir das suas regras. Ele devolve um link, válido por uma hora, que abre o diagrama no ModelaAi. Clientes hospedados na nuvem, como o ChatGPT, precisam de um endereço público com HTTPS e autenticação, que o ModelaAi não oferece.

### Rotas

| Rota | Entrada | Saída |
| --- | --- | --- |
| `POST /api/generate` | `{ provider, model, apiKey?, target, rules[] }` | `{ kind, model, assumptions[] }` |
| `POST /api/models` | `{ provider, apiKey? }` | `{ models[] }` |
| `GET /api/models` | | `{ configured }`: provedores já configurados no servidor |
| `GET /api/drafts/:id` | | Modelo criado por um cliente MCP |
| `/api/mcp` | MCP por HTTP (Streamable HTTP) | |

Falhas voltam como `{ error: { code, message } }`, com o status HTTP correspondente. A geração tem limite total de 4 minutos.

## Onde ficam os dados

Não há servidor de dados: o projeto aberto é gravado no `localStorage` do navegador ou do aplicativo de desktop. Use **Arquivo > Salvar projeto** para guardar ou compartilhar.

## Estrutura

| Caminho | Conteúdo |
| --- | --- |
| `src/lib/conceptual.ts`, `logical.ts` | Operações puras sobre os modelos |
| `src/lib/convert.ts` | Conversão conceitual para lógico |
| `src/lib/ddl.ts` | Geração do SQL por banco |
| `src/lib/validate.ts` | Verificações dos modelos |
| `src/lib/brm3/` | Leitura e escrita do formato `.brM3` |
| `src/lib/ai/` | Servidor MCP, provedores de IA e montagem do modelo |
| `src/lib/layout.ts` | Disposição automática do diagrama conceitual |
| `src/app/api/` | Rotas HTTP |
| `src/lib/store.ts` | Estado, histórico e salvamento automático |
| `src/components/` | Interface |
| `desktop/` | Aplicativo Electron e geração dos instaladores |
