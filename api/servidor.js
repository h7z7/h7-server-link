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
// Migração: coluna do link da página pública da host (botão Ligar servidor).
function migrar(db) {
  const cols = db.prepare("PRAGMA table_info(servidores)").all().map(c => c.name);
  if (!cols.includes("link_publico"))
    db.exec("ALTER TABLE servidores ADD COLUMN link_publico TEXT NOT NULL DEFAULT ''");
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
  if (!nome) return { erro: "Coloca o nome do servidor." };
  if (!endereco) return { erro: "Coloca o endereço do servidor." };
  if (!/^[a-zA-Z0-9._-]+$/.test(endereco) || endereco.includes(".."))
    return { erro: "Endereço inválido. Usa só letras, números, ponto e traço." };
  if (porta < 1 || porta > 65535) return { erro: "Porta inválida (1 a 65535)." };
  return { nome, endereco, porta, versao, descricao, linkPublico };
}

export default async function handler(req, res) {
  if (req.method === "OPTIONS") return responder(res, 204, {});
  try {
    if (req.method === "GET") {
      const url = new URL(req.url, "http://x");
      const id = parseInt(url.searchParams.get("id"), 10);
      if (!id || id < 1) return responder(res, 400, { erro: "Número inválido." });
      const { db } = await baixarBanco();
      const linha = db.prepare(
        "SELECT id, nome, endereco, porta, versao, descricao, link_publico, criado_em FROM servidores WHERE id = ?"
      ).get(id);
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
            "SELECT id FROM servidores WHERE lower(nome)=lower(?) AND lower(endereco)=lower(?) AND porta=?"
          ).get(v.nome, v.endereco, v.porta);
          if (existente) {
            // Recadastrar com link público atualiza o botão Ligar servidor.
            if (v.linkPublico) {
              db.prepare("UPDATE servidores SET link_publico=? WHERE id=?").run(v.linkPublico, existente.id);
              await salvarBanco(db, etag);
            }
            db.close(); return responder(res, 200, { id: Number(existente.id), jaExistia: true });
          }

          const agora = Math.floor(Date.now() / 1000);
          const recentes = db.prepare(
            "SELECT COUNT(*) AS n FROM cadastros WHERE ip_hash=? AND criado_em > ?"
          ).get(ipHash, agora - 3600);
          if (Number(recentes.n) >= 10) {
            db.close();
            return responder(res, 429, { erro: "Muitos cadastros seguidos. Espera um pouco e tenta de novo." });
          }

          const r = db.prepare(
            "INSERT INTO servidores (nome, endereco, porta, versao, descricao, link_publico) VALUES (?, ?, ?, ?, ?, ?)"
          ).run(v.nome, v.endereco, v.porta, v.versao, v.descricao, v.linkPublico);
          db.prepare("INSERT INTO cadastros (ip_hash, criado_em) VALUES (?, ?)").run(ipHash, agora);
          db.prepare("DELETE FROM cadastros WHERE criado_em <= ?").run(agora - 86400);
          const id = Number(r.lastInsertRowid);
          await salvarBanco(db, etag);
          db.close();
          return responder(res, 201, { id });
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
