# H7 Server Link

Gerador de link de servidor de **Minecraft Bedrock** com nome curto automático.

Você coloca nome, endereço e porta, o servidor é cadastrado e ganha um nome
curto (slug) a partir do nome — ou um que você escolher. O link fica tipo
`https://h7-server-link.vercel.app/atlas`. O link com número (`/1`) continua
funcionando. Se o nome curto já existir, ganha número no fim (`atlas2`).
Quem abre vê a página do servidor e toca em **Entrar no Minecraft**:
o jogo abre com o servidor já adicionado.

## Como funciona

- `index.html` — gerador. Cadastra via `POST /api/servidor` e mostra o link com o nome curto.
- `serv.html` — página do servidor. Lê o nome curto (`/atlas`) ou o número
  (`/1` ou `?id=1`), busca os dados em `GET /api/servidor?slug=atlas` e monta o botão
  `minecraft://?addExternalServer=Nome|endereço:porta`.
  Links antigos `?s=nome/endereço/...` e `?nome=...&ip=...` continuam funcionando.
- `api/servidor.js` — backend na Vercel com **SQLite de verdade** (`node:sqlite`).
  Tabela `servidores`: `id` inteiro autoincremento (número do link), `slug`
  único (nome curto do link, minúsculo, letras/números/hífen, palavras
  reservadas bloqueadas), nome, endereço, porta, versão, descrição,
  `link_publico` e `criado_em`.
  O arquivo `.sqlite` fica guardado num Vercel Blob privado, porque função
  serverless não guarda arquivo entre execuções. Cada gravação usa `ifMatch`
  (etag) pra duas pessoas cadastrando ao mesmo tempo não se atropelarem.
- `api/pagina.js` — as rotas `/atlas` e `/1` passam por aqui: lê o servidor no SQLite e
  devolve a página já com as meta tags de prévia (Open Graph) com o nome,
  a descrição, o endereço e a versão daquele servidor, mais a imagem
  `og.png` (preto fosco/vermelho, 1200×630; gerador em `tools/gerar-og.py`).
  É isso que o WhatsApp e o Discord mostram quando o link é colado,
  porque eles não rodam JavaScript.
- Anti-spam básico: validação dos campos, servidor repetido devolve o número
  que já existe e limite de 10 cadastros por hora por IP (IP guardado só como hash).

## Onde roda

- Site + API: Vercel, projeto `h7-server-link`
  (`https://h7-server-link.vercel.app/`). O token do Blob entra sozinho como
  variável de ambiente do projeto, nada de segredo no código.
- Espelho no GitHub Pages: `https://h7z7.github.io/h7-server-link/` —
  o gerador e a página chamam a API da Vercel de lá também.

## Limite

O botão "Entrar no Minecraft" abre o Bedrock no celular (e no Windows com o
jogo instalado). Em PC sem o Bedrock pode não abrir — por isso a página
também tem "Copiar endereço".
