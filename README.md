# H7 Server Link

Gerador de link de servidor de **Minecraft Bedrock**.

Você coloca o nome, o endereço e a porta do servidor, e o site gera um link.
Quem abre o link vê a página do servidor (nome, endereço, porta, versão e descrição)
e toca em **Entrar no Minecraft**: o jogo abre com o servidor já adicionado.

Sem backend: os dados do servidor vão dentro do próprio link. Funciona no GitHub Pages.

## Como colocar no ar (GitHub Pages)

1. Crie um repositório novo no GitHub chamado `h7-server-link` (público).
2. Suba estes arquivos pra raiz do repositório: `index.html`, `serv.html` e este `README.md`.
3. No repositório, vá em **Settings → Pages**.
4. Em **Build and deployment → Source**, escolha **Deploy from a branch**.
5. Branch: `main`, pasta: `/ (root)`. Clique em **Save**.
6. Espera 1 ou 2 minutos. O site fica em:
   `https://SEU-USUARIO.github.io/h7-server-link/`

## Como funciona

- `index.html` — gerador: nome, endereço, porta (padrão 19132), versão e descrição.
  O link gerado é curto, num parâmetro só: `?s=nome/endereço[:porta]/versão/descrição`
  (porta padrão e campos vazios são omitidos).
- `serv.html` — página do servidor, lê os dados do link (formato curto e o
  antigo `?nome=...&ip=...&porta=...`) e monta o botão
  `minecraft://?addExternalServer=Nome|endereço:porta`, que é o deep link
  oficial do Bedrock pra adicionar servidor externo.

## Limite

O botão "Entrar no Minecraft" abre o Bedrock no celular (e no Windows com o
jogo instalado). Em PC sem o Bedrock, ou em navegador que bloqueia link de
app, pode não abrir — por isso a página também tem "Copiar endereço" pra
adicionar na mão em Jogar → Servidores → Adicionar servidor.
