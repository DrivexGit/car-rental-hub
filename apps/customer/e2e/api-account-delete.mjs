// API test for "delete my account" (api/auth.ts action "delete"), with Supabase faked in-process (no network, no real project).
// Run from apps/customer: node e2e/api-account-delete.mjs
import { createServer } from "vite";

Object.assign(process.env, { SUPABASE_URL: "https://fake.supabase.co", SUPABASE_SERVICE_ROLE_KEY: "service", VITE_SUPABASE_ANON_KEY: "anon", TENANT_ID: "t", AUTH_SECRET: "secret" });

const ME = { id: "11111111-2222-4333-8444-555555555555", tenant_id: "t", phone: "+971501234567", full_name: "Test", lead_id: null };
let calls = [], authFails = false;
const realFetch = globalThis.fetch;
globalThis.fetch = async (input, init = {}) => {
  const req = new Request(input, init);
  const u = new URL(req.url);
  if (!u.hostname.endsWith("fake.supabase.co")) return realFetch(input, init);
  const json = (status, body) => new Response(body === undefined ? null : JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
  const body = ["PATCH", "PUT", "POST"].includes(req.method) ? await req.json().catch(() => null) : null;
  calls.push({ method: req.method, path: u.pathname, query: u.search, body });
  if (u.pathname === "/auth/v1/user") return req.headers.get("authorization") === "Bearer good" ? json(200, { id: ME.id }) : json(401, { msg: "bad jwt" });
  if (u.pathname === "/rest/v1/customers" && req.method === "GET") return json(200, ME);
  if (u.pathname === "/rest/v1/customers") return json(204, undefined);
  if (u.pathname.startsWith("/auth/v1/admin/users/")) return authFails ? json(500, { msg: "down" }) : json(200, { id: ME.id });
  if (u.pathname === "/rest/v1/push_subscriptions") return json(204, undefined);
  return json(400, { msg: "stub" });
};

const s = await createServer({ configFile: false, server: { middlewareMode: true }, appType: "custom", logLevel: "error" });
const { POST } = await s.ssrLoadModule("/api/auth.ts");
const call = (token) => POST(new Request("http://local/api/auth", { method: "POST", headers: token ? { authorization: `Bearer ${token}` } : {}, body: JSON.stringify({ action: "delete" }) }));

const results = [];
const check = (name, ok) => results.push({ name, ok: !!ok });

check("no token -> 401", (await call()).status === 401);
check("bad token -> 401", (await call("bad")).status === 401);
check("nothing changed without a valid token", !calls.some((c) => c.method !== "GET"));

calls = [];
const r = await call("good");
check("signed in -> 200", r.status === 200);
const lookup = calls.find((c) => c.path === "/rest/v1/customers" && c.method === "GET");
check("only a live (not archived) customer is found", lookup?.query.includes("deleted_at=is.null"));
const patch = calls.find((c) => c.path === "/rest/v1/customers" && c.method === "PATCH");
check("row is archived, not deleted", patch?.body?.deleted_at && !calls.some((c) => c.path === "/rest/v1/customers" && c.method === "DELETE"));
const au = calls.find((c) => c.path === `/auth/v1/admin/users/${ME.id}`);
check("auth email renamed so the phone can sign up again", /^c971501234567\.deleted-\d+@customers\.drivex\.app$/.test(au?.body?.email ?? ""));
check("auth user banned", au?.body?.ban_duration === "876000h");
check("auth user not deleted", !calls.some((c) => c.method === "DELETE" && c.path.startsWith("/auth/")));
check("push devices removed", calls.some((c) => c.path === "/rest/v1/push_subscriptions" && c.method === "DELETE" && c.query.includes("user_id=eq.11111111-2222-4333-8444-555555555555")));

calls = []; authFails = true;
check("auth failure -> 500", (await call("good")).status === 500);
const patches = calls.filter((c) => c.method === "PATCH");
check("auth failure undoes the archive", patches.length === 2 && patches[1].body.deleted_at === null);
check("auth failure keeps push devices", !calls.some((c) => c.path === "/rest/v1/push_subscriptions"));

console.log(results.map((r) => (r.ok ? "PASS  " : "FAIL  ") + r.name).join("\n"));
console.log(`${results.filter((r) => r.ok).length}/${results.length} passed`);
await s.close();
process.exit(results.every((r) => r.ok) ? 0 : 1);
