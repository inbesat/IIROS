import "server-only";
import { z } from "zod";
import type { Investigation } from "../schemas/scan.ts";

/** Security teams and agencies that publish their own research. Sites where anyone can post are left out on purpose. */
const PUBLISHERS = ["socket.dev", "snyk.io", "cisa.gov", "microsoft.com", "datadoghq.com", "stepsecurity.io", "wiz.io",
  "aikido.dev", "sonatype.com", "jfrog.com", "safedep.io", "endorlabs.com", "semgrep.dev", "reversinglabs.com", "ox.security",
  "checkmarx.com", "paloaltonetworks.com", "sysdig.com", "trendmicro.com", "kaspersky.com", "elastic.co", "npmjs.com",
  "pypi.org", "openssf.org", "bleepingcomputer.com", "thehackernews.com"];
const CONCERN = /malware|malicious|compromis|supply.chain|backdoor|hijack|trojan|stealer|typosquat|infected|takeover/i;
const LIMIT = 3;

const page = z.object({ title: z.string(), url: z.string().max(2000), publishedDate: z.string().nullish() });
const escape = (text: string) => text.replace(/[.*+?^${}()|[\]\\/-]/g, "\\$&");

export function secureUrl(value: string): URL | null {
  const url = URL.canParse(value) ? new URL(value) : null;
  return url?.protocol === "https:" && !url.username && !url.password && !url.port ? url : null;
}
export const oneLine = (text: string, length: number) =>
  text.replace(/[\p{Cc}\p{Cf}<>]+/gu, " ").replace(/\s+/g, " ").trim().slice(0, length);

/** Search results are outside text. Only the title, date and address of a known publisher's report are kept. */
export function securityReports(data: unknown, name: string): Investigation["evidenceFor"] {
  const results = z.object({ results: z.array(z.unknown()) }).safeParse(data).data?.results ?? [];
  const word = `(?<![\\w@/.-])${escape(name)}(?![\\w/-]|\\.\\w)`;
  // A short name such as "next" is also an ordinary word, so the title has to say that it means the package.
  const named = new RegExp(name.length > 4 ? word :
    `["'\`]${escape(name)}["'\`]|${word} (?:npm |python |pypi )?(?:package|library)|(?:npm|pypi) package ${word}`, "i");
  const seen = new Set<string>();
  return results.flatMap(item => {
    const result = page.safeParse(item).data;
    const url = result && secureUrl(result.url);
    if (!url || !named.test(result.title) || !CONCERN.test(result.title)) return [];
    const publisher = PUBLISHERS.find(d => url.hostname === d || url.hostname.endsWith("." + d));
    if (!publisher || seen.has(publisher) || seen.size >= LIMIT) return [];
    seen.add(publisher);
    const date = /^\d{4}-\d{2}-\d{2}/.exec(result.publishedDate ?? "")?.[0];
    return [{ url: url.href, text: `${publisher}${date ? ", " + date : ""}: "${oneLine(result.title, 140)}". ` +
      "It names the package, not always this version. Unverified." }];
  });
}
