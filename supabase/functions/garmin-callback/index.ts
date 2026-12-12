// Stegbingo – Garmin-kobling (Supabase Edge Function «garmin-callback»).
// Lim inn hele filen i Supabase: Edge Functions → garmin-callback → Code.
// Slå AV «Verify JWT» / «Enforce JWT verification» for funksjonen, ellers slipper ikke Garmin inn.
//
// Funksjonen gjør fire ting:
//   GET  ?start=<kode>          sender spilleren videre til Garmin for å godkjenne
//   GET  ?code=..&state=..      Garmin sender spilleren tilbake hit; vi henter nøkler og kobler til
//   POST ?k=<push-nøkkel>       Garmin sender nye dagstall (dailies) og frakoblinger (push)
//   POST {koble_fra}            spilleren kobler fra Garmin på spillsiden
//
// Secrets (Edge Functions → Secrets): GARMIN_CLIENT_ID, GARMIN_CLIENT_SECRET, GARMIN_PUSH_NOKKEL.
// SUPABASE_URL og SUPABASE_SERVICE_ROLE_KEY finnes automatisk.

const SIDE = Deno.env.get("STEGBINGO_SIDE") ?? "https://t0masen.github.io/Garmin-bingo/spill.html";
const OPPHAV = new URL(SIDE).origin;
const SB_URL = Deno.env.get("SUPABASE_URL")!;
const SB_KEY = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
const CLIENT_ID = Deno.env.get("GARMIN_CLIENT_ID") ?? "";
const CLIENT_SECRET = Deno.env.get("GARMIN_CLIENT_SECRET") ?? "";
const PUSH_NOKKEL = Deno.env.get("GARMIN_PUSH_NOKKEL") ?? "";
const REDIRECT_URI = SB_URL.replace(/\/+$/, "") + "/functions/v1/garmin-callback";

const AUTH_URL = "https://connect.garmin.com/oauth2Confirm";
const TOKEN_URL = "https://diauth.garmin.com/di-oauth2-service/oauth/token";
const API = "https://apis.garmin.com/wellness-api/rest";

const CORS = {
  "Access-Control-Allow-Origin": OPPHAV,
  "Access-Control-Allow-Methods": "POST, OPTIONS",
  "Access-Control-Allow-Headers": "Content-Type",
  "Vary": "Origin",
};

async function rpc(fn: string, args: Record<string, unknown>) {
  const res = await fetch(`${SB_URL}/rest/v1/rpc/${fn}`, {
    method: "POST",
    headers: { "Content-Type": "application/json", apikey: SB_KEY, Authorization: `Bearer ${SB_KEY}` },
    body: JSON.stringify(args),
  });
  const tekst = await res.text();
  let data: any = null;
  try { data = tekst ? JSON.parse(tekst) : null; } catch { data = tekst; }
  if (!res.ok) throw new Error((data && data.message) || `Databasefeil (${res.status})`);
  return data;
}

function tilbake(spillId: string | null, garmin: string) {
  const u = new URL(SIDE);
  if (spillId) u.searchParams.set("spill", spillId);
  u.searchParams.set("garmin", garmin);
  return new Response(null, { status: 302, headers: { Location: u.toString(), "Cache-Control": "no-store" } });
}

function json(data: unknown, status = 200, ekstra: Record<string, string> = {}) {
  return new Response(JSON.stringify(data), { status, headers: { "Content-Type": "application/json", ...ekstra } });
}

function base64url(bytes: Uint8Array) {
  let s = "";
  for (const b of bytes) s += String.fromCharCode(b);
  return btoa(s).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

function likt(a: string, b: string) {
  if (a.length !== b.length) return false;
  let x = 0;
  for (let i = 0; i < a.length; i++) x |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return x === 0;
}

async function hentNokler(params: Record<string, string>) {
  const res = await fetch(TOKEN_URL, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ client_id: CLIENT_ID, client_secret: CLIENT_SECRET, ...params }),
  });
  if (!res.ok) throw new Error(`Garmin svarte ${res.status} på nøkkelforespørsel`);
  const t = await res.json();
  const utloper = new Date(Date.now() + (Number(t.expires_in) || 3600) * 1000 - 600_000).toISOString();
  return { access: t.access_token as string, refresh: t.refresh_token as string, utloper };
}

// Sier fra til Garmin at kontoen kobles fra, og sletter den hos oss.
async function avregistrer(b: { garmin_id: string; access_token: string; refresh_token: string; utloper: string } | null) {
  if (!b) return;
  try {
    let access = b.access_token;
    if (!b.utloper || Date.parse(b.utloper) < Date.now()) {
      const n = await hentNokler({ grant_type: "refresh_token", refresh_token: b.refresh_token });
      access = n.access;
    }
    const res = await fetch(`${API}/user/registration`, { method: "DELETE", headers: { Authorization: `Bearer ${access}` } });
    if (!res.ok && res.status !== 404) console.error("Avregistrering hos Garmin feilet", res.status);
  } catch (e) {
    console.error("Avregistrering hos Garmin feilet", e);
  }
  await rpc("sbg_slett_bruker", { p_garmin_id: b.garmin_id });
}

async function start(state: string) {
  const inn = await rpc("sbg_hent_innlogging", { p_state: state });
  if (!inn) return tilbake(null, "utlopt");
  const sha = new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(inn.verifier)));
  const u = new URL(AUTH_URL);
  u.searchParams.set("response_type", "code");
  u.searchParams.set("client_id", CLIENT_ID);
  u.searchParams.set("code_challenge", base64url(sha));
  u.searchParams.set("code_challenge_method", "S256");
  u.searchParams.set("redirect_uri", REDIRECT_URI);
  u.searchParams.set("state", state);
  return new Response(null, { status: 302, headers: { Location: u.toString(), "Cache-Control": "no-store" } });
}

async function callback(p: URLSearchParams) {
  const state = p.get("state") ?? "";
  const inn = state ? await rpc("sbg_hent_innlogging", { p_state: state }) : null;
  if (!inn) return tilbake(null, "utlopt");
  if (p.get("error") || !p.get("code")) return tilbake(inn.spill_id, "avbrutt");
  try {
    const n = await hentNokler({
      grant_type: "authorization_code",
      code: p.get("code")!,
      code_verifier: inn.verifier,
      redirect_uri: REDIRECT_URI,
    });
    const res = await fetch(`${API}/user/id`, { headers: { Authorization: `Bearer ${n.access}` } });
    if (!res.ok) throw new Error(`Garmin svarte ${res.status} på bruker-id`);
    const { userId } = await res.json();
    if (!userId) throw new Error("Mangler bruker-id fra Garmin");
    const spillId = await rpc("sbg_fullfor", {
      p_state: state, p_garmin_id: String(userId), p_access: n.access, p_refresh: n.refresh, p_utloper: n.utloper,
    });
    return tilbake(spillId, "ok");
  } catch (e) {
    console.error("Garmin-innlogging feilet", e);
    return tilbake(inn.spill_id, "feil");
  }
}

async function push(body: any) {
  let lagret = 0;
  for (const d of body?.dailies ?? []) {
    if (!d?.userId || !/^\d{4}-\d{2}-\d{2}$/.test(d.calendarDate ?? "")) continue;
    const moderat = Number(d.moderateIntensityDurationInSeconds) || 0;
    const hard = Number(d.vigorousIntensityDurationInSeconds) || 0;
    const svar = await rpc("sbg_dag", {
      p_garmin_id: String(d.userId),
      p_dato: d.calendarDate,
      p_steg: Math.max(0, Math.round(Number(d.steps) || 0)),
      p_intmin: Math.max(0, Math.floor(moderat / 60) + 2 * Math.floor(hard / 60)),
      p_km: Math.max(0, Math.round((Number(d.distanceInMeters) || 0) / 10) / 100),
    });
    if (svar === -1) {
      // Ingen spillere bruker kontoen lenger: koble fra hos Garmin.
      await avregistrer(await rpc("sbg_hent_bruker", { p_garmin_id: String(d.userId) }));
    } else lagret += svar;
  }
  for (const d of body?.deregistrations ?? []) {
    if (d?.userId) await rpc("sbg_slett_bruker", { p_garmin_id: String(d.userId) });
  }
  return lagret;
}

Deno.serve(async (req) => {
  const url = new URL(req.url);
  const p = url.searchParams;
  try {
    if (req.method === "OPTIONS") return new Response(null, { status: 204, headers: CORS });

    if (req.method === "GET") {
      if (p.get("start")) return await start(p.get("start")!);
      if (p.get("state") || p.get("code") || p.get("error")) return await callback(p);
      return tilbake(null, "feil");
    }

    if (req.method === "POST" && p.has("k")) {
      if (!PUSH_NOKKEL || !likt(p.get("k")!, PUSH_NOKKEL)) return json({ feil: "ukjent" }, 403);
      const body = await req.json().catch(() => null);
      const lagret = await push(body);
      return json({ ok: true, lagret });
    }

    if (req.method === "POST") {
      const body = await req.json().catch(() => null);
      if (body?.koble_fra) {
        const b = await rpc("sbg_koble_fra", { p_spiller_id: body.spiller_id, p_token: body.token });
        await avregistrer(b);
        return json({ ok: true }, 200, CORS);
      }
    }
    return json({ feil: "ukjent forespørsel" }, 400, CORS);
  } catch (e) {
    console.error(e);
    // Garmin prøver på nytt ved feil, så vi svarer 500 på push hvis databasen feilet.
    return json({ feil: (e as Error).message }, 500, CORS);
  }
});
