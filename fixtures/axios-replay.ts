import type { Release, ReplayCase } from "../src/lib/schemas/ports.ts";

/** recorded: a source shows the value. inferred: a source implies it. unknown: no source settles it. */
export type FieldSource = { status: "recorded" | "inferred" | "unknown"; sources: string[]; note: string };
export type ReconstructedCase = ReplayCase & {
  reconstructed: true;
  fields: Record<Exclude<keyof Release, "buildFromSource">, FieldSource>;
  baselineSource: FieldSource;
};

const AXIOS = "https://registry.npmjs.org/axios";
const DEPENDENCY = "https://registry.npmjs.org/plain-crypto-js";
const POST_MORTEM = "https://github.com/axios/axios/issues/10636";
const DATADOG = "https://securitylabs.datadoghq.com/articles/axios-npm-supply-chain-compromise/";
const STEPSECURITY =
  "https://www.stepsecurity.io/blog/axios-compromised-on-npm-malicious-versions-drop-remote-access-trojan";

// The registry pages were read on 2026-12-31. Their version timestamps date from the events themselves.
// DATADOG shows only a last-updated date (2026-04-03), so its publication date stays unknown.
const sources: ReplayCase["sources"] = [
  { url: AXIOS, kind: "contemporary", publishedAt: null },
  { url: DEPENDENCY, kind: "contemporary", publishedAt: null },
  { url: POST_MORTEM, kind: "reconstruction", publishedAt: "2026-04-02" },
  { url: DATADOG, kind: "reconstruction", publishedAt: null },
  { url: STEPSECURITY, kind: "reconstruction", publishedAt: "2026-03-30" },
];

const recorded = (note: string, ...from: string[]): FieldSource => ({ status: "recorded", sources: from, note });
const inferred = (note: string, ...from: string[]): FieldSource => ({ status: "inferred", sources: from, note });
const unknown = (note: string): FieldSource => ({ status: "unknown", sources: [], note });

const CI = "GitHub Actions <npm-oidc-no-reply@github.com>";
// Invented addresses stand in for the real ones. Only the change between them matters.
const MAINTAINER = "jasonsaayman <maintainer@email.invalid>";

function published(version: string, publishedAt: string, publisher: string, provenance: boolean,
  gitHead: string, dependencies: Record<string, string>): Release {
  return {
    version, publishedAt, publisher, trustedPublisher: publisher === CI, provenance, gitHead, dependencies,
    matchingSource: null, dependencyFirstPublishedAt: {}, installHooks: [], dependenciesWithInstallHooks: null,
  };
}

const baselineSource = inferred("Read from the npm record on 2026-12-31. Assumed unchanged since publication. " +
  "Tags were not looked up, because every version has a gitHead.", AXIOS);

const baseline1: Release[] = [
  published("1.14.0", "2026-03-27T19:01:40.915Z", CI, true, "46bee3dea75ef53a8eae49f3b7487e6341de6074",
    { "form-data": "^4.0.5", "proxy-from-env": "^2.1.0", "follow-redirects": "^1.15.11" }),
  published("1.13.6", "2026-02-27T15:35:51.983Z", CI, true, "7108c8877f9dc05f7aba8beb2b9e522537f9a9a7",
    { "form-data": "^4.0.5", "proxy-from-env": "^1.1.0", "follow-redirects": "^1.15.11" }),
  published("1.13.5", "2026-02-08T11:05:13.696Z", CI, true, "29f75425f0c9f73021f5eedc869c176e30e05fe7",
    { "form-data": "^4.0.5", "proxy-from-env": "^1.1.0", "follow-redirects": "^1.15.11" }),
  published("1.13.4", "2026-01-27T18:18:38.613Z", CI, true, "9336cf9a3393790ec8ca91fe3862e83fcdbe6b9d",
    { "form-data": "^4.0.4", "proxy-from-env": "^1.1.0", "follow-redirects": "^1.15.6" }),
  published("1.13.3", "2026-01-25T14:21:38.842Z", MAINTAINER, false, "ab06109b40e129e43096f9c75aaa21bc74ef9fc8",
    { "form-data": "^4.0.4", "proxy-from-env": "^1.1.0", "follow-redirects": "^1.15.6" }),
  published("1.13.2", "2025-11-04T20:01:20.058Z", MAINTAINER, true, "08b84b52d5835d0c7b81049c365c3d271ade8bff",
    { "form-data": "^4.0.4", "proxy-from-env": "^1.1.0", "follow-redirects": "^1.15.6" }),
  published("1.13.1", "2025-10-28T18:55:32.544Z", MAINTAINER, true, "1ef8e7218b085ac28b675b07349c6d7906a7b6ac",
    { "form-data": "^4.0.4", "proxy-from-env": "^1.1.0", "follow-redirects": "^1.15.6" }),
  published("1.13.0", "2025-10-27T16:08:14.422Z", MAINTAINER, true, "9ead04d8abbcd53718dbc31b1250ea74300921c8",
    { "form-data": "^4.0.4", "proxy-from-env": "^1.1.0", "follow-redirects": "^1.15.6" }),
  published("1.12.2", "2025-09-14T12:59:27.346Z", MAINTAINER, true, "e5a33366d75b65f88052b230b103731eb7dcb793",
    { "form-data": "^4.0.4", "proxy-from-env": "^1.1.0", "follow-redirects": "^1.15.6" }),
  published("1.12.1", "2025-09-12T14:19:34.109Z", MAINTAINER, true, "3cac78c2de2d1d1af0c1b4753feff16c075f01d1",
    { "form-data": "^4.0.4", "proxy-from-env": "^1.1.0", "follow-redirects": "^1.15.6" }),
];
const baseline0: Release[] = [
  published("0.30.3", "2026-02-18T17:19:20.081Z", MAINTAINER, false, "f53bcf6c3747652c9d3811dc0bbcd3674e21567a",
    { "form-data": "^4.0.4", "proxy-from-env": "^1.1.0", "follow-redirects": "^1.15.4" }),
  published("0.30.2", "2025-09-27T10:29:01.127Z", MAINTAINER, false, "2fcb4ec5a11710ac26f9f89cb7d46dd51a1cf013",
    { "form-data": "^4.0.4", "proxy-from-env": "^1.1.0", "follow-redirects": "^1.15.4" }),
  published("0.30.1", "2025-08-04T18:21:01.791Z", MAINTAINER, false, "25ab0de0132011139de2f87de641c5a29621baf5",
    { "form-data": "^4.0.4", "proxy-from-env": "^1.1.0", "follow-redirects": "^1.15.4" }),
  published("0.30.0", "2025-03-26T17:55:30.023Z", MAINTAINER, false, "6e922e497616d8908616a9da0380f81d0244ef4b",
    { "form-data": "^4.0.0", "proxy-from-env": "^1.1.0", "follow-redirects": "^1.15.4" }),
  published("0.29.0", "2024-11-21T13:08:09.760Z", MAINTAINER, false, "7750b8c30b43a28737b496588e818d1f4e7b6abc",
    { "form-data": "^4.0.0", "proxy-from-env": "^1.1.0", "follow-redirects": "^1.15.4" }),
  published("0.28.1", "2024-03-28T17:36:11.007Z", MAINTAINER, true, "3021e0ddbdeb5cd40e9e296851a8bd8ff45116d3",
    { "form-data": "^4.0.0", "proxy-from-env": "^1.1.0", "follow-redirects": "^1.15.0" }),
  published("0.28.0", "2024-02-12T18:38:24.432Z", MAINTAINER, true, "3b7635aefc842c05da0ec8c90e8bd09cb54616b8",
    { "form-data": "^4.0.0", "proxy-from-env": "^1.1.0", "follow-redirects": "^1.15.0" }),
  published("0.27.2", "2022-04-27T10:00:58.685Z", MAINTAINER, false, "bc733fec78326609e751187c9d453cee9bf1993a",
    { "form-data": "^4.0.0", "follow-redirects": "^1.14.9" }),
  published("0.27.1", "2022-04-26T07:36:38.268Z", MAINTAINER, false, "838f53b4bb6616d8ec8efdae0612c9c74b8c3804",
    { "form-data": "^4.0.0", "follow-redirects": "^1.14.9" }),
  published("0.27.0", "2022-04-25T16:42:10.109Z", MAINTAINER, false, "008dd9d466167e97727bdba13f4937bb9d7f3baa",
    { "form-data": "^4.0.0", "follow-redirects": "^1.14.9" }),
];

const FIRST_PUBLISHED = "2026-03-30T05:57:32.867Z";
const firstPublished = recorded("Earliest version timestamp (4.2.0). The record's own created date is later, " +
  "because npm replaced the package.", DEPENDENCY, POST_MORTEM, STEPSECURITY);
const dependencyHook = recorded("plain-crypto-js 4.2.1 has a postinstall hook. Other dependencies were not checked.",
  STEPSECURITY);

export const axiosReplay: ReconstructedCase[] = [
  {
    reconstructed: true,
    cutoff: "2026-03-31T00:22:00Z",
    sources,
    evidence: {
      dependency: { ecosystem: "npm", name: "axios", version: "1.14.1", declaredRange: null,
        sourceFile: "replay", isDirect: true, versionSource: "replay" },
      release: {
        version: "1.14.1", publishedAt: "2026-03-31T00:21:58.168Z", publisher: "jasonsaayman <changed@email.invalid>",
        trustedPublisher: false, provenance: false, gitHead: null, matchingSource: false,
        dependencies: { "form-data": "^4.0.5", "proxy-from-env": "^2.1.0", "follow-redirects": "^1.15.11",
          "plain-crypto-js": "^4.2.1" },
        dependencyFirstPublishedAt: { "plain-crypto-js": FIRST_PUBLISHED },
        installHooks: [], dependenciesWithInstallHooks: ["plain-crypto-js"],
      },
      baseline: baseline1,
      repoMetadata: { repoUrl: "https://github.com/axios/axios", lastReleaseDate: "2026-03-27T19:01:40.915Z",
        dormancyGapDays: 3, latestAuthor: null, isArchived: null, maintainerCount: 4 },
      couldNotCheck: [],
    },
    fields: {
      version: recorded("Listed with its publish time.", AXIOS),
      publishedAt: recorded("npm time entry, still present after removal.", AXIOS, DATADOG),
      publisher: recorded("Known account name with a new email address.", DATADOG, STEPSECURITY),
      trustedPublisher: recorded("The field is absent from the version record.", DATADOG, STEPSECURITY),
      provenance: inferred("Published with a stolen token and no OIDC binding, which npm provenance needs.",
        STEPSECURITY),
      gitHead: recorded("The version record has none.", STEPSECURITY),
      matchingSource: recorded("No matching commit or tag in the repository.", STEPSECURITY),
      dependencies: inferred("The added dependency is recorded. The other ranges are copied from 1.14.0, because " +
        "the reports describe no other dependency change.", AXIOS, DATADOG, STEPSECURITY),
      dependencyFirstPublishedAt: firstPublished,
      installHooks: inferred("The only script change reported is the removal of prepare, which is not an install hook here.",
        STEPSECURITY),
      dependenciesWithInstallHooks: dependencyHook,
    },
    baselineSource,
  },
  {
    reconstructed: true,
    cutoff: "2026-03-31T01:01:00Z",
    sources,
    evidence: {
      dependency: { ecosystem: "npm", name: "axios", version: "0.30.4", declaredRange: null,
        sourceFile: "replay", isDirect: true, versionSource: "replay" },
      release: {
        version: "0.30.4", publishedAt: "2026-03-31T01:00:57.285Z", publisher: "jasonsaayman",
        trustedPublisher: false, provenance: null, gitHead: null, matchingSource: null,
        dependencies: { "form-data": "^4.0.4", "proxy-from-env": "^1.1.0", "follow-redirects": "^1.15.4",
          "plain-crypto-js": "^4.2.1" },
        dependencyFirstPublishedAt: { "plain-crypto-js": FIRST_PUBLISHED },
        installHooks: [], dependenciesWithInstallHooks: ["plain-crypto-js"],
      },
      baseline: baseline0,
      repoMetadata: { repoUrl: "https://github.com/axios/axios", lastReleaseDate: "2026-02-18T17:19:20.081Z",
        dormancyGapDays: 40, latestAuthor: null, isArchived: null, maintainerCount: null },
      couldNotCheck: [],
    },
    fields: {
      version: recorded("Listed with its publish time.", AXIOS),
      publishedAt: recorded("npm time entry, still present after removal.", AXIOS),
      publisher: recorded("Account name only. No report shows the email address on this version.", STEPSECURITY),
      trustedPublisher: inferred("Published with stolen credentials outside CI. The 0.x line still used a long-lived token.",
        DATADOG, STEPSECURITY),
      provenance: unknown("No report shows this version's attestations."),
      gitHead: unknown("No report shows this version's gitHead."),
      matchingSource: unknown("No report covers a tag for this version. None exists today, but that was seen after the cutoff."),
      dependencies: recorded("Shown as a comparison with 0.30.3.", STEPSECURITY),
      dependencyFirstPublishedAt: firstPublished,
      installHooks: inferred("The comparison with 0.30.3 shows no script change.", STEPSECURITY),
      dependenciesWithInstallHooks: dependencyHook,
    },
    baselineSource,
  },
];
