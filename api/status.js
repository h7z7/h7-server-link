// H7 Server Link — status do servidor Bedrock (online/offline + jogadores).
// Consulta direta com ping RakNet UDP (unconnected ping) no endereço:porta.
// Se o UDP não responder (offline ou UDP bloqueado na função), confirma numa
// API pública de status Bedrock antes de declarar offline.
// Cache de ~1 minuto pra não martelar o servidor de ninguém.
import { get } from "@vercel/blob";
import { DatabaseSync } from "node:sqlite";
import dgram from "node:dgram";
import dns from "node:dns/promises";

const ARQUIVO = "h7-server-link.sqlite";
const MAGIC = Buffer.from("00ffff00fefefefefdfdfdfd12345678", "hex");
const cache = new Map(); // "host:porta" -> { quando, dados }

function responder(res, status, dados) {
  res.statusCode = status;
  res.setHeader("Content-Type", "application/json; charset=utf-8");
  res.setHeader("Access-Control-Allow-Origin", "*");
  res.setHeader("Access-Control-Allow-Methods", "GET, OPTIONS");
  // CDN segura 60s: várias visitas viram uma consulta só no servidor.
  res.setHeader("Cache-Control", "public, max-age=0, s-maxage=60, stale-while-revalidate=120");
  res.end(JSON.stringify(dados));
}

function slugificar(texto) {
  return String(texto == null ? "" : texto)
    .normalize("NFD").replace(/[\u0300-\u036f]/g, "")
    .toLowerCase().replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "").slice(0, 40).replace(/-+$/g, "");
}

async function buscarPorIdOuSlug(id, slug) {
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
        ? db.prepare("SELECT endereco, porta FROM servidores WHERE id = ?").get(id)
        : db.prepare("SELECT endereco, porta FROM servidores WHERE slug = ?").get(slug)
      ) || null;
    }
    // Banco antigo sem a coluna: deriva o nome curto na memória (ordem do id).
    const linhas = db.prepare("SELECT id, nome, endereco, porta FROM servidores ORDER BY id").all();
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

// Ping RakNet: pacote 0x01, resposta 0x1c com "MCPE;MOTD;protocolo;versão;jogadores;máximo;..."
function pingRakNet(host, porta, timeoutMs) {
  return new Promise(async (resolve) => {
    let ip = host;
    try { ip = (await dns.lookup(host)).address; } catch { return resolve(null); }
    const sock = dgram.createSocket(ip.includes(":") ? "udp6" : "udp4");
    let pronto = false;
    const fim = (v) => { if (!pronto) { pronto = true; try { sock.close(); } catch {} resolve(v); } };
    const timer = setTimeout(() => fim(null), timeoutMs);
    sock.on("error", () => { clearTimeout(timer); fim(null); });
    sock.on("message", (msg) => {
      clearTimeout(timer);
      try {
        if (msg[0] !== 0x1c || msg.length < 35) return fim(null);
        const tam = msg.readUInt16BE(33);
        const texto = msg.subarray(35, 35 + tam).toString("utf8");
        const p = texto.split(";");
        // p: MCPE, MOTD, protocolo, versão, jogadores, máximo, ...
        if (p[0] !== "MCPE") return fim(null);
        fim({
          online: true,
          motd: (p[1] || "").replace(/§./g, "").trim(),
          versaoDetectada: p[3] || "",
          jogadores: parseInt(p[4], 10),
          maxJogadores: parseInt(p[5], 10),
          fonte: "ping",
        });
      } catch { fim(null); }
    });
    const buf = Buffer.alloc(33);
    buf[0] = 0x01;
    buf.writeBigInt64BE(BigInt(Date.now()), 1);
    MAGIC.copy(buf, 9);
    buf.writeBigInt64BE(987654321n, 25);
    sock.send(buf, porta, ip, (e) => { if (e) { clearTimeout(timer); fim(null); } });
  });
}

// Reserva: API pública de status (também faz ping Bedrock, com cache próprio).
async function statusPublico(host, porta) {
  try {
    const r = await fetch(
      "https://api.mcsrvstat.us/bedrock/3/" + encodeURIComponent(host) + ":" + porta,
      { signal: AbortSignal.timeout(6000), headers: { "User-Agent": "h7-server-link" } }
    );
    if (!r.ok) return null;
    const d = await r.json();
    if (!d.online) return { online: false, fonte: "api" };
    return {
      online: true,
      motd: ((d.motd && d.motd.clean) || []).join(" ").trim(),
      versaoDetectada: d.version || "",
      jogadores: d.players ? d.players.online : null,
      maxJogadores: d.players ? d.players.max : null,
      fonte: "api",
    };
  } catch { return null; }
}

export default async function handler(req, res) {
  if (req.method === "OPTIONS") return responder(res, 204, {});
  if (req.method !== "GET") return responder(res, 405, { erro: "Método não permitido." });
  try {
    const url = new URL(req.url, "http://x");
    let host = (url.searchParams.get("host") || "").trim();
    let porta = parseInt(url.searchParams.get("porta"), 10) || 19132;
    const id = parseInt(url.searchParams.get("id"), 10);
    const slug = slugificar(url.searchParams.get("slug") || "");

    if ((id && id >= 1) || slug) {
      const s = await buscarPorIdOuSlug(id && id >= 1 ? id : null, slug);
      if (!s) return responder(res, 404, { erro: "Servidor não encontrado." });
      host = s.endereco; porta = Number(s.porta) || 19132;
    }
    if (!/^[a-zA-Z0-9._-]+$/.test(host) || host.includes("..") || porta < 1 || porta > 65535)
      return responder(res, 400, { erro: "Endereço inválido." });

    const chave = host.toLowerCase() + ":" + porta;
    const guardado = cache.get(chave);
    if (guardado && Date.now() - guardado.quando < 60000)
      return responder(res, 200, { ...guardado.dados, cache: true });

    let dados = await pingRakNet(host, porta, 2500);
    if (!dados) dados = await statusPublico(host, porta);
    if (!dados) dados = { online: false, fonte: "sem-resposta" };
    dados = {
      online: !!dados.online,
      jogadores: Number.isFinite(dados.jogadores) ? dados.jogadores : null,
      maxJogadores: Number.isFinite(dados.maxJogadores) ? dados.maxJogadores : null,
      versaoDetectada: dados.versaoDetectada || "",
      motd: dados.motd || "",
      fonte: dados.fonte,
      consultadoEm: new Date().toISOString(),
    };
    cache.set(chave, { quando: Date.now(), dados });
    return responder(res, 200, dados);
  } catch (e) {
    console.error(e);
    // Status nunca quebra a página: erro vira "sem resposta".
    return responder(res, 200, { online: false, fonte: "erro", jogadores: null, maxJogadores: null, versaoDetectada: "", motd: "" });
  }
}
