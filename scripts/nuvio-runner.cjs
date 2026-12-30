// This process exposes no host bindings to the guest. Only the pinned, redacted
// source and JSON-encoded input enter QuickJS. No third-party module is required
// from the plugin directory.
const { createHash } = require("node:crypto");
const { readFileSync, writeFileSync } = require("node:fs");
const { join } = require("node:path");
const { newQuickJSWASMModuleFromVariant } = require("quickjs-emscripten-core");
const variant = require("@jitl/quickjs-singlefile-cjs-release-sync").default;

const pins = {
  "4khdhub": "85b9f9d1f50d8d9340ff47ef7d622dedc83b1f33d1047710163f2e8580b164ec",
  dahmermovies: "e0763d5e890139000471f35172979e058075538d5a2a34c90bac1cf1f6576f3a",
  moviesmod: "a6914454a9f0a734aa45d89eeade6551370f71161120769db590225021757f8a",
  uhdmovies: "38f2c6fc44e44ef98749f63a41c832a240f251a6121bbab777c6ec6ebee92a4b",
};

function sourcePath(id) {
  if (!Object.hasOwn(pins, id)) throw Error("Unknown plugin");
  return join(__dirname, "yoru-" + id + ".local");
}

function verify(id, source) {
  const digest = pins[id];
  if (createHash("sha256").update(source).digest("hex") !== digest) {
    throw Error("Plugin revision changed. Review the new source before updating the pin.");
  }
  return source;
}

async function install(id) {
  const path = sourcePath(id);
  const url = "https://raw.githubusercontent.com/yoruix/nuvio-providers/refs/heads/main/providers/" + id + ".js";
  const response = await fetch(url, { redirect: "error", signal: AbortSignal.timeout(15000) });
  if (!response.ok) throw Error("Unable to fetch the pinned plugin");
  const source = (await response.text()).replace(/^(const|var) TMDB_API_KEY = .*$/m, "$1 TMDB_API_KEY = null;");
  writeFileSync(path, verify(id, source), { mode: 0o600 });
  console.log("Installed reviewed Yoru " + id);
}

// Intercept HEAD intents before redirect resolution. Only the parent can probe
// media. A deferred probe must never be represented as a successful response.
const guest = `
const module = { exports: {} };
const console = { log(){}, warn(){}, error(){} };
const setTimeout = callback => Promise.resolve().then(callback);
const probes = [];
// Only provide the selectors used by the pinned catalog search routines.
// Post URLs stay in the parent. The guest sees opaque row numbers.
const origin = "https://catalog.invalid";
const cards = input.cards || [];
function require(name) {
  if (name !== "cheerio-without-node-native") throw Error("Unknown module");
  return { load: () => selector => {
    if (selector === "#content_box article > a") {
      return { first: () => ({ attr: () => cards.length ? origin + "/post/0" : "" }) };
    }
    if (selector === "article.gridlove-post, article.latestPost") {
      return { each: callback => cards.some((card, index) => callback(index, index) === false) };
    }
    if (selector === ".movie-card") {
      const rows = indices => ({
        filter: fn => rows(indices.filter((id, i) => fn(i, id))),
        map: fn => ({ get: () => indices.map((id, i) => fn(i, id)) })
      });
      return rows(cards.map((_, index) => index));
    }
    if (!Number.isInteger(selector)) throw Error("Unsupported selector");
    const row = {
      text: () => cards[selector], first: () => row,
      attr: key => key === "href" ? origin + "/post/" + selector : cards[selector]
    };
    return { ...row, find: key => {
      const card = input.details?.[selector];
      if (key === ".movie-card-meta") return { text: () => card.year };
      if (key.startsWith(".movie-card-format")) return { length: card.format && key.includes(card.format) ? 1 : 0 };
      return row;
    } };
  }};
}
class URL {
  constructor(value) {
    const parts = /^(https:)[/][/]([^/?#]+)([^?#]*)$/.exec(value);
    if (!parts) throw Error("Unsupported URL");
    [, this.protocol, this.host, this.pathname] = parts;
  }
}
async function fetch(url, options = {}) {
  if (options.method === "HEAD") {
    if (probes.length < 10 && url.length <= 2048) probes.push(url);
    throw Error("Deferred to host");
  }
  if (url.startsWith("https://api.themoviedb.org/3/")) {
    return { ok: true, json: async () => ({
      title: input.title, name: input.title, release_date: String(input.year), first_air_date: String(input.year), external_ids: { imdb_id: input.imdbId }
    }) };
  }
  if (input.cards && url.endsWith("/domains.json")) {
    return { json: async () => ({ moviesmod: origin, UHDMovies: origin, "4khdhub": origin }) };
  }
  if (input.cards && (url.startsWith(origin + "/search/") || url.startsWith(origin + "/?s="))) {
    return { text: async () => "cards" };
  }
  if (input.cards && url.startsWith(origin + "/post/")) probes.push(url.slice((origin + "/post/").length));
  if (url === input.directory) return { ok: true, text: async () => input.html };
  throw Error("Resource unavailable");
}
`;

async function run(source, input) {
  const wasm = await newQuickJSWASMModuleFromVariant(variant);
  const vm = wasm.newContext();
  vm.runtime.setMemoryLimit(16 * 1024 * 1024);
  vm.runtime.setMaxStackSize(256 * 1024);
  const deadline = Date.now() + 250;
  vm.runtime.setInterruptHandler(() => Date.now() > deadline);
  try {
    const start = `
      let complete = false;
      module.exports.getStreams(input.tmdbId, input.type, input.season, input.episode)
        .then(() => { complete = true; });
    `;
    vm.unwrapResult(vm.evalCode("const input = " + JSON.stringify(input) + ";\n" + guest + source + "\n" + start)).dispose();
    vm.unwrapResult(vm.runtime.executePendingJobs(512));
    const output = vm.unwrapResult(vm.evalCode("JSON.stringify(complete ? probes : [])"));
    try { return vm.getString(output); } finally { output.dispose(); }
  } finally { vm.dispose(); }
}

async function main() {
  if (process.argv[2] === "--install") {
    for (const id of Object.keys(pins)) await install(id);
    return;
  }
  const id = process.argv[2] || "dahmermovies";
  const source = verify(id, readFileSync(sourcePath(id), "utf8"));
  let raw = "";
  for await (const chunk of process.stdin.setEncoding("utf8")) {
    raw += chunk;
    if (raw.length > 1024 * 1024) throw Error("Input too large");
  }
  process.stdout.write(await run(source, JSON.parse(raw)));
}

main().catch(error => {
  if (process.argv[2] === "--install") console.error(error.message);
  process.exitCode = 1;
});
