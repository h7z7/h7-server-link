// H7 Server Link — API com SQLite de verdade.
// O arquivo .sqlite fica num Vercel Blob privado. Cada requisição baixa o
// arquivo, abre com node:sqlite, lê/grava e devolve com ifMatch (etag),
// então duas gravações ao mesmo tempo não se atropelam: quem perder tenta de novo.
import { get, put } from "@vercel/blob";
import { DatabaseSync } from "node:sqlite";
import { createHash } from "node:crypto";

const ARQUIVO = "h7-server-link.sqlite";

const SCHEMA = `
CREATE TABLE IF NOT EXISTS servidores (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  nome TEXT NOT NULL,
  endereco TEXT NOT NULL,
  porta INTEGER NOT NULL DEFAULT 19132,
  versao TEXT NOT NULL DEFAULT '',
  descricao TEXT NOT NULL DEFAULT '',
  criado_em TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE UNIQUE INDEX IF NOT EXISTS idx_servidores_unico
  ON servidores (lower(nome), lower(endereco), porta);
CREATE TABLE IF NOT EXISTS cadastros (
  ip_hash TEXT NOT NULL,
  criado_em INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_cadastros_ip ON cadastros (ip_hash, criado_em);
`;
// Nome curto do link (/atlas em vez de /1): minúsculo, letras/números/hífen.
const RESERVADOS = new Set([
  "api", "index", "serv", "admin", "login", "gerador", "og", "robots",
  "sitemap", "favicon", "assets", "static", "public", "vercel", "github",
  "help", "suporte", "conta", "config", "settings", "new", "novo",
  "editar", "delete", "apagar", "www", "app", "status", "pagina",
]);

function slugificar(texto) {
  return String(texto == null ? "" : texto)
    .normalize("NFD").replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 40)
    .replace(/-+$/g, "");
}

// Slug livre a partir de uma base: se já existir (ou for reservado/só número),
// adiciona 2, 3, ... (atlas, atlas2). `ignorarId` exclui o próprio servidor.
function slugLivre(db, base, ignorarId) {
  let raiz = slugificar(base) || "servidor";
  if (/^\d+$/.test(raiz)) raiz += "-srv";
  let candidato = raiz;
  for (let n = 2; RESERVADOS.has(candidato) ||
       db.prepare("SELECT id FROM servidores WHERE slug = ? AND id <> ?")
         .get(candidato, ignorarId || 0); n++) {
    candidato = raiz.slice(0, 40 - String(n).length) + n;
  }
  return candidato;
}

// Migração: coluna do link da página pública da host (botão Ligar servidor)
// e coluna slug (nome curto), com preenchimento dos servidores antigos.
function migrar(db) {
  const cols = db.prepare("PRAGMA table_info(servidores)").all().map(c => c.name);
  if (!cols.includes("link_publico"))
    db.exec("ALTER TABLE servidores ADD COLUMN link_publico TEXT NOT NULL DEFAULT ''");
  if (!cols.includes("slug"))
    db.exec("ALTER TABLE servidores ADD COLUMN slug TEXT NOT NULL DEFAULT ''");
  const semSlug = db.prepare(
    "SELECT id, nome FROM servidores WHERE slug = '' ORDER BY id"
  ).all();
  for (const s of semSlug) {
    db.prepare("UPDATE servidores SET slug = ? WHERE id = ?")
      .run(slugLivre(db, s.nome, Number(s.id)), s.id);
  }
  db.exec(`CREATE UNIQUE INDEX IF NOT EXISTS idx_servidores_slug
    ON servidores (slug) WHERE slug <> ''`);
}

async function baixarBanco() {
  const res = await get(ARQUIVO, { access: "private", useCache: false });
  const db = new DatabaseSync(":memory:");
  if (!res || res.statusCode !== 200 || !res.stream) {
    db.exec(SCHEMA); migrar(db);
    return { db, etag: null };
  }
  const buf = Buffer.from(await new Response(res.stream).arrayBuffer());
  if (buf.length > 0) db.deserialize(buf);
  db.exec(SCHEMA); migrar(db);
  return { db, etag: res.blob.etag };
}

async function salvarBanco(db, etag) {
  const buf = Buffer.from(db.serialize());
  const opcoes = {
    access: "private",
    addRandomSuffix: false,
    allowOverwrite: true,
    contentType: "application/vnd.sqlite3",
    cacheControlMaxAge: 0,
  };
  if (etag) opcoes.ifMatch = etag;
  await put(ARQUIVO, buf, opcoes);
}

function responder(res, status, dados) {
  res.statusCode = status;
  res.setHeader("Content-Type", "application/json; charset=utf-8");
  res.setHeader("Access-Control-Allow-Origin", "*");
  res.setHeader("Access-Control-Allow-Methods", "GET, POST, OPTIONS");
  res.setHeader("Access-Control-Allow-Headers", "Content-Type");
  res.setHeader("Cache-Control", "no-store");
  res.end(JSON.stringify(dados));
}

function limpar(v, max) {
  return String(v == null ? "" : v).replace(/[\u0000-\u001f\u007f]/g, " ").trim().slice(0, max);
}

function validar(d) {
  const nome = limpar(d.nome, 60);
  let endereco = limpar(d.endereco, 120).replace(/\s+/g, "");
  let porta = parseInt(d.porta, 10);
  const m = endereco.match(/^(.+):(\d{1,5})$/);
  if (m && !/^\d+$/.test(m[1])) { endereco = m[1]; porta = parseInt(m[2], 10); }
  if (!porta) porta = 19132;
  const versao = limpar(d.versao, 30);
  const descricao = limpar(d.descricao, 200);
  let linkPublico = limpar(d.linkPublico, 300);
  if (linkPublico) {
    try {
      const u = new URL(linkPublico);
      if (u.protocol !== "https:" || u.username || u.password) throw new Error("x");
      linkPublico = u.href;
    } catch { return { erro: "Link da página pública inválido. Cola o link completo, começando com https://" }; }
  }
  // Nome curto opcional: sem informar, gera a partir do nome do servidor.
  let slug = "";
  if (limpar(d.slug, 60)) {
    slug = slugificar(d.slug);
    if (!slug) return { erro: "Nome curto inválido. Usa só letras, números e hífen." };
    if (/^\d+$/.test(slug))
      return { erro: "Nome curto só com número confunde com o número do link. Mistura uma letra." };
    if (RESERVADOS.has(slug))
      return { erro: "Esse nome curto é reservado do site. Escolhe outro." };
  }
  if (!nome) return { erro: "Coloca o nome do servidor." };
  if (!endereco) return { erro: "Coloca o endereço do servidor." };
  if (!/^[a-zA-Z0-9._-]+$/.test(endereco) || endereco.includes(".."))
    return { erro: "Endereço inválido. Usa só letras, números, ponto e traço." };
  if (porta < 1 || porta > 65535) return { erro: "Porta inválida (1 a 65535)." };
  return { nome, endereco, porta, versao, descricao, linkPublico, slug };
}

export default async function handler(req, res) {
  if (req.method === "OPTIONS") return responder(res, 204, {});
  try {
    if (req.method === "GET") {
      const url = new URL(req.url, "http://x");
      const id = parseInt(url.searchParams.get("id"), 10);
      const slug = slugificar(url.searchParams.get("slug") || "");
      if ((!id || id < 1) && !slug) return responder(res, 400, { erro: "Número ou nome curto inválido." });
      const { db } = await baixarBanco();
      const linha = id && id >= 1
        ? db.prepare(
            "SELECT id, slug, nome, endereco, porta, versao, descricao, link_publico, criado_em FROM servidores WHERE id = ?"
          ).get(id)
        : db.prepare(
            "SELECT id, slug, nome, endereco, porta, versao, descricao, link_publico, criado_em FROM servidores WHERE slug = ?"
          ).get(slug);
      db.close();
      if (!linha) return responder(res, 404, { erro: "Servidor não encontrado." });
      return responder(res, 200, { servidor: { ...linha } });
    }

    if (req.method === "POST") {
      let corpo = req.body;
      if (typeof corpo === "string") { try { corpo = JSON.parse(corpo); } catch { corpo = {}; } }
      const v = validar(corpo || {});
      if (v.erro) return responder(res, 400, { erro: v.erro });

      const ip = String(req.headers["x-forwarded-for"] || "").split(",")[0].trim() || "desconhecido";
      const ipHash = createHash("sha256").update("h7-server-link:" + ip).digest("hex");

      for (let tentativa = 0; tentativa < 5; tentativa++) {
        const { db, etag } = await baixarBanco();
        try {
          const existente = db.prepare(
            "SELECT id, slug FROM servidores WHERE lower(nome)=lower(?) AND lower(endereco)=lower(?) AND porta=?"
          ).get(v.nome, v.endereco, v.porta);
          if (existente) {
            // Recadastrar atualiza o botão Ligar servidor e garante o nome
            // curto. Slug já definido não muda, pra link antigo não quebrar.
            const slug = existente.slug || slugLivre(db, v.slug || v.nome, Number(existente.id));
            if (v.linkPublico || slug !== existente.slug) {
              db.prepare("UPDATE servidores SET link_publico=?, slug=? WHERE id=?")
                .run(v.linkPublico || db.prepare("SELECT link_publico FROM servidores WHERE id=?").get(existente.id).link_publico,
                     slug, existente.id);
              await salvarBanco(db, etag);
            }
            db.close();
            return responder(res, 200, { id: Number(existente.id), slug, jaExistia: true });
          }

          const agora = Math.floor(Date.now() / 1000);
          const recentes = db.prepare(
            "SELECT COUNT(*) AS n FROM cadastros WHERE ip_hash=? AND criado_em > ?"
          ).get(ipHash, agora - 3600);
          if (Number(recentes.n) >= 10) {
            db.close();
            return responder(res, 429, { erro: "Muitos cadastros seguidos. Espera um pouco e tenta de novo." });
          }

          const slug = slugLivre(db, v.slug || v.nome, 0);
          const r = db.prepare(
            "INSERT INTO servidores (nome, endereco, porta, versao, descricao, link_publico, slug) VALUES (?, ?, ?, ?, ?, ?, ?)"
          ).run(v.nome, v.endereco, v.porta, v.versao, v.descricao, v.linkPublico, slug);
          db.prepare("INSERT INTO cadastros (ip_hash, criado_em) VALUES (?, ?)").run(ipHash, agora);
          db.prepare("DELETE FROM cadastros WHERE criado_em <= ?").run(agora - 86400);
          const id = Number(r.lastInsertRowid);
          await salvarBanco(db, etag);
          db.close();
          return responder(res, 201, { id, slug });
        } catch (e) {
          try { db.close(); } catch {}
          if (e && /precondition|etag|if.?match|412/i.test(String(e.message || e))) continue;
          throw e;
        }
      }
      return responder(res, 503, { erro: "Muita gente cadastrando ao mesmo tempo. Tenta de novo." });
    }

    return responder(res, 405, { erro: "Método não permitido." });
  } catch (e) {
    console.error(e);
    return responder(res, 500, { erro: "Erro no servidor. Tenta de novo daqui a pouco." });
  }
}
