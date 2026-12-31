// Run against your own local PhantomSBOM server. Never install the example.
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { writeFile } from "node:fs/promises";
import { z } from "zod";

const port = z.coerce.number().int().min(1).max(65535).parse(process.env.PORT ?? 3000);
const endpoint = new URL("http://127.0.0.1:" + port + "/api/mcp");
const client = new Client({ name: "phantomsbom-demo", version: "1.0" });
const password = process.env.DEMO_PASSWORD;
const headers = password ? { Authorization: "Basic " + Buffer.from("demo:" + password).toString("base64") } : {};
const request = process.argv.includes("--manifest")
  ? { name: "check_manifest", arguments: { filename: "requirements.txt", content: 'requests>=2; os_name=="posix"' } }
  : { name: "check_package", arguments: { ecosystem: "npm", name: "lodash", version: "4.17.20" } };

try {
  await client.connect(new StreamableHTTPClientTransport(endpoint, { requestInit: { headers, redirect: "error" } }));
  const { tools } = await client.listTools();
  if (!tools.some(t => t.name === request.name && t.annotations?.readOnlyHint)) throw Error();
  const result = await client.callTool(request, undefined, { timeout: 75000 });
  if (result.isError || !result.structuredContent) throw Error();
  const output = JSON.stringify({ request, structuredContent: result.structuredContent }, null, 2) + "\n";
  if (/[\w.%+-]+@[\w.-]+\.[a-z]{2,}|authorization:|bearer\s/i.test(output)) throw Error();
  if (process.argv.includes("--save")) {
    const file = request.name === "check_package" ? "latest-mcp-example.json" : "latest-mcp-manifest.json";
    await writeFile(new URL(file, import.meta.url), output, { flag: "wx" });
  }
  process.stdout.write(output);
} catch {
  console.error("Demo failed. Check the local port, authentication and scan limits. --save never replaces a capture.");
  process.exitCode = 1;
} finally {
  await client.close();
}
