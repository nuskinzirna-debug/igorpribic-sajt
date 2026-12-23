// Igor Pribić worker: služi sajt i prima forme na /api/forma.
// Forme se šalju e-mailom preko Cloudflare Email Routing "send_email" veze
// (primalac mora biti potvrđena adresa u Email Routing-u: pribic.igor@gmail.com).
import { EmailMessage } from "cloudflare:email";

const HOST = "spiritualnetehnologije.rs";
const FROM = "forma@" + HOST;
const FORMS = {
  "kontakt": "Nova poruka sa sajta",
  "prijava-seminar": "Prijava za seminar",
  "obavestenja-seminari": "Prijava za obaveštenja o seminarima"
};
const LABELS = { ime: "Ime i prezime", email: "E-mail", telefon: "Telefon", metoda: "Metoda", poruka: "Poruka",
  seminar: "Seminar", grad: "Grad", napomena: "Napomena", teme: "Teme", saglasnost: "Saglasnost za obaveštenja" };

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    const isWww = url.hostname === "www." + HOST;
    if (isWww || (url.hostname === HOST && url.protocol === "http:")) {
      url.hostname = HOST; url.protocol = "https:"; return Response.redirect(url.toString(), 301);
    }
    if (/^\/(cir\/|en\/)?kundavaduta(\/|$)/.test(url.pathname)) {
      url.pathname = url.pathname.replace(/kundavaduta\/?.*$/, "intenziv-gnoze/"); return Response.redirect(url.toString(), 301);
    }
    if (url.pathname === "/api/forma") {
      if (request.method !== "POST") return json({ ok: false, error: "method" }, 405);
      return forma(request, env);
    }
    if (/\.(mp4|webm|m4v|mp3)$/i.test(url.pathname)) return media(request, env);
    return env.ASSETS.fetch(request);
  }
};

async function forma(request, env) {
  let fd;
  try {
    const len = +(request.headers.get("content-length") || 0);
    if (len > 30000) return json({ ok: false, error: "too large" }, 413);
    fd = await request.formData();
  } catch { return json({ ok: false, error: "bad form" }, 400); }
  if (fd.get("bot-polje")) return json({ ok: true }); // honeypot
  const name = String(fd.get("form-name") || "kontakt");
  const title = FORMS[name] || FORMS.kontakt;
  const email = clean(fd.get("email"), 200);
  if (email && !/^[^@\s<>,;]+@[^@\s<>,;]+\.[a-z]{2,}$/i.test(email)) return json({ ok: false, error: "email" }, 400);
  const ime = clean(fd.get("ime"), 120);
  if (!ime || !email) return json({ ok: false, error: "required" }, 400);

  const rows = [];
  const seen = new Set();
  for (const [k] of fd.entries()) {
    if (seen.has(k) || k === "form-name" || k === "bot-polje") continue; seen.add(k);
    const v = fd.getAll(k).map(x => String(x)).filter(Boolean).join(", ");
    if (v) rows.push([LABELS[k] || k, k === "poruka" || k === "napomena" ? v.slice(0, 6000) : clean(v, 400)]);
  }
  rows.push(["Stranica", clean(request.headers.get("referer"), 300)]);
  rows.push(["Poslato", new Date().toISOString()]);
  const body = title + "\n\n" + rows.filter(r => r[1]).map(([k, v]) => `${k}: ${v}`).join("\n") + "\n";
  const subject = `${title} · ${ime}`;
  const raw = mime({ from: FROM, to: env.FORM_TO, replyTo: email, subject, body });
  try { await env.MAILER.send(new EmailMessage(FROM, env.FORM_TO, raw)); }
  catch (e) { return json({ ok: false, error: "send" }, 502); }
  return json({ ok: true });
}

function clean(v, n) { return String(v == null ? "" : v).replace(/[\r\n]+/g, " ").trim().slice(0, n); }
function b64(s) { const bytes = new TextEncoder().encode(s); let bin = ""; for (const b of bytes) bin += String.fromCharCode(b); return btoa(bin); }
function mime({ from, to, replyTo, subject, body }) {
  const lines = [
    `From: =?UTF-8?B?${b64("Sajt Igor Pribić")}?= <${from}>`,
    `To: <${to}>`,
    replyTo ? `Reply-To: <${replyTo}>` : null,
    `Subject: =?UTF-8?B?${b64(subject)}?=`,
    `Message-ID: <${crypto.randomUUID()}@${HOST}>`,
    `Date: ${new Date().toUTCString()}`,
    "MIME-Version: 1.0",
    "Content-Type: text/plain; charset=UTF-8",
    "Content-Transfer-Encoding: base64",
    "",
    b64(body).replace(/.{76}/g, "$&\r\n")
  ].filter(l => l !== null);
  return lines.join("\r\n");
}
function json(o, status = 200) {
  return new Response(JSON.stringify(o), { status, headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" } });
}

// Video: iPhone (Safari) csak akkor játssza le, ha a szerver Range-kérésre 206-tal válaszol.
async function media(request, env) {
  const range = request.headers.get("range");
  const plain = new Request(request.url, { method: "GET" });
  const res = await env.ASSETS.fetch(plain);
  if (!res.ok) return res;
  const h = new Headers(res.headers);
  h.set("Accept-Ranges", "bytes");
  if (!range) {
    if (request.method === "HEAD") return new Response(null, { status: 200, headers: h });
    return new Response(res.body, { status: 200, headers: h });
  }
  const buf = await res.arrayBuffer();
  const size = buf.byteLength;
  const m = /bytes=(\d*)-(\d*)/.exec(range);
  let start, end;
  if (m && m[1] === "" && m[2] !== "") { start = Math.max(0, size - +m[2]); end = size - 1; }
  else if (m) { start = +m[1]; end = m[2] === "" ? size - 1 : Math.min(+m[2], size - 1); }
  if (!m || start > end || start >= size) {
    h.set("Content-Range", "bytes */" + size); h.delete("Content-Length");
    return new Response(null, { status: 416, headers: h });
  }
  h.set("Content-Range", "bytes " + start + "-" + end + "/" + size);
  h.set("Content-Length", String(end - start + 1));
  return new Response(request.method === "HEAD" ? null : buf.slice(start, end + 1), { status: 206, headers: h });
}
