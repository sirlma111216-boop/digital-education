const prefix = "/api/grades/";
const isAddress = value => typeof value === "string" && /^[\w+/]{43}=$/.test(value);
const reply = (status, body = {}) => Response.json(body, {
  status, headers: { "Cache-Control":"private, no-store", "X-Content-Type-Options":"nosniff" }
});

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    if (!url.pathname.startsWith(prefix)) return env.ASSETS.fetch(request);
    if (request.method !== "POST") return reply(405);
    if (url.search || request.headers.get("Origin") !== url.origin ||
        request.headers.get("Content-Type")?.split(";")[0] !== "application/json") return reply(403);
    const limit = url.pathname === prefix+"lookup" ? 128 : 65536;
    const size = Number(request.headers.get("content-length"));
    if (!size || size > limit) return reply(413);
    try {
      const id = env.REPORTS.idFromName("digital-education-2026-2");
      return await env.REPORTS.get(id).fetch(request);
    } catch { return reply(503,{error:"storage_unavailable"}); }
  }
};

async function hash(text) {
  const bytes = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text));
  return btoa(String.fromCharCode(...new Uint8Array(bytes)));
}

// The public settings document contains just a digest. Only instructors can write
// it, in the same Firestore transaction as the private gradebook. Never serve a
// superseded batch, including when the second half of a publish failed.
export class GradeReports {
  constructor(ctx, env) {
    this.storage = ctx.storage;
    this.env = env;
    this.project = env.GRADE_PROJECT_ID;
    this.window = -1;
  }

  async approvedDigest() {
    // Deployments bind the public project ID directly. Only local previews
    // without a binding need a separate static-asset request.
    if (this.project === undefined) {
      const config = await this.env.ASSETS.fetch(new Request("https://assets.local/grade-project.json"));
      const { project } = await config.json();
      this.project = project;
    }
    if (typeof this.project !== "string" || !/^[a-z][a-z0-9-]{4,29}$/.test(this.project))
      return {error:"project_config"};
    // Workers with our compatibility date require manual mode. Reject every
    // redirect below instead of following it to a different approval source.
    const response = await fetch("https://firestore.googleapis.com/v1/projects/"+this.project+
      "/databases/(default)/documents/courseSettings/guestGrades2026_2",
      {headers:{"Cache-Control":"no-cache"},redirect:"manual",signal:AbortSignal.timeout(8000)});
    if (!response.ok) return {error:"approval_read_"+response.status};
    const value = (await response.json()).fields?.digest?.stringValue;
    if (!isAddress(value)) return {error:"approval_format"};
    return {digest:value};
  }

  async fetch(request) {
    const path = new URL(request.url).pathname;
    if (![prefix+"lookup",prefix+"publish"].includes(path)) return reply(404);
    const minute = Math.floor(Date.now()/60000);
    if (minute !== this.window) {
      this.window = minute;
      this.clients = new Map();
      this.requests = 0;
    }
    const ip = request.headers.get("CF-Connecting-IP") || "local";
    const traffic = this.clients.get(ip) || { count:0, misses:0, uploads:0 };
    if (++this.requests > 500 || ++traffic.count > 120) return reply(429);
    this.clients.set(ip, traffic);
    const body = await request.text();
    let payload;
    try { payload = JSON.parse(body); } catch { return reply(400); }
    try {
      return await this.handle(path,body,payload,traffic);
    } catch {
      return reply(503,{error:"report_unavailable"});
    }
  }

  async handle(path,body,payload,traffic) {
    if (path === prefix+"publish") {
      if (++traffic.uploads > 8) return reply(429);
      const digest = await hash(body);
      const approved = await this.approvedDigest().catch(()=>({error:"approval_network"}));
      if (approved.error) return reply(503,approved);
      if (digest !== approved.digest) return reply(403);
      if (!Array.isArray(payload) || ![0,65].includes(payload.length)) return reply(400);
      if (!payload.length) {
        await this.storage.delete("batch");
        return reply(200,{count:0});
      }
      const reports = {};
      for (const {address,iv,data} of payload) {
        if (!isAddress(address) || reports[address] || !/^[\w+/]{16}$/.test(iv) ||
            !/^[\w+/]{20,1024}={0,2}$/.test(data)) return reply(400);
        reports[address] = {iv,data};
      }
      await this.storage.put("batch",{digest,reports});
      return reply(200,{count:payload.length});
    }
    if (!isAddress(payload?.address) || Object.keys(payload).length !== 1) return reply(400);
    if (traffic.misses >= 8) return reply(429);
    // Reserve a slot before awaiting I/O so parallel requests also count.
    traffic.misses++;
    let missed=false;
    try {
      const batch = await this.storage.get("batch");
      if (!batch) return reply(503,{error:"not_published"});
      const approved = await this.approvedDigest().catch(()=>({error:"approval_network"}));
      if (approved.error) return reply(503,approved);
      if (batch.digest !== approved.digest) return reply(503,{error:"refresh_required"});
      const packet = batch.reports[payload.address];
      if (!packet) {
        missed=true;
        return reply(404);
      }
      return reply(200,{iv:packet.iv,data:packet.data});
    } finally {
      if (!missed) traffic.misses--;
    }
  }
}
