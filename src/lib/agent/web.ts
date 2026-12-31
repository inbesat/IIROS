import "server-only";
import { z } from "zod";
import type { WebReport } from "../schemas/scan.ts";

/** Security teams and agencies that publish their own research. Sites where anyone can post are left out on purpose. */
const PUBLISHERS = ["socket.dev", "snyk.io", "cisa.gov", "microsoft.com", "datadoghq.com", "stepsecurity.io", "wiz.io",
  "aikido.dev", "sonatype.com", "jfrog.com", "safedep.io", "endorlabs.com", "semgrep.dev", "reversinglabs.com", "ox.security",
  "checkmarx.com", "paloaltonetworks.com", "sysdig.com", "trendmicro.com", "kaspersky.com", "elastic.co", "npmjs.com",
  "pypi.org", "openssf.org", "bleepingcomputer.com", "thehackernews.com"];
const SECURITY = /malware|malicious|compromis|supply.chain|backdoor|hijack|trojan|stealer|typosquat|infected|takeover|security|vulnerabilit|false positive/i;
const REASSURING = /\b(?:no (?:evidence of |signs? of )?(?:malware|compromise|backdoor|malicious|security issues?)|not (?:affected|compromised|malicious|vulnerable)|unaffected|false (?:alarm|positive)|free of malware|malware[- ]free)\b/i;
const LIMIT = 3;

const page = z.object({ title: z.string(), url: z.string().max(2000), publishedDate: z.string().nullish() });
const escape = (text: string) => text.replace(/[.*+?^${}()|[\]\\/-]/g, "\\$&");

export function secureUrl(value: string): URL | null {
  if (/[\p{Cc}\p{Cf}\s\\]/u.test(value) || value.length > 2000) return null;
  const url = URL.canParse(value) ? new URL(value) : null;
  return url?.protocol === "https:" && !url.username && !url.password && !url.port ? url : null;
}
export const oneLine = (text: string, length: number) =>
  text.replace(/[\p{Cc}\p{Cf}<>]+/gu, " ").replace(/\s+/g, " ").trim().slice(0, length);

// A mention is never proof of impact. Only classify a version next to the package name.
function mention(title: string, word: string, exact?: string | null): WebReport["scope"] {
  const versions = [...title.matchAll(new RegExp(word +
    String.raw`(?:@|\s+(?:version\s+)?)v?(\d+(?:\.\d+)+(?:[-+!][\w.-]+)?)(?![\w+!-]|\.\w)`, "gi"))];
  if (versions.some(match => match[1] === exact)) return "version_mentioned";
  return versions.length ? "other_version" : "package";
}

/** An approved source and a relevant headline make a reading lead only. */
export function securityReports(data: unknown, name: string, exact?: string | null): WebReport[] {
  const results = z.object({ results: z.array(z.unknown()) }).safeParse(data).data?.results ?? [];
  const word = `(?<![\\w@/.-])${escape(name)}(?![\\w/-]|\\.\\w)`;
  // A short name such as "next" is also an ordinary word, so the title has to say that it means the package.
  const named = new RegExp(name.length > 4 ? word :
    `["'\`]${escape(name)}["'\`]|${word} (?:npm |python |pypi )?(?:package|library)|(?:npm|pypi) package ${word}`, "i");
  const seen = new Set<string>();
  const headlines = new Set<string>();
  return results.slice(0, 10).flatMap<WebReport>(item => {
    const result = page.safeParse(item).data;
    if (!result) return [];
    const url = secureUrl(result.url);
    const text = oneLine(result.title, 140);
    if (!url || !named.test(text) || !SECURITY.test(text)) return [];
    const publisher = PUBLISHERS.find(d => url.hostname === d || url.hostname.endsWith("." + d));
    if (!publisher || seen.has(publisher) || seen.size >= LIMIT || headlines.has(text.toLowerCase())) return [];
    seen.add(publisher);
    headlines.add(text.toLowerCase());
    const date = result.publishedDate;
    const publishedDate = date && (z.iso.date().safeParse(date).success || z.iso.datetime({ offset: true }).safeParse(date).success)
      ? date.slice(0, 10) : null;
    return [{ url: url.href, publisher, text, publishedDate, scope: mention(text, word, exact),
      verification: "unverified", tone: REASSURING.test(text) ? "reassuring" : "unclear" }];
  });
}
