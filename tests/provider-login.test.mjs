import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { build } from "esbuild";

const bundle = await build({
  stdin: { contents: 'export * from "./source/electron-main/nullwright/providers.ts"; export * from "./source/electron-main/nullwright/login.ts";', resolveDir: process.cwd() },
  platform: "node", bundle: true, write: false, format: "esm",
});
const { Providers, providerLogin } = await import("data:text/javascript;base64," + Buffer.from(bundle.outputFiles[0].contents).toString("base64"));
const loopback = globalThis.fetch;
const json = data => Response.json(data);

async function setup(t, service) {
  const dir = await mkdtemp(join(tmpdir(), "nw-signin-"));
  t.after(() => rm(dir, {recursive:true, force:true}));
  const values = new Map();
  const store = () => new Providers(dir, {
    isEncryptionAvailable: () => true,
    encryptString: data => { const id = crypto.randomUUID(); values.set(id, data); return Buffer.from(id); },
    decryptString: buffer => values.get(buffer.toString()),
  });
  let auth;
  const opened = async href => {
    auth = new URL(href);
    const params = auth.searchParams;
    assert.equal(params.get("code_challenge_method"), "S256");
    const callback = new URL(params.get("callback_url") ?? params.get("redirect_uri"));
    callback.searchParams.set("code", "example");
    callback.searchParams.set("state", "wrong-state");
    assert.equal((await loopback(callback)).status, 400);
    callback.searchParams.set("state", params.get("state"));
    assert.equal((await loopback(callback)).status, 200);
  };
  t.mock.method(globalThis, "fetch", async (url, init) => {
    assert.equal(init.redirect, "error");
    if (init.body) {
      const params = init.body.startsWith("{") ? JSON.parse(init.body) : Object.fromEntries(new URLSearchParams(init.body));
      if (params.code) assert.equal(createHash("sha256").update(params.code_verifier).digest("base64url"),
        auth.searchParams.get("code_challenge"));
    }
    if (url.endsWith("/models")) return json({data:[{ id:"team/sample", providers:[{status:"live"}] }]});
    return service(url, init, auth);
  });
  const current = store();
  return { current, reopen: store, login: providerLogin(current, opened, () => {}), file: join(dir,"provider-keys.json") };
}

test("OpenRouter callback adds the requested model without exposing its key and cancellation leaves it intact", async t => {
  const { login, current, reopen, file } = await setup(t, (url, init, auth) => {
    if (url.endsWith("/auth/keys")) {
      assert.equal(auth.origin, "https://openrouter.ai");
      return json({key:"unit-test-access"});
    }
    assert.equal(init.headers.Authorization, "Bearer unit-test-access");
    return json({data:{}});
  });
  const result = await login.signIn("openrouter", {requiredModel:"openrouter:team/sample"});
  assert.equal(result.signedIn, true);
  assert.equal(result.models.length, 1);
  assert.doesNotMatch(JSON.stringify(result) + await readFile(file,"utf8"), /unit-test-access/);
  const pending = providerLogin(current, async () => pending.cancel("openrouter"), () => {});
  await assert.rejects(pending.signIn("openrouter"), /cancelled/);
  assert.equal((await reopen().refresh("openrouter")).signedIn, true);
  await current.disconnect("openrouter");
  assert.equal((await reopen().refresh("openrouter")).connected, false);
});

test("LiteLLM registration, audience binding and single refresh after reopening", async t => {
  const root = "https://proxy.example";
  let rotations = 0;
  const { login, reopen } = await setup(t, (url, init, auth) => {
    if (url.endsWith("litellm-cli-auth")) return json({
      contract_version:1, resource:root, issuer:root, token_endpoint:root + "/token",
      authorization_endpoint:root + "/authorize", registration_endpoint:root + "/register",
      code_challenge_methods_supported:["S256"],
    });
    if (url.endsWith("/register")) return json({...JSON.parse(init.body),client_id:"test"});
    assert.equal(url, root + "/token");
    assert.equal(auth.searchParams.get("resource"), root);
    const body = new URLSearchParams(init.body);
    assert.equal(body.get("resource"), root);
    if (body.get("grant_type") === "refresh_token") {
      rotations++;
      assert.equal(body.get("refresh_token"), "test-renewal");
      return json({access_token:"next",expires_in:3600,refresh_token:"next-renewal"});
    }
    return json({ access_token:"initial", refresh_token:"test-renewal", expires_in:1 });
  });
  const result = await login.signIn("litellm", {gateway:{endpoint:root + "/v1"}});
  assert.equal(result.models[0].id,"litellm:team/sample");
  const next = await reopen().refresh("litellm");
  assert.equal(next.models.length, 1);
  assert.equal((await reopen().refresh("litellm")).models.length, 1);
  assert.equal(rotations, 1);
});

test("Hugging Face requests inference access, and Vercel uses its configured public client", async t => {
  const previous = process.env.NULLWRIGHT_HF_CLIENT_ID;
  process.env.NULLWRIGHT_HF_CLIENT_ID = "app-under-test";
  t.after(() => { if (previous) process.env.NULLWRIGHT_HF_CLIENT_ID = previous; else delete process.env.NULLWRIGHT_HF_CLIENT_ID; });
  const {login} = await setup(t, (url, init, auth) => {
    if (url.endsWith("whoami-v2")) return json({name:"example"});
    if (url.includes("huggingface.co")) assert.equal(auth.searchParams.get("scope"),"openid profile inference-api");
    else assert.equal(auth.searchParams.get("redirect_uri"),"http://localhost:43193/callback");
    assert.equal(new URLSearchParams(init.body).has("client_secret"), false);
    return json({access_token:"test-only",token_type:"Bearer"});
  });
  assert.equal((await login.signIn("huggingface")).models[0].id, "huggingface:router:team/sample");
  assert.equal((await login.signIn("vercel",{clientId:"test-client"})).signedIn, true);
});

test("device and Access login use the vendor CLIs and isolate the Hugging Face profile", async t => {
  const { default: childProcess } = await import("node:child_process");
  const { syncBuiltinESMExports } = await import("node:module");
  const { PassThrough } = await import("node:stream");
  const previous = process.env.NULLWRIGHT_HF_CLIENT_ID;
  delete process.env.NULLWRIGHT_HF_CLIENT_ID;
  let home, code, opened;
  const stub = t.mock.method(childProcess, "execFile", (bin, args, opts, done) => {
    const stdout = new PassThrough();
    if (bin === "hf") {
      assert.equal(opts.env.HF_TOKEN, undefined);
      assert.equal(opts.env.HF_HOME, opts.cwd);
      if (args[1] === "login") {
        assert.deepEqual(args, ["auth","login","--format","agent","--force"]);
        home = opts.cwd;
        queueMicrotask(() => {
          stdout.write("Ask the user to open https://huggingface.co/activate in a browser ");
          stdout.write("and enter the code ABCD-1234. Waiting for authorization...");
          done(null, "");
        });
      } else {
        assert.deepEqual(args, ["auth","token"]);
        assert.equal(opts.cwd, home);
        done(null, "hf-example-value");
      }
    } else {
      assert.equal(bin, "cloudflared");
      assert.deepEqual(args, ["access","login","--no-verbose","--app","https://gateway.example"]);
      done(null, "sample.access.test");
    }
    return { stdout };
  });
  syncBuiltinESMExports();
  t.after(() => {
    stub.mock.restore();
    syncBuiltinESMExports();
    if (previous !== undefined) process.env.NULLWRIGHT_HF_CLIENT_ID = previous;
  });
  const { current } = await setup(t, (url, init) => {
    assert.ok(url.endsWith("whoami-v2"));
    assert.equal(init.headers.Authorization, "Bearer hf-example-value");
    return json({name:"example"});
  });
  const login = providerLogin(current, async url => { opened = url; }, value => { code = value; });
  const hf = await login.signIn("huggingface");
  assert.equal(code, "ABCD-1234");
  assert.equal(opened, "https://huggingface.co/activate");
  assert.equal(hf.models[0].id, "huggingface:router:team/sample");
  await assert.rejects(readFile(home), { code: "ENOENT" });
  const cf = await login.signIn("cloudflare", {
    gateway: { endpoint: "https://gateway.example/compat", modelIds: ["team/sample"] },
  });
  assert.equal(cf.models[0].id, "cloudflare:team/sample");
  assert.equal(stub.mock.callCount(), 3);
});

test("dedicated Hugging Face approval, idle scaling, wake, pause, resume and delete follow provider state", async t => {
  const previous = process.env.NULLWRIGHT_HF_CLIENT_ID;
  process.env.NULLWRIGHT_HF_CLIENT_ID = "app-under-test";
  t.after(() => { if (previous) process.env.NULLWRIGHT_HF_CLIENT_ID = previous; else delete process.env.NULLWRIGHT_HF_CLIENT_ID; });
  const root = "https://api.endpoints.huggingface.cloud/v2";
  const hub = "https://endpoints.huggingface.co/api/v1/catalog";
  const host = "https://sample.endpoints.huggingface.cloud";
  const repo = "example/chat";
  const scaling = { minReplica:0, maxReplica:1, scaleToZeroTimeout:15 };
  let ep, price = 0.8, requests = 0;
  const writes = [];
  const { login, current, reopen } = await setup(t, (url, init, auth) => {
    if (url.endsWith("/oauth/token")) {
      assert.ok(auth.searchParams.get("scope").split(" ").includes("write-endpoints"));
      return json({ access_token:"hf-sample", scope:"openid profile inference-api write-endpoints" });
    }
    if (url.startsWith(hub + "/list?")) {
      assert.equal(init.headers.Authorization, undefined);
      return json({items:[{ repoId:repo, task:"text-generation", recipes:[
        { engineType:"vllm", revision:"a".repeat(40), publicId:"test-recipe", defaultInstance:"nvidia-l4-x1" },
      ]}]});
    }
    assert.equal(init.headers.Authorization, "Bearer hf-sample");
    if (url.endsWith("/whoami-v2")) return json({name:"alice"});
    if (url === root + "/compute/alice") return json({computes:[{
      instanceType:"nvidia-l4",instanceSize:"x1",pricePerHour:price,geoRegions:[{computeStatus:"available"}],
    }]});
    if (url.startsWith(root + "/endpoint/alice?")) return json({items:ep ? [ep] : []});
    if (url === host + "/v1/chat/completions") {
      requests++;
      assert.equal(init.headers["X-Scale-Up-Timeout"], "600");
      assert.equal(JSON.parse(init.body).model, "team/sample");
      return json({choices:[{message:{content:"Hello!"}}]});
    }
    if (init.method !== "GET") writes.push(init.method + " " + url);
    if (url === hub + "/recipe/test-recipe/deploy") {
      const { namespace, config } = JSON.parse(init.body);
      assert.equal(namespace,"alice");
      assert.equal(config.type,"private");
      assert.deepEqual(config.scaling,scaling);
      ep = { name:config.name, type:config.type, model:{repository:repo,task:"text-generation"},
        compute:{instanceType:"nvidia-l4",instanceSize:"x1",scaling:config.scaling},
        status:{createdAt:"2026-01-01T00:00:00Z", state:"pending",url:""} };
      return json({endpoint:ep});
    }
    const path = root + "/endpoint/alice/" + ep.name;
    if (url === path && init.method === "GET") return json(ep);
    if (url === path && init.method === "DELETE") { ep = undefined; return new Response(null, {status:204}); }
    if (url === path + "/pause") ep.status.state = "paused";
    else if (url === path + "/resume") {
      ep.status.state = "running";
      ep.compute.scaling = { minReplica:1,maxReplica:1 };
    } else if (url === path && init.method === "PUT") {
      ep.compute.scaling = JSON.parse(init.body).compute.scaling;
    } else assert.fail(url);
    return json(ep);
  });
  await login.signIn("huggingface", {manageEndpoints:true});
  const deploy = {kind:"deploy", namespace:"alice",repo};
  const yes = async () => true;
  const first = await current.hfDeployments(undefined,yes);
  assert.equal(first.namespace,"alice");
  await assert.rejects(current.hfDeployments({...deploy,namespace:"someone-else"},yes), /changed/);
  await assert.rejects(current.hfDeployments({...deploy,repo:"unknown/custom"},yes), /recipe/);
  await current.hfDeployments(deploy,async (_title,detail) => {
    assert.match(detail,/\$0\.80\/hour/);
    assert.match(detail,/15 idle minutes/);
    return false;
  });
  await assert.rejects(current.hfDeployments(deploy,async () => {price = 1;return true;}),/pricing changed/);
  assert.deepEqual(writes,[]);
  const next = await current.hfDeployments(deploy,yes);
  assert.equal(next.endpoints[0].state,"pending");
  assert.equal(next.connection.models.some(m=>m.source==="dedicated"),false);
  await assert.rejects(current.hfDeployments(deploy,yes),/already/);
  assert.equal(writes.length,1);
  ep.status.state = "scaledToZero"; ep.status.url = host;
  const store = reopen();
  const loaded = await store.refresh("huggingface");
  const model = loaded.models.find(m=>m.source==="dedicated");
  assert.equal(model.endpointState,"scaledToZero");
  assert.equal(requests,0);
  assert.doesNotMatch(JSON.stringify(loaded),/hf-sample|https:/);
  assert.equal(await store.chat(crypto.randomUUID(), model.id, [{role:"user",content:"hello"}], ""), "Hello!");
  assert.equal(requests,1);
  const manage = {name:ep.name, namespace:"alice",repo,created:ep.status.createdAt};
  const paused = await store.hfDeployments({...manage,kind:"pause"},yes);
  assert.equal(paused.connection.models.some(m=>m.source==="dedicated"),false);
  const resumed = await store.hfDeployments({...manage,kind:"resume"},yes);
  assert.equal(resumed.endpoints[0].configured,true);
  assert.deepEqual(ep.compute.scaling,{...scaling,schedule:[]});
  assert.equal((await store.hfDeployments({...manage,kind:"delete"},yes)).endpoints.length,0);
  assert.equal(writes.length,5);
});

test("Claude login can reopen its own pending browser link and drops it after cancellation", {
  skip: process.platform === "win32",
}, async t => {
  const dir = await mkdtemp(join(tmpdir(), "martyn-claude-login-"));
  const { writeFile } = await import("node:fs/promises");
  const old = process.env.PATH;
  t.after(async () => { process.env.PATH = old; await rm(dir, { recursive: true, force: true }); });
  await writeFile(join(dir, "claude"), `#!/usr/bin/env node
if (process.argv.slice(2).join(" ") !== "auth login --claudeai") process.exit(1);
console.log("https://claude.ai.example.com/oauth/authorize");
console.log("https://claude.ai/other");
console.error("Open https://claude.ai/oauth/authorize?test=1");
process.stdin.resume();
`, { mode: 0o755 });
  process.env.PATH = dir + ":" + old;
  let opened;
  const login = providerLogin({ refresh() { assert.fail("An unfinished login must not connect."); } },
    async url => { opened = url; }, () => {});
  await assert.rejects(login.reopenClaude(), /link/);
  const signing = assert.rejects(login.signIn("claude"), /cancelled/);
  try {
    for (let attempt = 0; !opened && attempt < 100; attempt++) {
      await new Promise(resolve => setTimeout(resolve, 20));
      await login.reopenClaude().catch(() => {});
    }
    assert.equal(opened, "https://claude.ai/oauth/authorize?test=1");
  } finally { login.cancel(); await signing; }
  await assert.rejects(login.reopenClaude(), /link/);
});
