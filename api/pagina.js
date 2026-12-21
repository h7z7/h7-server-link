// H7 Server Link — página do servidor com prévia bonita (Open Graph).
// WhatsApp/Discord não rodam JavaScript: buscam o HTML e leem as meta tags.
// Então a rota /:id passa por aqui, lê o servidor no SQLite (Blob privado)
// e devolve o serv.html já com og:title/og:description/og:image certos.
import { get } from "@vercel/blob";
import { DatabaseSync } from "node:sqlite";
import { readFile } from "node:fs/promises";
import { join } from "node:path";

const ARQUIVO = "h7-server-link.sqlite";
const ORIGEM = "https://h7-server-link.vercel.app";

function esc(s) {
  return String(s == null ? "" : s).replace(/[&<>"']/g, (c) =>
    ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
}

function slugificar(texto) {
  return String(texto == null ? "" : texto)
    .normalize("NFD").replace(/[\u0300-\u036f]/g, "")
    .toLowerCase().replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "").slice(0, 40).replace(/-+$/g, "");
}

async function buscarServidor(id, slug) {
  const res = await get(ARQUIVO, { access: "private", useCache: false });
  if (!res || res.statusCode !== 200 || !res.stream) return null;
  const buf = Buffer.from(await new Response(res.stream).arrayBuffer());
  if (!buf.length) return null;
  const db = new DatabaseSync(":memory:");
  try {
    db.deserialize(buf);
    const cols = db.prepare("PRAGMA table_info(servidores)").all().map(c => c.name);
    if (cols.includes("slug")) {
      return (id
        ? db.prepare("SELECT id, slug, nome, endereco, porta, versao, descricao FROM servidores WHERE id = ?").get(id)
        : db.prepare("SELECT id, slug, nome, endereco, porta, versao, descricao FROM servidores WHERE slug = ?").get(slug)
      ) || null;
    }
    // Banco antigo, ainda sem a coluna: deriva o nome curto na memória,
    // na mesma ordem da migração da API (atlas, atlas2, ...).
    const linhas = db.prepare(
      "SELECT id, nome, endereco, porta, versao, descricao FROM servidores ORDER BY id"
    ).all();
    const usados = new Set();
    for (const s of linhas) {
      let raiz = slugificar(s.nome) || "servidor";
      if (/^\d+$/.test(raiz)) raiz += "-srv";
      let candidato = raiz;
      for (let n = 2; usados.has(candidato); n++) candidato = raiz + n;
      usados.add(candidato);
      s.slug = candidato;
    }
    return linhas.find(s => id ? Number(s.id) === id : s.slug === slug) || null;
  } finally {
    try { db.close(); } catch {}
  }
}

export default async function handler(req, res) {
  const url = new URL(req.url, "http://x");
  const id = parseInt(url.searchParams.get("id"), 10);
  const slug = slugificar(url.searchParams.get("slug") || "");

  let html = await readFile(join(process.cwd(), "serv.html"), "utf8");

  let titulo = "Servidor de Minecraft — H7 Server Link";
  let descricao = "Entre direto neste servidor de Minecraft Bedrock.";
  let caminho = "/";

  if ((id && id >= 1) || slug) {
    caminho = "/" + (slug || id);
    try {
      const s = await buscarServidor(id && id >= 1 ? id : null, slug);
      if (s) {
        if (s.slug) caminho = "/" + s.slug;
        titulo = s.nome + " — Servidor de Minecraft";
        const partes = [];
        if (s.descricao) partes.push(s.descricao);
        partes.push("Endereço: " + s.endereco + ":" + s.porta);
        if (s.versao) partes.push("Versão " + s.versao);
        partes.push("Toque pra entrar direto no Minecraft.");
        descricao = partes.join(" · ");
      } else {
        titulo = "Servidor não encontrado — H7 Server Link";
        descricao = "Este link não aponta pra nenhum servidor cadastrado.";
      }
    } catch (e) {
      console.error(e);
      // Se o banco falhar, a página ainda abre e o JS tenta de novo pela API.
    }
  }

  const tags = [
    '<meta property="og:type" content="website">',
    '<meta property="og:site_name" content="H7 Server Link">',
    '<meta property="og:title" content="' + esc(titulo) + '">',
    '<meta property="og:description" content="' + esc(descricao) + '">',
    '<meta property="og:url" content="' + ORIGEM + caminho + '">',
    '<meta property="og:image" content="' + ORIGEM + '/og.png">',
    '<meta property="og:image:width" content="1200">',
    '<meta property="og:image:height" content="630">',
    '<meta name="twitter:card" content="summary_large_image">',
    '<meta name="twitter:title" content="' + esc(titulo) + '">',
    '<meta name="twitter:description" content="' + esc(descricao) + '">',
    '<meta name="twitter:image" content="' + ORIGEM + '/og.png">',
    '<meta name="theme-color" content="#e01e26">',
  ].join("\n");

  html = html
    // Tira as tags genéricas do serv.html pra não duplicar com as do servidor.
    .replace(/<meta (?:property="og:[^"]*"|name="(?:twitter:[^"]*|theme-color)")[^>]*>\n?/g, "")
    .replace(/<title>[\s\S]*?<\/title>/, "<title>" + esc(titulo) + "</title>")
    .replace(/<meta name="description"[^>]*>/,
      '<meta name="description" content="' + esc(descricao) + '">')
    .replace("</head>", tags + "\n</head>");

  res.statusCode = 200;
  res.setHeader("Content-Type", "text/html; charset=utf-8");
  // Prévia pode ficar em cache um pouco; a página em si busca dados frescos via JS.
  res.setHeader("Cache-Control", "public, max-age=0, s-maxage=300, stale-while-revalidate=600");
  res.end(html);
}
