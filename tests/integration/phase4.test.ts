import test from "node:test";
import assert from "node:assert/strict";
import { setTimeout as delay } from "node:timers/promises";
import { POST } from "../../src/app/api/scan/route.ts";
import { alertDestination, createReviewStore } from "../../src/app/api/review.ts";
import { createScanHandler } from "../../src/lib/agent/orchestrator.ts";
import { explain } from "../../src/lib/agent/prompts.ts";
import { detection } from "../../src/lib/agent/detection.ts";
import { finding, scan, verdict } from "../../src/lib/agent/pipeline.ts";
import { createContext } from "../../src/lib/mcp/context.ts";
import { approved, plan } from "../../src/lib/mcp/routes.ts";
import { InvestigationResponse, ScanRequest, ScanTranscript, type DependencyRiskReport } from "../../src/lib/schemas/scan.ts";
import { packageKey, type AdvisoryCheck } from "../../src/lib/schemas/ports.ts";
import { dependency, fakeReads, npmPackage, ok, osv } from "../../fixtures/fake-reads.ts";
import { loadSample } from "../../samples/index.ts";

const request = (input: unknown, cookie = "") => new Request("http://localhost/api/scan", {
  method:"POST", headers:{"Content-Type":"application/json", cookie}, body:JSON.stringify(input),
});
const manifest = {inputType:"manifest_text", manifestFilename:"package.json",
  manifestContent: JSON.stringify({ dependencies: { demo: "1.2.3" } })} as const;
async function transcript(response: Response) {
  const events = ScanTranscript.parse((await response.text()).trim().split("\n\n").map(line => JSON.parse(line.slice(6))));
  const report = events.at(-2);
  const trace = events.at(-1);
  assert.ok(report?.type === "final_report" && trace?.type === "trace_ready");
  return { report:report.payload, trace:trace.payload };
}
const full: AdvisoryCheck = {advisories:[],coverage:"full",couldNotCheck:[]};
const partial: AdvisoryCheck = {advisories:[],coverage:"limited",couldNotCheck:["Advisory pages unavailable"]};

test("real preset and offline Axios cutoffs, scores, unknown evidence and sources", async t => {
  const fetch = t.mock.method(globalThis, "fetch", () => assert.fail("offline only"));
  assert.equal(ScanRequest.parse(detection.loadPreset("preset-live-repo")).inputType,"github_url");
  const res = await POST(request({inputType:"preset",presetId:"preset-axios-replay"}));
  assert.equal(res.headers.get("X-PhantomSBOM-Review"),"disabled");
  assert.equal(res.headers.get("set-cookie"),null);
  const { report, trace } = await transcript(res);
  assert.equal(fetch.mock.callCount(),0);
  assert.ok(trace.events.every(e => e.type === "phase_update"));
  assert.ok(report.isReplay && report.target.label.includes("REPLAY"));
  const [a,b] = report.packages;
  assert.deepEqual([a.currentVersion,a.takeoverRiskScore,a.verdict,a.behavioralSignals.length],
    ["1.14.1",100,"ORANGE_SUSPICIOUS_RELEASE",5]);
  assert.deepEqual([b.currentVersion,b.takeoverRiskScore,b.verdict],["0.30.4",55,"GREY_INCOMPLETE"]);
  assert.deepEqual(b.behavioralSignals.map(s => s.signalId),["NEW_YOUNG_DEPENDENCY","NEW_INSTALL_SCRIPT"]);
  assert.ok(b.couldNotCheck.some(m => m.startsWith("LOST_TRUSTED_PUBLISHING:")));
  assert.ok(a.checksRun.includes("REPLAY cutoff 2026-03-31T00:22:00Z"));
  assert.ok(b.checksRun.includes("REPLAY cutoff 2026-03-31T01:01:00Z"));
  for (const p of [a,b]) {
    assert.ok(p.checksRun.some(m=>m.startsWith("contemporary")));
    assert.ok(p.checksRun.some(m=>m.startsWith("reconstruction")));
    assert.equal(p.investigation,undefined);
    assert.deepEqual(p.vulnerabilities,[]);
  }
});

test("advisories take priority, essential gaps override threshold, other gaps remain limited", async () => {
  const fake = fakeReads({}, {advisories:()=>ok({vulns:[osv("GHSA-test-test-test")]})});
  const d = dependency("demo","1.2.3");
  const match = (await detection.checkAdvisories([d],fake.ctx))[packageKey(d)];
  const decide = (check: AdvisoryCheck|null, missingChecks: string[], score=40, v: string|null="1.2.3") =>
    verdict(v,check,{signals:[],score,missingChecks},detection.isSuspicious);
  for (const id of ["LOST_TRUSTED_PUBLISHING","NEW_YOUNG_DEPENDENCY","NEW_INSTALL_SCRIPT"]) {
    const gap = [id + ": unavailable"];
    assert.equal(decide({...match,coverage:"limited"},gap),"RED_KNOWN_ADVISORY");
    assert.equal(decide(full,gap),"GREY_INCOMPLETE");
  }
  assert.equal(decide(full,[],0,null),"GREY_INCOMPLETE");
  assert.equal(decide(partial,[]),"GREY_INCOMPLETE");
  assert.equal(decide(full,["NO_MATCHING_SOURCE: partial listing"]),"ORANGE_SUSPICIOUS_RELEASE");
  assert.equal(decide(null,[],39),"GREEN_NO_SIGNALS");
  const replay = detection.loadPreset("preset-axios-replay");
  assert.ok(replay.inputType==="replay");
  const evidence = replay.cases[0].evidence;
  assert.equal(finding(detection,evidence,full,[]).remediation.action,"REVIEW_PREVIOUS");
  const p = finding(detection,evidence,partial,[]);
  assert.equal(p.remediation.action,"AUDIT_BEFORE_MERGE");
  assert.equal(p.remediation.recommendedVersion,null);
  assert.ok(p.couldNotCheck.includes(partial.couldNotCheck[0]));
});

test("real parser, advisory, registry and remediation ports consume only injected P2 fake reads", async () => {
  const fake = fakeReads({"npm registry:demo":npmPackage("demo",[
    ["1.2.1","2025-01-01T00:00:00Z"],["1.2.2","2025-01-02T00:00:00Z"],["1.2.3","2025-01-04T00:00:00Z"],
  ])},{advisories:()=>ok({vulns:[osv("GHSA-test-test-test")]})});
  const scope = createContext(fake.ctx.signal,()=>{},false);
  try {
    const report = await scan(manifest,{...scope,ctx:fake.ctx},detection);
    assert.equal(report.summary.knownAdvisoryPackages,1);
    assert.equal(report.packages[0].remediation.recommendedVersion,"1.2.4");
    assert.deepEqual(fake.reads,["npm registry:demo"]);
    assert.ok(fake.calls.some(c=>c.goal==="advisories"));
  } finally {await scope.close();}
});

test("Python filter uses pip on GitHub and PyPI on OSV and rejects incompatible schemas", () => {
  const d = dependency("requests","2.32.3",{ecosystem:"PyPI"});
  for (const filter of ["malware","reviewed"] as const) {
    const p = plan({goal:"advisories",dependency:d,filter});
    assert.equal(p.args.query?.ecosystem,"pip");
    const schema = (value:string) => ({count:1,provider:"github",method:"GET",path:"/advisories",
      auth:"ready",route:"github:get:/advisories",body:[],params:["ecosystem","affects","type"].map(name=>({
        name,location:"query",required:false,values:name==="ecosystem"?[value]:undefined,
      }))});
    assert.ok(approved(p,schema("pip")));
    assert.ok(!approved(p,schema("pypi")));
  }
  assert.deepEqual(plan({goal:"advisories",dependency:d}).args.body?.package,{ecosystem:"PyPI",name:"requests"});
});

test("oversized records, budget exhaustion and unexamined releases remain explicit", async () => {
  const post = createScanHandler({ detection,
    open:()=>({async call(){return {count:0};},async close(){}}),
    get:async()=>new Response("{}",{headers:{"Content-Type":"application/json","Content-Length":String(48*1048576+1)}}),
  });
  const {report}=await transcript(await post(request(manifest)));
  assert.ok(report.incompleteReasons.includes("Metadata exceeds 48 MiB"));
  assert.equal(report.packages[0].verdict,"GREY_INCOMPLETE");
  const bulk = createScanHandler({detection, budget:{remaining:300}, get: async () => new Response("", { status: 404 }), open:()=>({async call(name) {
    return name==="search" ? {count:1,provider:"osv",method:"POST",path:"/v1/query",auth:"public",
      route:"osv:post:/v1/query",body:["package","version"],params:[]} : {status:200,body:{},truncated:false};
  },async close(){}})});
  const dependencies=Object.fromEntries(Array.from({length:90},(_,i)=>["d"+i,"1.0.0"]));
  const large=await transcript(await bulk(request({...manifest,manifestContent:JSON.stringify({dependencies})})));
  // Grouped answers are unusable here, so only 30 calls run, one of them a discovery. 270 of 300 attempts stay reserved for release reviews.
  assert.equal(large.trace.summaryMetrics.executeCalls,29);
  assert.equal(large.report.target.notChecked,90);
  assert.ok(large.report.incompleteReasons.some(r=>r.includes("budget")));
});

function sessionStore() {
  let clock = 0;
  let destination = "test-channel";
  const sent: string[] = [];
  const calls: string[] = [];
  const hang={next:false};
  const base="https://github.com/team/demo";
  const store = createReviewStore({enabled:true,time:()=>clock,destination:()=>destination,
    async fakeSender(message) {sent.push(message);},
    open:()=>({async call(name,code,signal) {
      calls.push(name);
      if (hang.next) {
        hang.next=false;
        await new Promise((_,reject)=>signal.addEventListener("abort",()=>reject(Error())));
      }
      const goal=/\{repo\}\/(\w+)/.exec(code)?.[1];
      const path="/repos/{owner}/{repo}"+(goal?"/"+goal:"");
      if(name==="search") return {count:1,provider:"github",route:"github:get:"+path,method:"GET",
        path,auth:"ready",params:["owner","repo","per_page"].map(n=>({name:n,location:n==="per_page"?"query":"path",
          required:n!=="per_page"})),body:[]};
      if(!goal) return {status:200,truncated:false,body:{full_name:"team/demo",archived:false}};
      if(code.includes('"per_page":10')) return {status:422,body:null,truncated:false};
      return {status:200,truncated:false,body:goal==="issues"?
        [{title:"malware 1.0.0",html_url:"https://example.invalid/issues/8"},
          {title:"compromise 1.0.0",html_url:base+"/issues/8"}]:
        [{tag_name:"v1.0.0",html_url:base+"/releases/tag/v1.0.0"}]};
    },async close(){}}),
  });
  const data = loadSample("complete").report;
  data.packages=Array.from({length:6},(_,i)=>({...data.packages[0],name:"@everyone"+i,
    repoMetadata:{...data.packages[0].repoMetadata,repoUrl:base}}));
  data.target.totalDependenciesScanned=data.summary.noSignalPackages=6;
  const selection=(i=0)=>({scanId:data.scanId,packageKey:packageKey(dependency(data.packages[i].name,"1.0.0"))});
  const handler=createScanHandler({reviews:store,async run(){return data;}});
  return {store,handler,calls,hang,sent,data,selection,advance(ms:number){clock+=ms;},change(){destination="new-channel";}};
}
async function complete(handler:ReturnType<typeof createScanHandler>) {
  const response=await handler(request(manifest));
  const cookie=response.headers.get("set-cookie")!.split(";")[0];
  await transcript(response);
  return cookie;
}

test("investigations require a completed session, use only current GitHub URLs and preserve verdicts",async()=>{
  const {store,handler,calls,data,selection,advance}=sessionStore();
  const original=structuredClone(data);
  assert.equal((await store.review(request(selection()))).status,410);
  const cookie=await complete(handler);
  assert.equal((await store.review(request(selection(),"phantomsbom_session=other"))).status,410);
  const review=()=>store.review(request(selection(),cookie));
  const [a,b]=await Promise.all([review(),review()]);
  const result=InvestigationResponse.parse(await a.json());
  assert.deepEqual(await b.json(),result);
  // Two lists that each need a corrected retry, then the repository record. This is the full allowance.
  assert.equal(calls.length,8);
  assert.equal(result.events.filter(e=>e.type==="mcp_execute").length,5);
  assert.deepEqual(result.investigation.issueLeads?.map(e=>e.url),["https://github.com/team/demo/issues/8"]);
  assert.deepEqual(result.investigation.evidenceFor, []);
  assert.equal(result.investigation.evidenceAgainst.length,1);
  assert.equal(result.investigation.repositoryContext?.length,1);
  for(let i=1;i<5;i++) assert.equal((await store.review(request(selection(i),cookie))).status,200);
  assert.equal((await store.review(request(selection(5),cookie))).status,429);
  assert.deepEqual(data,original);
  advance(900001);
  assert.equal((await review()).status,410);
});

test("preview expiry, destination changes, tampering, cross-session approval and duplicate races",async()=>{
  const {store,handler,selection,advance,sent,change}=sessionStore();
  const cookie=await complete(handler);
  const preview=async()=> (await store.discord(request({action:"preview",...selection()},cookie))).json();
  const approve=(previewId:string,session=cookie)=>store.discord(request({action:"approve",previewId},session));
  const first=await preview();
  assert.ok(!first.message.includes("@"));
  advance(120001);
  assert.equal((await approve(first.previewId)).status,410);
  const changed=await preview();
  change();
  assert.equal((await approve(changed.previewId)).status,409);
  const current=await preview();
  assert.equal((await approve(current.previewId,"phantomsbom_session=other")).status,410);
  assert.equal((await store.discord(request({action:"approve",previewId:current.previewId,message:"other"},cookie))).status,400);
  assert.equal(sent.length,0);
  const approvals=await Promise.all([approve(current.previewId),approve(current.previewId)]);
  assert.deepEqual(approvals.map(r=>r.status).sort(),[200,410]);
  assert.deepEqual(sent,[current.message]);
});

test("a preview names the verdict in the same words as the report", async () => {
  const store = createReviewStore({ enabled: true, destination: () => "test-channel" });
  const report = loadSample("mixed").report;
  store.save("test", report, 5);
  const wording = { RED_KNOWN_ADVISORY: "Known advisory", ORANGE_SUSPICIOUS_RELEASE: "Suspicious release" };
  for (const [verdict, words] of Object.entries(wording)) {
    const p = report.packages.find(p => p.verdict === verdict)!;
    const response = await store.discord(request({ action: "preview", scanId: report.scanId,
      packageKey: packageKey({ ...p, version: p.currentVersion }) }, "phantomsbom_session=test"));
    const { message } = await response.json();
    assert.equal(message, "IIROS review · npm " + p.name + " " + p.currentVersion + " · " + words);
  }
});

test("no replay state, no production delivery adapter, unavailable storage is visible",async()=>{
  const store=createReviewStore({enabled:true,destination:()=>"test"});
  const data:DependencyRiskReport=loadSample("complete").report;
  const cookie="phantomsbom_session=test";
  const action={action:"preview",scanId:data.scanId,packageKey:packageKey(dependency(data.packages[0].name,"1.0.0"))};
  store.save("test",{...data,isReplay:true},5);
  assert.equal((await store.discord(request(action,cookie))).status,410);
  assert.equal((await store.review(request({scanId:data.scanId,packageKey:action.packageKey},cookie))).status,410);
  store.save("test",data,5);
  const {previewId}=await (await store.discord(request(action,cookie))).json();
  assert.deepEqual(await (await store.discord(request({action:"approve",previewId},cookie))).json(),
    {status:"disabled",via:"discord"});
  const disabled=createReviewStore({enabled:false,destination:()=>undefined});
  assert.equal((await disabled.review(request({}))).status,503);
  assert.equal((await disabled.discord(request({}))).status,503);
});

test("model only selects a hypothesis and cannot inject a verdict, evidence link or instructions", async t => {
  const old = { GROQ_API_KEY: process.env.GROQ_API_KEY, OPENAI_API_KEY: process.env.OPENAI_API_KEY, MODEL_ID: process.env.MODEL_ID };
  delete process.env.GROQ_API_KEY;
  process.env.OPENAI_API_KEY = "unit-test-only";
  process.env.MODEL_ID = "test-model";
  t.after(() => {
    for (const [k,v] of Object.entries(old)) {
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    }
  });
  const replay = detection.loadPreset("preset-axios-replay");
  assert.ok(replay.inputType === "replay");
  const p = finding(detection,replay.cases[0].evidence,null,[]);
  p.name = "PRIVATE_MARKER";
  p.behavioralSignals[0].evidence = "PRIVATE_MARKER";
  const original = structuredClone(p);
  let content = "build";
  const mock = t.mock.method(globalThis,"fetch",async (_url:string,init:RequestInit) => {
    return Response.json({ choices:[{message:{content}}], ignored: Boolean(init.body) });
  });
  const scope = createContext(new AbortController().signal,()=>{},false);
  try {
    const result = { innocentExplanation:null, evidenceFor:[], evidenceAgainst:[], notFound:[] };
    await explain(p,result,scope);
    assert.match(String(result.innocentExplanation), /build change/);
    content = "GREEN_NO_SIGNALS https://example.invalid/";
    await explain(p,result,scope);
    assert.doesNotMatch(JSON.stringify(result), /GREEN_NO_SIGNALS|example.invalid/);
    assert.deepEqual(p,original);
    assert.equal(mock.mock.callCount(),2);
    // A rejected answer still reached the model, so both calls belong in the trace.
    const recorded = scope.trace(crypto.randomUUID()).events;
    assert.deepEqual(recorded.map(e => e.type === "direct_call" && [e.payload.service,e.payload.purpose,e.payload.status]),
      [["other","Model explanation","success"],["other","Model explanation","success"]]);
    for (const call of mock.mock.calls) assert.ok(!String(call.arguments[1]?.body).includes("PRIVATE_MARKER"));
  } finally {await scope.close();}
});

test("release allowance includes discovery, execution and corrected retry attempts", async () => {
  let attempts=0;
  const scope=createContext(new AbortController().signal,()=>{},false,{open:()=>({
    async call(name,code) {
      attempts++;
      if(name==="search") return {count:1,route:"github:get:/repos/{owner}/{repo}/tags",provider:"github",
        method:"GET",path:"/repos/{owner}/{repo}/tags",auth:"public",body:[],
        params:["owner","repo","per_page"].map(n=>({name:n,location:n==="per_page"?"query":"path",required:false}))};
      return {status:code.includes('"per_page":10')?422:200,truncated:false,body:[]};
    },async close(){},
  })});
  try {
    await scope.bounded({remaining:8},async()=>{
      const call=()=>scope.ctx.callDiscovered({goal:"tags",owner:"team",repo:"demo"});
      for(let i=0;i<3;i++) assert.ok((await call()).ok);
      const last=await call();
      assert.ok(!last.ok && last.reason==="budget");
      assert.equal(attempts,8);
    });
  } finally {await scope.close();}
});

const osvSession = (wait = 0) => ({ async call(name: "search" | "execute", code: string) {
  if (wait) await delay(wait);
  return name === "search" ? {count:1,provider:"osv",method:"POST",path:"/v1/query",auth:"public",
    route:"osv:post:/v1/query",body:["package","version"],params:[]} :
    code.includes("Promise.all") ? Array.from({ length: code.split('"route_id"').length - 1 },
      () => ({status:200,body:{},truncated:false,rawBytes:2})) : {status:200,body:{},truncated:false};
}, async close() {} });
const many = (count: number) => ({ ...manifest, manifestContent: JSON.stringify({ dependencies:
  Object.fromEntries(Array.from({ length: count }, (_, i) => ["d" + i, "1.0.2"])) }) });
const npmReads = async (url: unknown) => Response.json(npmPackage(decodeURIComponent(String(url).split("/")[3]), [
  ["1.0.0","2025-01-01T00:00:00Z"],["1.0.1","2025-02-01T00:00:00Z"],["1.0.2","2025-03-01T00:00:00Z"]]));

test("a large manifest gets every advisory lookup and leaves attempts for release reviews", async () => {
  const post = createScanHandler({ detection, open: () => osvSession(), get: npmReads as typeof fetch });
  const { report, trace } = await transcript(await post(request(many(90))));
  assert.equal(report.target.deepInspectedCount, 90);
  assert.equal(report.target.notChecked, 0);
  assert.equal(report.target.coverage!.advisoryCompleted, 90);
  assert.equal(report.packages.filter(p => p.verdict === "GREEN_NO_SIGNALS").length, 90);
  assert.deepEqual(report.packages.at(-1)!.couldNotCheck.filter(c => c.startsWith("Advisory")), []);
  assert.equal(trace.summaryMetrics.executeCalls, 5);
  assert.ok(trace.events.filter(e => e.type !== "phase_update").length <= 400);
});

test("releases are compared six at a time, direct dependencies first", async () => {
  let open = 0, most = 0;
  const order: string[] = [];
  const get = (async (url: unknown) => {
    order.push(decodeURIComponent(String(url).split("/")[3]));
    most = Math.max(most, ++open);
    await delay(5);
    open--;
    return npmReads(url);
  }) as typeof fetch;
  const names = Array.from({ length: 12 }, (_, i) => "d" + i);
  const packages = { "": { dependencies: { d11: "1.0.2" } }, ...Object.fromEntries(names.map(n => ["node_modules/" + n, { version: "1.0.2" }])) };
  const post = createScanHandler({ detection, open: () => osvSession(), get });
  const { report } = await transcript(await post(request({ inputType: "manifest_text", manifestFilename: "package-lock.json",
    manifestContent: JSON.stringify({ lockfileVersion: 3, packages }), options: { maxForensicPackages: 6 } })));
  assert.equal(most, 6);
  assert.equal(order[0], "d11");
  assert.equal(order.length, 6);
  assert.deepEqual(report.packages.map(p => p.name), ["d11", ...names.slice(0, 11)]);
  assert.equal(report.packages[0].checksRun.includes("Release comparison"), true);
});

test("a slow provider ends in a partial report before the scan deadline", async () => {
  const post = createScanHandler({ detection, timeoutMs: 1200, open: () => osvSession(350), get: npmReads as typeof fetch });
  const { report } = await transcript(await post(request(many(90))));
  assert.ok(report.incompleteReasons.includes("Scan time budget exhausted"));
  assert.ok(report.summary.incompletePackages > 0);
});

test("missing provider access is reported without counting calls that never ran", async t => {
  const old = process.env.PRODUCK_API_KEY;
  delete process.env.PRODUCK_API_KEY;
  t.after(() => { if (old !== undefined) process.env.PRODUCK_API_KEY = old; });
  let reads = 0;
  const post = createScanHandler({ detection, get: (async (url: unknown) => { reads++; return npmReads(url); }) as typeof fetch });
  const { report, trace } = await transcript(await post(request(many(3))));
  assert.equal(reads, 3);
  assert.equal(trace.events.filter(e => e.type === "direct_call").length, 3);
  assert.deepEqual([trace.summaryMetrics.searchCalls, trace.summaryMetrics.executeCalls], [0, 0]);
  assert.deepEqual(report.produckTelemetry.servicesDynamicallyUsed, []);
  assert.deepEqual(report.produckTelemetry.directServicesUsed, ["npm registry"]);
  assert.ok(report.incompleteReasons.includes("Produck credentials unavailable"));
  assert.equal(report.target.deepInspectedCount, 3);
  assert.equal(report.summary.incompletePackages, 3);
  assert.ok(report.packages.every(p => !p.checksRun.includes("Advisories") && p.checksRun.includes("Release comparison")));
  const phases = trace.events.flatMap(e => e.type === "phase_update" ? [e.payload] : []);
  const last = (stage: number) => phases.filter(p => p.stage === stage).at(-1)!;
  assert.deepEqual([last(1).status, last(1).detail], ["warning", "Produck unavailable. Discovery skipped"]);
  assert.deepEqual([last(2).status, last(2).detail], ["warning", "Advisory checks completed for 0 of 3 entries"]);
  assert.deepEqual([last(3).status, last(3).detail], ["completed", "Release reviews completed for 3 of 3 entries"]);
});

test("a release whose record could not be read is not counted as inspected", async () => {
  const post = createScanHandler({ detection, open: () => osvSession(),
    get: async () => new Response("", { status: 503 }) });
  const { report } = await transcript(await post(request(many(2))));
  assert.deepEqual([report.target.deepInspectedCount, report.target.notChecked], [0, 2]);
  assert.ok(report.incompleteReasons.includes("Entries without deep review: 2"));
});

test("empty input is a complete result, skipped entries are not", async () => {
  const post = createScanHandler({ detection });
  const empty = await transcript(await post(request({ ...manifest, manifestContent: "{}" })));
  assert.deepEqual(empty.report.incompleteReasons, []);
  assert.match(empty.report.summary.brief, /No supported dependencies found/);
  const skipped = await transcript(await post(request({ ...manifest,
    manifestContent: JSON.stringify({ dependencies: { local: "file:../local" } }) })));
  assert.deepEqual(skipped.report.incompleteReasons, ["unsupported entries: 1"]);
});

test("an unreadable manifest ends with a fixed, useful message", async () => {
  const post = createScanHandler({ detection, get: async () => new Response("", { status: 404 }) });
  const fatal = async (input: unknown) => {
    const body = await (await post(request(input))).text();
    return JSON.parse(body.trim().split("\n\n").at(-1)!.slice(6));
  };
  assert.deepEqual(await fatal({ ...manifest, manifestContent: "PRIVATE_MARKER {" }),
    { type: "error", payload: { message: "The manifest could not be read.", recoverable: false } });
  assert.deepEqual(await fatal({ inputType: "github_url", githubUrl: "https://github.com/team/demo" }),
    { type: "error", payload: { message: "No supported manifest could be read from this repository.", recoverable: false } });
});

test("the live preset scans surikov/webaudiofont and names it in the report", async () => {
  const urls: string[] = [];
  const post = createScanHandler({ detection, open: () => osvSession(), get: (async (url: unknown) => {
    urls.push(String(url));
    return String(url).endsWith("/package-lock.json") ? new Response('{"lockfileVersion":3,"packages":{}}',
      { headers: { "Content-Type": "text/plain" } }) : new Response("", { status: 404 });
  }) as typeof fetch });
  const { report } = await transcript(await post(request({ inputType: "preset", presetId: "preset-live-repo" })));
  assert.equal(report.target.label, "github.com/surikov/webaudiofont");
  assert.ok(urls.every(u =>
    u.startsWith("https://raw.githubusercontent.com/surikov/webaudiofont/HEAD/") ||
    u.startsWith("https://api.github.com/repos/surikov/webaudiofont")));
});

test("an interrupted investigation can be repeated without a new slot or a new allowance", async () => {
  const { store, handler, calls, hang, selection } = sessionStore();
  const cookie = await complete(handler);
  const stop = new AbortController();
  hang.next = true;
  const first = store.review(new Request("http://localhost/api/investigate", { method: "POST", signal: stop.signal,
    headers: { "Content-Type": "application/json", cookie }, body: JSON.stringify(selection()) }));
  while (!calls.length) await delay(1);
  stop.abort();
  assert.equal((await first).status, 503);
  const again = await store.review(request(selection(), cookie));
  assert.equal(again.status, 200);
  assert.ok(calls.length <= 10);
  for (let i = 1; i < 5; i++) assert.equal((await store.review(request(selection(i), cookie))).status, 200);
  assert.equal((await store.review(request(selection(5), cookie))).status, 429);
});

test("a second preview cannot repeat an accepted alert", async () => {
  const { store, handler, selection, sent } = sessionStore();
  const cookie = await complete(handler);
  const preview = async (i = 0) =>
    (await (await store.discord(request({ action: "preview", ...selection(i) }, cookie))).json()).previewId;
  const approve = (previewId: string) => store.discord(request({ action: "approve", previewId }, cookie));
  const [a, b, other] = [await preview(), await preview(), await preview(1)];
  assert.deepEqual((await Promise.all([approve(a), approve(b)])).map(r => r.status).sort(), [200, 409]);
  assert.equal((await approve(await preview())).status, 409);
  assert.equal((await approve(other)).status, 200);
  assert.equal(sent.length, 2);
});

test("previews require the explicit switch and never select a webhook", () => {
  const DISCORD_WEBHOOK_URL = "https://example.invalid/hook";
  assert.equal(alertDestination({ DISCORD_WEBHOOK_URL }), undefined);
  assert.equal(alertDestination({ DISCORD_WEBHOOK_URL, ALERTS_ENABLED: "false" }), undefined);
  assert.equal(alertDestination({ DISCORD_WEBHOOK_URL, ALERTS_ENABLED: "true" }), "preview-only");
  assert.equal(alertDestination({ ALERTS_ENABLED: "true" }), "preview-only");
});

test("review responses never carry a configured secret", async t => {
  const old = process.env.PRODUCK_API_KEY;
  process.env.PRODUCK_API_KEY = "SECRETMARKER";
  t.after(() => { if (old === undefined) delete process.env.PRODUCK_API_KEY; else process.env.PRODUCK_API_KEY = old; });
  const { store, data, selection } = sessionStore();
  data.packages[0].name = "SECRETMARKER";
  store.save("test", data, 5);
  const response = await store.discord(request({ action: "preview", ...selection() }, "phantomsbom_session=test"));
  assert.equal(response.status, 503);
  assert.ok(!(await response.text()).includes("SECRETMARKER"));
});

test("browser requests pass when Next rewrites the URL host, other origins do not", async () => {
  const { store, handler, selection } = sessionStore();
  const cookie = await complete(handler);
  const send = (origin: string) => store.review(new Request("http://localhost:3000/api/investigate", {
    method: "POST", body: JSON.stringify(selection()),
    headers: { "Content-Type": "application/json", cookie, host: "review.example:3000", origin },
  }));
  assert.equal((await send("http://review.example:3000")).status, 200);
  for (const origin of ["https://evil.invalid", "http://localhost:3000", "null"])
    assert.equal((await send(origin)).status, 400, origin);
});

test("the session cookie is Secure when the page was served over HTTPS", () => {
  const { store } = sessionStore();
  const cookie = (origin: string) => {
    const headers = new Headers();
    store.begin(new Request("http://localhost/api/scan", { headers: { origin } }), headers);
    return headers.get("set-cookie")!;
  };
  assert.match(cookie("https://review.example"), /; Secure/);
  assert.doesNotMatch(cookie("http://review.example"), /Secure/);
});

test("synthetic manifests reconcile coverage, bounded calls and partial outcomes", async () => {
  for (const size of [0, 1, 10, 50, 100, 500, 510]) {
    const start = performance.now();
    const post = createScanHandler({ detection, open: () => osvSession(), get: npmReads as typeof fetch });
    const { report, trace } = await transcript(await post(request(many(size))));
    const coverage = report.target.coverage!;
    assert.equal(coverage.discovered, size);
    assert.equal(coverage.truncated, Math.max(0, size - 500));
    assert.equal(report.packages.length, Math.min(500, size));
    assert.equal(report.target.deepInspectedCount, Math.min(size, 150));
    assert.equal(coverage.advisoryCompleted, Math.min(size, 500));
    const activity = trace.summaryMetrics.activity!;
    assert.ok(activity.direct + activity.mediated <= 400);
    console.log("Synthetic", size, coverage.advisoryCompleted, report.target.deepInspectedCount,
      report.summary.incompletePackages, Math.round(performance.now() - start));
  }
});
