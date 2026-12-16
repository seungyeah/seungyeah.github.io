"use strict";
(() => {
  // client/config.mjs
  function readConfig(selector) {
    const node = document.querySelector(selector);
    return node ? JSON.parse(node.textContent) : null;
  }

  // client/pwa.mjs
  function registerWorker(config2) {
    if (!globalThis.isSecureContext || !("serviceWorker" in navigator)) return;
    window.addEventListener(
      "load",
      () => {
        navigator.serviceWorker.register(config2.workerUrl, { scope: config2.scope, updateViaCache: "none" }).catch(() => {
        });
      },
      { once: true }
    );
  }

  // client/diagram-graph.mjs
  var graphLimits = {
    file: 2 * 1024 * 1024,
    total: 8 * 1024 * 1024,
    count: 128,
    metadata: 128 * 1024
  };
  var exact = (value, keys) => value && typeof value === "object" && !Array.isArray(value) && Object.keys(value).sort().join(",") === keys.sort().join(",");
  function validateDiagramGraph(graph) {
    if (!exact(graph, ["format", "version", "entry", "modules"]) || graph.format !== "layall-mermaid-graph" || graph.version !== 1 || !Array.isArray(graph.modules) || !graph.modules.length || graph.modules.length > graphLimits.count || graph.entry !== graph.modules.length - 1)
      throw new Error("Invalid diagram graph");
    let total = 0;
    const hashes = /* @__PURE__ */ new Set(), names2 = /* @__PURE__ */ new Set();
    for (const [index, node] of graph.modules.entries()) {
      if (!exact(node, ["name", "sha256", "size", "imports"]) || typeof node.name !== "string" || !/^(?:mermaid\.esm\.min\.mjs|chunks\/mermaid\.esm\.min\/[A-Za-z0-9_-]+\.mjs)$/.test(
        node.name
      ) || names2.has(node.name) || !/^[a-f0-9]{64}$/.test(node.sha256) || hashes.has(node.sha256) || !Number.isSafeInteger(node.size) || node.size <= 0 || node.size > graphLimits.file || !Array.isArray(node.imports))
        throw new Error("Invalid diagram module");
      hashes.add(node.sha256);
      names2.add(node.name);
      total += node.size;
      let end = 0;
      for (const ref of node.imports) {
        if (!Array.isArray(ref) || ref.length !== 3 || !ref.every(Number.isSafeInteger) || ref[0] < end || ref[1] <= ref[0] || ref[1] > node.size || ref[2] < 0 || ref[2] >= index)
          throw new Error("Invalid diagram import");
        end = ref[1];
      }
    }
    if (total > graphLimits.total) throw new Error("Diagram graph too large");
    const reached = /* @__PURE__ */ new Set();
    const visit = (index) => {
      if (reached.has(index)) return;
      reached.add(index);
      graph.modules[index].imports.forEach((ref) => visit(ref[2]));
    };
    visit(graph.entry);
    if (reached.size !== graph.modules.length) throw new Error("Unreachable diagram module");
    return graph;
  }

  // client/diagram-loader.mjs
  function diagramURLs(config2, origin) {
    const local = (value, pattern) => {
      if (typeof value !== "string") throw new Error("Missing diagram URL");
      const url = new URL(value, origin);
      if (url.origin !== origin || !/^https?:$/.test(url.protocol) || url.username || url.password || url.search || url.hash || !pattern.test(url.pathname))
        throw new Error("Invalid diagram URL");
      return url;
    };
    const script = local(config2?.script, /\/assets\/static\/diagram-[a-f0-9]{64}\.js$/);
    const graph = local(config2?.graph, /\/assets\/static\/mermaid-[a-f0-9]{64}\/graph\.json$/);
    if (script.pathname.slice(0, script.pathname.lastIndexOf("/")) !== graph.pathname.split("/").slice(0, -2).join("/"))
      throw new Error("Diagram asset root mismatch");
    return { script: script.href, graph: graph.href };
  }
  var hex = (bytes) => [...new Uint8Array(bytes)].map((b) => b.toString(16).padStart(2, "0")).join("");
  async function readDiagramAsset(url, limit, hash, { window: window2 }, signal) {
    const response = await window2.fetch(url, {
      credentials: "omit",
      redirect: "error",
      referrerPolicy: "no-referrer",
      signal
    });
    if (!response.ok || response.url !== url || Number(response.headers.get("content-length")) > limit || !response.body)
      throw new Error("Diagram asset unavailable");
    const reader = response.body.getReader(), chunks = [];
    let size = 0;
    try {
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        size += value.byteLength;
        if (size > limit || signal.aborted) throw new Error("Diagram asset limit");
        chunks.push(value);
      }
    } catch (error) {
      await reader.cancel();
      throw error;
    } finally {
      reader.releaseLock();
    }
    const bytes = new Uint8Array(size);
    let offset = 0;
    for (const chunk of chunks) {
      bytes.set(chunk, offset);
      offset += chunk.length;
    }
    if (signal.aborted || hex(await window2.crypto.subtle.digest("SHA-256", bytes)) !== hash)
      throw new Error("Diagram asset integrity");
    return new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  }
  function createDiagramLoader(config2, platform) {
    let pending, controller, cached;
    const cancel = () => {
      controller?.abort();
      controller = null;
      pending = null;
    };
    return {
      cancel,
      dispose() {
        cancel();
        cached = null;
      },
      load() {
        if (cached) return Promise.resolve(cached);
        if (pending) return pending;
        const urls = diagramURLs(config2, platform.window.location.origin);
        const current = new platform.window.AbortController();
        controller = current;
        const promise = (async () => {
          const graphHash = urls.graph.match(/mermaid-([a-f0-9]{64})\//)[1];
          const raw = await readDiagramAsset(
            urls.graph,
            graphLimits.metadata,
            graphHash,
            platform,
            current.signal
          );
          const graph = validateDiagramGraph(JSON.parse(raw));
          const sources = new Array(graph.modules.length);
          let next = 0;
          await Promise.all(
            Array.from({ length: Math.min(6, sources.length) }, async () => {
              while (next < sources.length) {
                const index = next++, node = graph.modules[index];
                const url = new URL(node.sha256 + ".mjs", urls.graph).href;
                sources[index] = await readDiagramAsset(
                  url,
                  node.size,
                  node.sha256,
                  platform,
                  current.signal
                );
              }
            })
          );
          if (current.signal.aborted) throw new Error("Diagram load cancelled");
          cached = { graph, sources };
          return cached;
        })().catch((error) => {
          current.abort();
          throw error;
        }).finally(() => {
          if (controller === current) {
            pending = null;
            controller = null;
          }
        });
        pending = promise;
        return promise;
      }
    };
  }

  // client/lifecycle.mjs
  function listeners() {
    const cleanup = [];
    return {
      on(target, type, handler, options) {
        if (!target) return;
        target.addEventListener(type, handler, options);
        cleanup.push(() => target.removeEventListener(type, handler, options));
      },
      dispose() {
        cleanup.splice(0).forEach((remove) => remove());
      }
    };
  }

  // render/text.mjs
  var esc = (value) => String(value ?? "").replace(
    /[&<>\"]/g,
    (character) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[character]
  );
  var js = (value) => JSON.stringify(value).replace(/</g, "\\u003c");

  // render/theme-data.mjs
  var names = {
    layall: "청록",
    blog: "초록",
    minimal: "차콜",
    portfolio: "올리브",
    docs: "파랑",
    norda: "Norda",
    "static-site-search": "Static Site Search",
    feldspar: "Feldspar",
    brumal: "Brumal",
    sirocco: "Sirocco",
    "portolan-quarterly": "Portolan Quarterly",
    comfrey: "Comfrey",
    "woad-markets": "Woad Markets",
    contour: "Contour",
    quadrat: "Quadrat"
  };
  var themeOrder = Object.keys(names);
  var themeNames = new Set(themeOrder);
  var tokenSets = {
    root: {
      "font-scale": "1",
      "font-ui": 'ui-sans-serif,system-ui,-apple-system,BlinkMacSystemFont,"Segoe UI",sans-serif',
      paper: "#f7f3ea",
      surface: "#fffdf8",
      "surface-2": "#eee7da",
      ink: "#292723",
      muted: "#716d65",
      line: "#ded6c7",
      accent: "#716690",
      "accent-soft": "#e8e1f3",
      shadow: "0 18px 60px rgba(65,55,43,.09)",
      radius: "22px",
      content: "1180px"
    },
    dark: {
      paper: "#1d1c1a",
      surface: "#272521",
      "surface-2": "#33302a",
      ink: "#f2eee6",
      muted: "#bbb3a7",
      line: "#454139",
      accent: "#c8b9ec",
      "accent-soft": "#3b344b",
      shadow: "0 18px 60px rgba(0,0,0,.28)"
    },
    layall: {
      "font-scale": "1",
      "font-ui": '"TmoneyRoundWindRegular","Tmoney RoundWind","티머니 둥근바람",ui-sans-serif,system-ui,-apple-system,BlinkMacSystemFont,"Segoe UI",sans-serif',
      paper: "#f6f4f0",
      surface: "#fffdf8",
      "surface-2": "#e8f7fb",
      ink: "#354146",
      muted: "#566b72",
      line: "#d9e4e2",
      accent: "#566b72",
      "accent-soft": "#dff2f6",
      shadow: "0 22px 58px rgba(69,88,93,.13)",
      radius: "20px",
      content: "1180px"
    },
    blog: {
      paper: "#fff",
      surface: "#fff",
      "surface-2": "#f6f8fa",
      ink: "#24292f",
      muted: "#57606a",
      line: "#d0d7de",
      accent: "#286a47",
      "accent-soft": "#ddf4e5",
      radius: "12px"
    },
    minimal: {
      paper: "#fff",
      surface: "#fff",
      "surface-2": "#f5f5f3",
      ink: "#20201e",
      muted: "#74746e",
      line: "#e5e5e0",
      accent: "#20201e",
      "accent-soft": "#efefeb",
      content: "760px"
    },
    portfolio: {
      paper: "#f0efe9",
      surface: "#fbfaf6",
      "surface-2": "#e4e1d8",
      ink: "#242522",
      muted: "#6d7068",
      line: "#d7d4ca",
      accent: "#556846",
      "accent-soft": "#dce6d3",
      radius: "32px"
    },
    docs: {
      paper: "#fbfcfd",
      surface: "#fff",
      "surface-2": "#f1f4f7",
      ink: "#1f2933",
      muted: "#68727e",
      line: "#e1e7ec",
      accent: "#3973a8",
      "accent-soft": "#e5f1fb",
      content: "1380px"
    },
    norda: {
      "font-ui": '-apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,Helvetica,Arial,sans-serif',
      paper: "#ffffff",
      surface: "#ffffff",
      "surface-2": "#f5f5f6",
      ink: "#111114",
      muted: "#67676e",
      line: "#e7e7ea",
      accent: "#b73c26",
      "accent-soft": "#ffede9",
      "norda-dot": "#ff5a3c",
      shadow: "none",
      radius: "0px",
      content: "58rem"
    },
    nordaDark: {
      paper: "#151518",
      surface: "#1c1c20",
      "surface-2": "#25252b",
      ink: "#f5f5f6",
      muted: "#b1b1ba",
      line: "#39393f",
      accent: "#ff927b",
      shadow: "none"
    },
    "static-site-search": {
      paper: "#f7f4ee",
      surface: "#fbfaf5",
      "surface-2": "#ece7da",
      ink: "#1c1c17",
      muted: "#716b5e",
      line: "#e4ddcd",
      accent: "#47684f",
      "accent-soft": "#e7ece2",
      "chip-ink": "#3c5a44",
      "chip-line": "#d3ddcc",
      radius: "14px"
    },
    "static-site-searchDark": {
      paper: "#201f1b",
      surface: "#292822",
      "surface-2": "#35342c",
      ink: "#f4f1e8",
      muted: "#bcb6a8",
      line: "#464438",
      accent: "#b5cba9",
      "accent-soft": "#323b30",
      "chip-ink": "#c3d7b9",
      "chip-line": "#4d5b49"
    },
    "woad-markets": {
      "font-ui": '-apple-system,BlinkMacSystemFont,"Segoe UI",system-ui,"Helvetica Neue",Arial,sans-serif',
      paper: "#fffcf6",
      surface: "#fffcf6",
      "surface-2": "#e2dcce",
      ink: "#211c11",
      "woad-body": "#3c3525",
      "woad-down": "#ad3f30",
      muted: "#766b56",
      line: "#d5cfc2",
      accent: "#1f6f8b",
      "accent-soft": "#e5eef0",
      radius: "4px"
    },
    "woad-marketsDark": {
      paper: "#231f17",
      surface: "#2c271e",
      "surface-2": "#3c362a",
      ink: "#f9f5eb",
      "woad-body": "#e1dacb",
      "woad-down": "#f09a89",
      muted: "#beb5a4",
      line: "#524a3c",
      accent: "#8bcce1"
    },
    quadrat: {
      paper: "#f6fdfe",
      surface: "#f6fdfe",
      "surface-2": "#dae7ea",
      ink: "#171d1e",
      muted: "#485254",
      line: "rgba(23,29,30,.13)",
      accent: "#365d55",
      "accent-soft": "#d8e9e4",
      "quadrat-band": "#a3c2b9",
      "quadrat-band-ink": "#0c2226",
      shadow: "none",
      radius: "4px"
    },
    quadratDark: {
      paper: "#182124",
      surface: "#1f2a2d",
      "surface-2": "#29383b",
      ink: "#eff7f8",
      muted: "#bacbcd",
      line: "#435458",
      accent: "#b1d6ca",
      "quadrat-band": "#364f49",
      "quadrat-band-ink": "#f0faf6",
      shadow: "none"
    },
    contour: {
      paper: "#fdf3f4",
      surface: "#fff9fa",
      "surface-2": "#ecdbde",
      ink: "#1a1112",
      muted: "#745b5f",
      "contour-secondary": "#4f393c",
      line: "rgba(26,17,18,.14)",
      accent: "#2f5d70",
      "accent-soft": "#e1e9eb",
      shadow: "none",
      radius: "5px"
    },
    contourDark: {
      paper: "#211a1c",
      surface: "#2c2326",
      "surface-2": "#382d30",
      ink: "#f8edef",
      muted: "#c5afb4",
      "contour-secondary": "#ddcacf",
      line: "#59484d",
      accent: "#a4cfdf",
      shadow: "none"
    },
    comfrey: {
      "font-ui": '-apple-system,BlinkMacSystemFont,"Segoe UI",system-ui,"Helvetica Neue",Arial,sans-serif',
      paper: "#f8f5fd",
      surface: "#fcfaff",
      "surface-2": "#ddd3ee",
      ink: "#18151c",
      "comfrey-secondary": "#595363",
      muted: "#756b82",
      line: "#d4cfdb",
      accent: "#a55d1d",
      "accent-soft": "#f2e7dc",
      radius: "4px",
      shadow: "0 1px 2px rgb(24 21 28 / 4%)"
    },
    comfreyDark: {
      paper: "#221f29",
      surface: "#2a2631",
      "surface-2": "#3d3649",
      ink: "#f7f3fb",
      "comfrey-secondary": "#d9d1e2",
      muted: "#b9afc6",
      line: "#494151",
      accent: "#e6ad74"
    },
    "portolan-quarterly": {
      "font-ui": '-apple-system,BlinkMacSystemFont,"SF Pro Text","Segoe UI",Roboto,system-ui,sans-serif',
      paper: "#faf7f1",
      surface: "#f7f3ec",
      "surface-2": "#ece7de",
      ink: "#1a1714",
      muted: "#696258",
      line: "#dcd6ca",
      accent: "#0f5f6e",
      "accent-soft": "#dde9e6",
      shadow: "0 1px 2px rgb(26 23 20 / 5%), 0 18px 34px -24px rgb(26 23 20 / 30%)",
      radius: "3px"
    },
    "portolan-quarterlyDark": {
      paper: "#211f1b",
      surface: "#282620",
      "surface-2": "#312e27",
      ink: "#f6f1e6",
      muted: "#bfb7aa",
      line: "#484238",
      accent: "#8bc5cc"
    },
    sirocco: {
      "font-ui": '-apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,Helvetica,Arial,sans-serif',
      paper: "#f6f7f6",
      surface: "#fdfdfc",
      "surface-2": "#e4e7e6",
      ink: "#14181a",
      "sirocco-body": "#23292b",
      muted: "#626b6d",
      line: "#dadddc",
      accent: "#1f5652",
      "accent-soft": "#dce7e4",
      shadow: "0 8px 20px -8px rgb(16 22 24 / 28%), 0 2px 5px -2px rgb(16 22 24 / 16%)",
      radius: "7px"
    },
    siroccoDark: {
      paper: "#1b2021",
      surface: "#2a3031",
      "surface-2": "#35403f",
      ink: "#f3f5f3",
      "sirocco-body": "#e4e9e6",
      muted: "#b2bdbb",
      line: "#404947",
      accent: "#a6cfc4"
    },
    brumal: {
      "font-ui": '-apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,Helvetica,Arial,sans-serif',
      paper: "#fbf9f6",
      surface: "#fbf9f6",
      "surface-2": "#e4e9ec",
      ink: "#1b1814",
      "brumal-body": "#35302a",
      muted: "#6f6a61",
      line: "#e1dfd9",
      accent: "#34655a",
      "accent-soft": "#dfeae5",
      radius: "14px",
      shadow: "none"
    },
    brumalDark: {
      paper: "#1d2325",
      surface: "#242b2e",
      "surface-2": "#323c40",
      ink: "#f5f3ef",
      "brumal-body": "#e1dfda",
      muted: "#b6c0c1",
      line: "#424d50",
      accent: "#a0c9ba",
      shadow: "none"
    },
    feldspar: {
      paper: "#f4f3ef",
      surface: "#fbfaf7",
      "surface-2": "#e5e4df",
      ink: "#191919",
      muted: "#65635e",
      line: "#d5d4ce",
      accent: "#375b4b",
      "accent-soft": "#e0e7db",
      radius: "18px"
    },
    feldsparDark: {
      paper: "#20211f",
      surface: "#292b27",
      "surface-2": "#363833",
      ink: "#f3f2ed",
      muted: "#b9bab2",
      line: "#4c5048",
      accent: "#adc8b4"
    },
    layallDark: {
      paper: "#17262d",
      surface: "#21343b",
      "surface-2": "#29434c",
      ink: "#edf6f5",
      muted: "#aec4c8",
      line: "#38535c",
      accent: "#aec4c8",
      "accent-soft": "#294b55",
      shadow: "0 22px 58px rgba(0,0,0,.28)"
    }
  };
  var darkAccents = {
    layall: tokenSets.layallDark.accent,
    blog: "#8dcca4",
    minimal: "#d8d8d2",
    portfolio: "#b3c69d",
    docs: "#9ac4e9",
    norda: tokenSets.nordaDark.accent,
    "static-site-search": tokenSets["static-site-searchDark"].accent,
    feldspar: tokenSets.feldsparDark.accent,
    brumal: tokenSets.brumalDark.accent,
    sirocco: tokenSets.siroccoDark.accent,
    comfrey: tokenSets.comfreyDark.accent,
    contour: tokenSets.contourDark.accent,
    quadrat: tokenSets.quadratDark.accent,
    "woad-markets": tokenSets["woad-marketsDark"].accent,
    "portolan-quarterly": tokenSets["portolan-quarterlyDark"].accent
  };
  var palettes = Object.fromEntries(
    themeOrder.map((name) => [
      name,
      {
        name: names[name],
        primary: tokenSets[name].accent,
        dark: darkAccents[name]
      }
    ])
  );
  function darkAccentTokens(name, surface = "var(--surface)") {
    const accent = palettes[name].dark;
    return { accent, "accent-soft": `color-mix(in srgb,${accent} 16%,${surface})` };
  }
  function themeTokens(name, mode) {
    if (!themeOrder.includes(name) || !["light", "dark"].includes(mode))
      throw new Error("unknown theme");
    const tokens = { ...tokenSets.root, ...tokenSets[name] };
    if (mode === "dark") {
      Object.assign(tokens, tokenSets.dark, tokenSets[name + "Dark"]);
      Object.assign(tokens, darkAccentTokens(name, tokens.surface));
    }
    return tokens;
  }

  // client/mermaid-frame.mjs
  function diagramTheme(root, darkSystem = false) {
    const theme = themeOrder.includes(root.dataset.theme) ? root.dataset.theme : "layall";
    const dark = root.dataset.colorMode === "dark" || root.dataset.colorMode === "system" && darkSystem;
    const tokens = themeTokens(theme, dark ? "dark" : "light");
    return {
      theme,
      dark,
      ink: tokens.ink,
      muted: tokens.muted,
      surface: tokens.surface,
      line: tokens.line,
      accent: tokens.accent
    };
  }
  function diagramDocument({ scriptUrl, origin, source, token, colors, fullscreen = false }) {
    const script = new URL(scriptUrl, origin);
    if (script.origin !== origin || !/^https?:$/.test(script.protocol) || script.username || script.password || script.search || script.hash || !/\/assets\/static\/diagram-[a-f0-9]{64}\.js$/.test(script.pathname))
      throw new Error("Invalid local diagram runtime");
    const csp = `default-src 'none'; script-src ${script.href} blob:; style-src 'unsafe-inline'; img-src data:; connect-src 'none'; font-src 'none'; frame-src 'none'; worker-src 'none'; object-src 'none'; base-uri 'none'; form-action 'none'`;
    const viewerStyle = fullscreen ? "html,body,#diagram{width:100%;height:100%;padding:0;overflow:hidden}#diagram>svg{width:100%!important;height:100%!important;max-width:none!important;max-height:none!important;margin:0}" : "";
    return `<!doctype html><html><head><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="${esc(csp)}"><meta name="referrer" content="no-referrer"><style>html,body{margin:0;background:transparent}body{padding:12px;box-sizing:border-box;font-family:ui-sans-serif,system-ui,sans-serif}#diagram{min-width:0;overflow:auto}svg{display:block;max-width:100%;height:auto;margin:auto}${viewerStyle}</style></head><body><div id="diagram"></div><script type="application/json" data-mermaid-frame>${js({ source, token, colors })}<\/script><script defer src="${esc(script.href)}"><\/script></body></html>`;
  }

  // client/article-code.mjs
  var diagramStart = /^(?:flowchart\b|graph\s+(?:TB|TD|BT|RL|LR)\b|sequenceDiagram\b|classDiagram\b|stateDiagram(?:-v2)?\b|erDiagram\b|journey\b|gantt\b|pie\b|mindmap\b|timeline\b|quadrantChart\b|xychart(?:-beta)?\b|sankey-beta\b|gitGraph\b|C4[A-Za-z]*\b|requirementDiagram\b|packet-beta\b|architecture-beta\b|kanban\b|block-beta\b)/i;
  function codeKind(source, language = "") {
    const name = language.trim().toLowerCase().split(/\s+/)[0];
    const first = source.split("\n").find((line) => line.trim() && !line.trim().startsWith("%%"))?.trim() || "";
    if (name === "mermaid" || !name && diagramStart.test(first))
      return { language: "mermaid", diagram: true };
    return { language: name, diagram: false };
  }
  var VIEWER_MIN_ZOOM = 0.2;
  var VIEWER_MAX_ZOOM = 10;
  var VIEWER_PADDING = 16;
  var VIEWER_MIN_VISIBLE = 48;
  var VIEWER_PAN_START_PX = 4;
  function mountArticleCode(scope, { document: document2, window: window2, importHighlight = (url) => import(url) }, diagramConfig, highlightUrl) {
    if (!scope) return { dispose() {
    } };
    const entries = /* @__PURE__ */ new Map(), frames = /* @__PURE__ */ new Map(), events = listeners();
    let highlightPromise;
    const loadHighlight = () => {
      if (!highlightPromise) {
        highlightPromise = Promise.resolve().then(() => {
          const url = new URL(highlightUrl, window2.location.origin);
          if (url.origin !== window2.location.origin || !/^https?:$/.test(url.protocol) || url.search || url.hash || url.username || url.password || !/\/assets\/static\/highlight-[a-f0-9]{64}\.mjs$/.test(url.pathname))
            throw new Error("Invalid highlight asset");
          return importHighlight(url.href);
        }).catch((error) => {
          highlightPromise = void 0;
          throw error;
        });
      }
      return highlightPromise;
    };
    const enhanceCode = (entry) => {
      if (entry.language === "mermaid" || !entry.language || entry.source.length > 2e5 || entry.highlighted || entry.highlightPending)
        return;
      entry.highlightPending = true;
      void loadHighlight().then(({ highlightCode }) => {
        if (disposed || suspended || entries.get(entry.code) !== entry || !scope.contains(entry.code))
          return;
        const html = highlightCode(entry.source, entry.language);
        if (html !== null) entry.code.innerHTML = html;
        entry.highlighted = true;
      }).catch(() => {
      }).finally(() => {
        entry.highlightPending = false;
      });
    };
    const root = document2.documentElement;
    const loader = createDiagramLoader(diagramConfig, { window: window2 });
    const scheme = window2.matchMedia?.("(prefers-color-scheme: dark)");
    let disposed = false, suspended = false, sequence = 0;
    const mountFrame = (entry, container, fullscreen, ready, failed) => {
      const scriptUrl = diagramURLs(diagramConfig, window2.location.origin).script;
      const frame = document2.createElement("iframe");
      const token = String(++sequence);
      frame.className = "article-diagram";
      frame.title = "Mermaid 다이어그램";
      frame.setAttribute("sandbox", "allow-scripts");
      frame.setAttribute("referrerpolicy", "no-referrer");
      frame.setAttribute("tabindex", "-1");
      frame.setAttribute("data-pending", "true");
      frame.srcdoc = diagramDocument({
        scriptUrl,
        origin: window2.location.origin,
        source: entry.source,
        token,
        colors: diagramTheme(root, scheme?.matches),
        fullscreen
      });
      const record = { entry, token, ready, failed, loading: false };
      frames.set(frame, record);
      record.timer = window2.setTimeout(failed, 15e3);
      container.append(frame);
      return {
        frame,
        dispose() {
          window2.clearTimeout(record.timer);
          frames.delete(frame);
          frame.srcdoc = "";
          frame.remove();
          if (!frames.size) loader.cancel();
        }
      };
    };
    const discardFrame = (entry) => {
      if (entry.viewer) closeMermaidViewer(entry, { document: document2, window: window2 }, false);
      entry.diagramEvents.dispose();
      entry.frameController?.dispose();
      entry.frameController = null;
      entry.frame = null;
      entry.diagram?.remove();
      entry.diagram = null;
      entry.size = null;
      entry.pre.hidden = false;
      entry.button.hidden = true;
    };
    const release = (entry) => {
      discardFrame(entry);
      entry.events.dispose();
      entry.code.textContent = entry.source;
      entry.pre.classList.remove("is-wrapped");
      for (const [name, value] of entry.attributes) {
        if (value === null) entry.pre.removeAttribute(name);
        else entry.pre.setAttribute(name, value);
      }
      if (entry.block.isConnected) entry.block.replaceWith(entry.pre);
    };
    const clear = () => {
      entries.forEach(release);
      entries.clear();
    };
    const renderDiagram = (entry) => {
      discardFrame(entry);
      entry.button.hidden = true;
      if (!diagramConfig || !entry.source.trim() || entry.source.length > 1e5) return;
      try {
        const diagram = document2.createElement("div");
        diagram.className = "article-diagram-shell";
        diagram.setAttribute("role", "button");
        diagram.setAttribute("tabindex", "0");
        diagram.setAttribute("aria-label", "Mermaid 다이어그램 전체 화면으로 보기");
        entry.diagramClick = () => openMermaidViewer(entry, { document: document2, window: window2 });
        entry.diagramKeydown = (event) => {
          if (event.key !== "Enter" && event.key !== " ") return;
          event.preventDefault();
          entry.diagramClick();
        };
        entry.diagramEvents.on(diagram, "click", entry.diagramClick);
        entry.diagramEvents.on(diagram, "keydown", entry.diagramKeydown);
        entry.diagram = diagram;
        entry.block.append(diagram);
        entry.frameController = mountFrame(
          entry,
          diagram,
          false,
          (data) => {
            entry.size = diagramSize(data.size);
            entry.frame.style.height = Math.max(80, Math.min(4e3, data.height)) + "px";
            const sourceVisible = entry.button.getAttribute("aria-pressed") === "true";
            entry.pre.hidden = !sourceVisible;
            diagram.hidden = sourceVisible;
            entry.frame.hidden = sourceVisible;
            entry.button.hidden = false;
          },
          () => discardFrame(entry)
        );
        entry.frame = entry.frameController.frame;
        entry.mountViewerFrame = (viewer) => mountFrame(
          entry,
          viewer.stage,
          true,
          (data) => viewer.resize(diagramSize(data.size)),
          () => closeMermaidViewer(entry, { document: document2, window: window2 }, true)
        );
      } catch {
      }
    };
    const scan = () => {
      if (disposed || suspended) return;
      for (const [code, entry] of entries)
        if (!scope.contains(code)) {
          release(entry);
          entries.delete(code);
        }
      for (const code of scope.querySelectorAll("pre > code")) {
        if (entries.has(code)) {
          enhanceCode(entries.get(code));
          continue;
        }
        const pre = code.parentElement, source = code.textContent;
        const kind = codeKind(source, code.dataset.language);
        const block = document2.createElement("div"), toolbar = document2.createElement("div"), label = document2.createElement("span"), button = document2.createElement("button");
        block.className = "article-code";
        toolbar.className = "article-code-tools";
        label.textContent = kind.language || "text";
        button.type = "button";
        button.textContent = kind.diagram ? "코드 보기" : "줄바꿈";
        button.setAttribute("aria-pressed", "false");
        const entry = {
          events: listeners(),
          diagramEvents: listeners(),
          code,
          pre,
          source,
          block,
          button,
          ...kind,
          frame: null,
          diagram: null,
          size: null,
          viewer: null,
          attributes: ["tabindex", "aria-label"].map((name) => [
            name,
            pre.getAttribute(name)
          ]),
          click: null,
          diagramClick: null,
          diagramKeydown: null
        };
        entry.click = () => {
          const pressed = button.getAttribute("aria-pressed") !== "true";
          button.setAttribute("aria-pressed", String(pressed));
          if (kind.diagram && entry.frame) {
            pre.hidden = !pressed;
            if (entry.diagram) entry.diagram.hidden = pressed;
            entry.frame.hidden = pressed;
          } else pre.classList.toggle("is-wrapped", pressed);
        };
        entries.set(code, entry);
        entry.events.on(button, "click", entry.click);
        toolbar.append(label, button);
        pre.before(block);
        block.append(toolbar, pre);
        pre.setAttribute("tabindex", "0");
        pre.setAttribute("aria-label", (kind.language || "일반") + " 코드");
        if (kind.diagram) renderDiagram(entry);
        else enhanceCode(entry);
      }
    };
    events.on(window2, "message", (event) => {
      if (disposed || suspended || event.data?.kind !== "layall:diagram") return;
      for (const [frame, record] of frames) {
        const { entry, token } = record;
        if (event.source !== frame.contentWindow || event.data.token !== token || !scope.contains(entry.code))
          continue;
        const current = () => !disposed && !suspended && frames.get(frame) === record && scope.contains(entry.code);
        if (event.data.state === "load") {
          if (record.loading) return;
          record.loading = true;
          void loader.load().then((modules) => {
            if (current())
              frame.contentWindow.postMessage(
                { kind: "layall:diagram-modules", token, ...modules },
                "*"
              );
          }).catch(() => {
            if (current()) record.failed();
          });
          return;
        }
        if (event.data.state === "error") {
          record.failed();
          return;
        }
        if (event.data.state !== "ready" || !Number.isFinite(event.data.height)) return;
        window2.clearTimeout(record.timer);
        frame.removeAttribute("data-pending");
        record.ready(event.data);
        return;
      }
    });
    const appearance = () => {
      if (!disposed && !suspended)
        entries.forEach((entry) => {
          if (entry.diagram) renderDiagram(entry);
        });
    };
    const observer = new window2.MutationObserver(scan);
    observer.observe(scope, { childList: true, subtree: true });
    const themes = new window2.MutationObserver(appearance);
    themes.observe(root, {
      attributes: true,
      attributeFilter: ["data-theme", "data-color-mode"]
    });
    events.on(scheme, "change", appearance);
    events.on(window2, "layall:article-content", scan);
    events.on(window2, "pagehide", () => {
      suspended = true;
      clear();
    });
    events.on(window2, "pageshow", () => {
      suspended = false;
      scan();
    });
    scan();
    return {
      dispose() {
        disposed = true;
        observer.disconnect();
        themes.disconnect();
        events.dispose();
        clear();
        loader.dispose();
      }
    };
  }
  function openMermaidViewer(entry, { document: document2, window: window2 }) {
    if (entry.viewer || !entry.size || !entry.frame) return;
    const dialog = document2.createElement("div");
    const frame = document2.createElement("div");
    const stage = document2.createElement("div");
    const tools = document2.createElement("div");
    const zoomOut = createViewerTool(document2, "zoom-out", "Zoom out");
    const zoomIn = createViewerTool(document2, "zoom-in", "Zoom in");
    const close = createViewerTool(document2, "close", "Close chart viewer");
    const body = document2.body;
    dialog.className = "article-mermaid-viewer";
    dialog.setAttribute("role", "dialog");
    dialog.setAttribute("aria-modal", "true");
    dialog.setAttribute("aria-label", "Mermaid chart");
    dialog.setAttribute("tabindex", "-1");
    dialog.setAttribute("data-mermaid-fullscreen", "true");
    frame.className = "article-mermaid-viewer-frame";
    frame.setAttribute("role", "group");
    frame.setAttribute("aria-label", "Mermaid chart gesture area");
    stage.className = "article-mermaid-viewer-stage";
    tools.className = "article-mermaid-viewer-tools";
    frame.append(stage);
    tools.append(zoomOut, zoomIn, close);
    dialog.append(frame, tools);
    body?.append(dialog);
    const viewer = {
      dialog,
      frame,
      stage,
      zoomOut,
      zoomIn,
      close,
      naturalWidth: entry.size.width,
      naturalHeight: entry.size.height,
      frameWidth: 0,
      frameHeight: 0,
      chartWidth: 1,
      chartHeight: 1,
      zoom: 1,
      panX: 0,
      panY: 0,
      adjusted: false,
      pinch: null,
      panGesture: null,
      pointers: /* @__PURE__ */ new Map(),
      resizeObserver: null,
      previousBodyOverflow: body?.style?.overflow ?? "",
      cleanup: null
    };
    entry.viewer = viewer;
    if (body?.style) body.style.overflow = "hidden";
    const viewportWidth = () => {
      const measured = Number(frame.clientWidth);
      if (measured > 0) return measured;
      return Math.max(
        1,
        Number(window2.innerWidth) || Number(document2.documentElement?.clientWidth) || 1
      );
    };
    const viewportHeight = () => {
      const measured = Number(frame.clientHeight);
      if (measured > 0) return measured;
      return Math.max(
        1,
        Number(window2.innerHeight) || Number(document2.documentElement?.clientHeight) || 1
      );
    };
    const chartSize = () => fittedChartSize(
      viewer.naturalWidth,
      viewer.naturalHeight,
      viewer.frameWidth,
      viewer.frameHeight
    );
    const clampPan = (nextX, nextY, nextZoom) => {
      const visualWidth = viewer.chartWidth * nextZoom;
      const visualHeight = viewer.chartHeight * nextZoom;
      return {
        x: clampAxis(
          nextX,
          VIEWER_MIN_VISIBLE - visualWidth,
          viewer.frameWidth - VIEWER_MIN_VISIBLE
        ),
        y: clampAxis(
          nextY,
          VIEWER_MIN_VISIBLE - visualHeight,
          viewer.frameHeight - VIEWER_MIN_VISIBLE
        )
      };
    };
    const renderStage = () => {
      const size = chartSize();
      viewer.chartWidth = size.width;
      viewer.chartHeight = size.height;
      stage.style.width = size.width * viewer.zoom + "px";
      stage.style.height = size.height * viewer.zoom + "px";
      stage.style.left = viewer.panX + "px";
      stage.style.top = viewer.panY + "px";
      zoomOut.disabled = viewer.zoom <= VIEWER_MIN_ZOOM;
      zoomIn.disabled = viewer.zoom >= VIEWER_MAX_ZOOM;
    };
    const applySize = () => {
      viewer.frameWidth = viewportWidth();
      viewer.frameHeight = viewportHeight();
      const size = chartSize();
      viewer.chartWidth = size.width;
      viewer.chartHeight = size.height;
      if (!viewer.adjusted) {
        viewer.panX = (viewer.frameWidth - size.width) / 2;
        viewer.panY = (viewer.frameHeight - size.height) / 2;
      } else {
        const nextPan = clampPan(viewer.panX, viewer.panY, viewer.zoom);
        viewer.panX = nextPan.x;
        viewer.panY = nextPan.y;
      }
      renderStage();
    };
    const applyZoom = (nextZoom, screenX, screenY) => {
      const clamped = clampZoom(nextZoom);
      const contentX = (screenX - viewer.panX) / viewer.zoom;
      const contentY = (screenY - viewer.panY) / viewer.zoom;
      const nextPan = clampPan(
        screenX - contentX * clamped,
        screenY - contentY * clamped,
        clamped
      );
      viewer.zoom = clamped;
      viewer.panX = nextPan.x;
      viewer.panY = nextPan.y;
      viewer.adjusted = true;
      renderStage();
    };
    const changeZoom = (delta) => {
      const next = Math.round((viewer.zoom + delta) * 4) / 4;
      applyZoom(next, viewer.frameWidth / 2, viewer.frameHeight / 2);
    };
    const resetGesture = () => {
      viewer.pinch = null;
      viewer.panGesture = null;
      viewer.pointers.clear();
    };
    const beginPinch = () => {
      const points = [...viewer.pointers.values()];
      const first = points[0];
      const second = points[1];
      if (!first || !second) return;
      const distance = Math.hypot(first.x - second.x, first.y - second.y);
      if (distance <= 0) return;
      const rect = frame.getBoundingClientRect();
      const screenX = (first.x + second.x) / 2 - rect.left;
      const screenY = (first.y + second.y) / 2 - rect.top;
      viewer.pinch = {
        contentX: (screenX - viewer.panX) / viewer.zoom,
        contentY: (screenY - viewer.panY) / viewer.zoom,
        startDistance: distance,
        startZoom: viewer.zoom
      };
      viewer.panGesture = null;
    };
    const updatePinch = (distance, clientX, clientY) => {
      if (!viewer.pinch) return;
      const rect = frame.getBoundingClientRect();
      const nextZoom = clampZoom(
        viewer.pinch.startZoom * (distance / viewer.pinch.startDistance)
      );
      const nextPan = clampPan(
        clientX - rect.left - viewer.pinch.contentX * nextZoom,
        clientY - rect.top - viewer.pinch.contentY * nextZoom,
        nextZoom
      );
      viewer.zoom = nextZoom;
      viewer.panX = nextPan.x;
      viewer.panY = nextPan.y;
      viewer.adjusted = true;
      renderStage();
    };
    const handlePointerDown = (event) => {
      if (event.button !== 0) return;
      viewer.pointers.set(event.pointerId, {
        x: event.clientX,
        y: event.clientY
      });
      if (viewer.pointers.size === 2) {
        beginPinch();
        frame.setPointerCapture?.(event.pointerId);
        return;
      }
      viewer.panGesture = {
        pointerId: event.pointerId,
        pointerType: event.pointerType,
        startClientX: event.clientX,
        startClientY: event.clientY,
        startPanX: viewer.panX,
        startPanY: viewer.panY
      };
      frame.setPointerCapture?.(event.pointerId);
    };
    const handlePointerMove = (event) => {
      if (!viewer.pointers.has(event.pointerId)) return;
      viewer.pointers.set(event.pointerId, {
        x: event.clientX,
        y: event.clientY
      });
      if (viewer.pinch && viewer.pointers.size >= 2) {
        if (event.cancelable) event.preventDefault();
        const points = [...viewer.pointers.values()];
        const first = points[0];
        const second = points[1];
        if (!first || !second) return;
        const distance = Math.hypot(first.x - second.x, first.y - second.y);
        if (distance <= 0 || viewer.pinch.startDistance <= 0) return;
        updatePinch(distance, (first.x + second.x) / 2, (first.y + second.y) / 2);
        return;
      }
      const gesture = viewer.panGesture;
      if (!gesture || gesture.pointerId !== event.pointerId || viewer.pinch) return;
      const deltaX = event.clientX - gesture.startClientX;
      const deltaY = event.clientY - gesture.startClientY;
      if (Math.hypot(deltaX, deltaY) < VIEWER_PAN_START_PX) return;
      if (event.cancelable) event.preventDefault();
      const nextPan = clampPan(
        gesture.startPanX + deltaX,
        gesture.startPanY + deltaY,
        viewer.zoom
      );
      viewer.panX = nextPan.x;
      viewer.panY = nextPan.y;
      viewer.adjusted = true;
      renderStage();
    };
    const handlePointerUp = (event) => {
      viewer.pointers.delete(event.pointerId);
      if (viewer.pinch) {
        if (viewer.pointers.size < 2) {
          viewer.pinch = null;
          viewer.panGesture = null;
          viewer.pointers.clear();
        }
        return;
      }
      const gesture = viewer.panGesture;
      viewer.panGesture = null;
      if (!gesture || gesture.pointerId !== event.pointerId) return;
      const deltaX = event.clientX - gesture.startClientX;
      const deltaY = event.clientY - gesture.startClientY;
      if (gesture.pointerType !== "mouse" && Math.abs(viewer.zoom - 1) < 1e-3 && deltaY > 88 && deltaY > Math.abs(deltaX) * 1.2)
        closeMermaidViewer(entry, { document: document2, window: window2 }, true);
    };
    const handleWheel = (event) => {
      event.preventDefault();
      const rect = frame.getBoundingClientRect();
      if (event.ctrlKey || event.metaKey) {
        const factor = Math.exp(-event.deltaY * 15e-4);
        applyZoom(viewer.zoom * factor, event.clientX - rect.left, event.clientY - rect.top);
        return;
      }
      const nextPan = clampPan(
        viewer.panX - event.deltaX,
        viewer.panY - event.deltaY,
        viewer.zoom
      );
      viewer.panX = nextPan.x;
      viewer.panY = nextPan.y;
      viewer.adjusted = true;
      renderStage();
    };
    const trapFocus = (event) => {
      const focusable = [
        ...dialog.querySelectorAll(
          'button:not([disabled]), [href], [tabindex]:not([tabindex="-1"])'
        )
      ];
      const first = focusable[0];
      const last = focusable[focusable.length - 1];
      if (!first || !last) return;
      if (event.shiftKey && document2.activeElement === first) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && document2.activeElement === last) {
        event.preventDefault();
        first.focus();
      }
    };
    const handleKeydown = (event) => {
      if (event.key === "Escape") {
        event.preventDefault();
        event.stopImmediatePropagation?.();
        closeMermaidViewer(entry, { document: document2, window: window2 }, true);
        return;
      }
      if (event.key === "Tab") trapFocus(event);
    };
    const viewerEvents = listeners();
    const preventContextMenu = (event) => event.preventDefault();
    viewerEvents.on(zoomOut, "click", () => changeZoom(-0.25));
    viewerEvents.on(zoomIn, "click", () => changeZoom(0.25));
    viewerEvents.on(close, "click", () => closeMermaidViewer(entry, { document: document2, window: window2 }, true));
    viewerEvents.on(frame, "pointerdown", handlePointerDown);
    viewerEvents.on(frame, "pointermove", handlePointerMove);
    viewerEvents.on(frame, "pointerup", handlePointerUp);
    viewerEvents.on(frame, "pointercancel", resetGesture);
    viewerEvents.on(frame, "wheel", handleWheel, { passive: false });
    viewerEvents.on(frame, "contextmenu", preventContextMenu);
    viewerEvents.on(window2, "keydown", handleKeydown, true);
    viewerEvents.on(window2, "resize", applySize);
    const ResizeObserverClass = window2.ResizeObserver || globalThis.ResizeObserver;
    if (typeof ResizeObserverClass === "function") {
      viewer.resizeObserver = new ResizeObserverClass(applySize);
      viewer.resizeObserver.observe(frame);
    }
    viewer.cleanup = () => {
      viewer.resizeObserver?.disconnect();
      viewerEvents.dispose();
      resetGesture();
    };
    viewer.resize = (size) => {
      viewer.naturalWidth = size.width;
      viewer.naturalHeight = size.height;
      applySize();
    };
    applySize();
    try {
      viewer.frameController = entry.mountViewerFrame(viewer);
    } catch {
      closeMermaidViewer(entry, { document: document2, window: window2 }, true);
      return;
    }
    queueMicrotask(() => {
      if (entry.viewer === viewer) close.focus({ preventScroll: true });
    });
  }
  function closeMermaidViewer(entry, { document: document2 }, restoreFocus = true) {
    const viewer = entry.viewer;
    if (!viewer) return;
    viewer.cleanup?.();
    viewer.frameController?.dispose();
    entry.viewer = null;
    viewer.dialog.remove();
    if (document2.body?.style) document2.body.style.overflow = viewer.previousBodyOverflow;
    if (restoreFocus && entry.diagram && entry.diagram.isConnected !== false && !entry.diagram.hidden)
      entry.diagram.focus({ preventScroll: true });
  }
  function createViewerTool(document2, kind, label) {
    const button = document2.createElement("button");
    button.className = "article-mermaid-viewer-tool";
    button.type = "button";
    button.setAttribute("aria-label", label);
    button.append(createViewerIcon(document2, kind));
    return button;
  }
  function createViewerIcon(document2, kind) {
    const namespace = "http://www.w3.org/2000/svg";
    const icon = document2.createElementNS(namespace, "svg");
    icon.setAttribute("viewBox", "0 0 24 24");
    icon.setAttribute("width", "18");
    icon.setAttribute("height", "18");
    icon.setAttribute("fill", "none");
    icon.setAttribute("stroke", "currentColor");
    icon.setAttribute("stroke-width", "2");
    icon.setAttribute("stroke-linecap", "round");
    icon.setAttribute("stroke-linejoin", "round");
    if (kind === "close") {
      const path = document2.createElementNS(namespace, "path");
      path.setAttribute("d", "M5 5l14 14M19 5L5 19");
      icon.append(path);
      return icon;
    }
    const circle = document2.createElementNS(namespace, "circle");
    circle.setAttribute("cx", "11");
    circle.setAttribute("cy", "11");
    circle.setAttribute("r", "7");
    const line = document2.createElementNS(namespace, "path");
    line.setAttribute("d", kind === "zoom-in" ? "M11 8v6M8 11h6M16 16l4 4" : "M8 11h6M16 16l4 4");
    icon.append(circle, line);
    return icon;
  }
  function diagramSize(size) {
    return size && [size.width, size.height].every(
      (value) => typeof value === "number" && Number.isFinite(value) && value > 0 && value <= 1e6
    ) ? { width: size.width, height: size.height } : { width: 800, height: 600 };
  }
  function fittedChartSize(width, height, availableWidth, availableHeight) {
    const fittedWidth = Math.max(1, availableWidth - VIEWER_PADDING * 2);
    const fittedHeight = Math.max(1, availableHeight - VIEWER_PADDING * 2);
    const fit = Math.min(fittedWidth / width, fittedHeight / height);
    return { width: Math.max(1, width * fit), height: Math.max(1, height * fit) };
  }
  function clampZoom(value) {
    return Math.min(VIEWER_MAX_ZOOM, Math.max(VIEWER_MIN_ZOOM, value));
  }
  function clampAxis(value, min, max) {
    if (max < min) return (min + max) / 2;
    return Math.min(max, Math.max(min, value));
  }

  // client/blog-home.mjs
  function createBlogHome({ mount }) {
    const events = listeners();
    const blogState = { tab: "overview", book: "", tags: /* @__PURE__ */ new Set(), enabled: true };
    const bindBlog = () => {
      events.dispose();
      const home = mount?.querySelector("[data-blog-home]");
      if (!home) return;
      const tabs = [...home.querySelectorAll("[data-blog-tab]")];
      const panels = [...home.querySelectorAll("[data-blog-panel]")];
      const books = [...home.querySelectorAll("[data-book-panel]")];
      const tagLinks = [...home.querySelectorAll("[data-blog-tag]")];
      const rows = [...home.querySelectorAll("[data-blog-post]")].map((node) => ({
        node,
        tags: JSON.parse(node.dataset.postTags)
      }));
      const enabled = home.querySelector("[data-tag-enabled]");
      const clear = home.querySelector("[data-tag-clear]");
      const status = home.querySelector("[data-tag-status]");
      const empty = home.querySelector("[data-tag-empty]");
      home.querySelector("[data-blog-tabs]").setAttribute("role", "tablist");
      home.querySelector("[data-blog-controls]").hidden = false;
      const setHash = (value) => {
        try {
          const url = new URL(location.href);
          url.hash = encodeURIComponent(value);
          if (url.hash !== location.hash) history.pushState(null, "", url);
        } catch {
        }
      };
      const plainClick = (event) => !event.defaultPrevented && event.button === 0 && !event.metaKey && !event.ctrlKey && !event.shiftKey && !event.altKey;
      const show = (tab, book = "", sync = false) => {
        if (!tabs.some((node) => node.dataset.blogTab === tab)) tab = "overview";
        const selectedBook = books.find((node) => node.id === book);
        if (!selectedBook) book = "";
        blogState.tab = tab;
        blogState.book = book;
        home.dataset.blogActiveTab = tab;
        tabs.forEach((node) => {
          const selected = node.dataset.blogTab === tab;
          node.setAttribute("role", "tab");
          node.setAttribute("aria-controls", node.dataset.blogTab);
          node.setAttribute("aria-selected", String(selected));
          node.tabIndex = selected ? 0 : -1;
        });
        panels.forEach((node) => {
          node.hidden = node.dataset.blogPanel !== tab;
          node.setAttribute("role", "tabpanel");
          node.setAttribute("aria-labelledby", "blog-tab-" + node.dataset.blogPanel);
          node.tabIndex = 0;
        });
        books.forEach((node) => node.hidden = node.id !== book);
        home.querySelector("[data-book-shelf]").hidden = Boolean(book);
        home.querySelector("[data-books-heading]").hidden = !book;
        home.querySelector("[data-books-title]").textContent = selectedBook?.dataset.bookTitle || "";
        home.querySelector("[data-books-count]").textContent = selectedBook ? selectedBook.dataset.bookCount + "개 글" : "";
        home.querySelector("[data-books-period]").textContent = selectedBook?.dataset.bookPeriod || "";
        home.querySelector("[data-books-back]").setAttribute(
          "aria-label",
          (selectedBook ? selectedBook.dataset.bookTitle + " · " : "") + "Books 목차로 돌아가기"
        );
        home.querySelectorAll("[data-blog-book]").forEach((node) => {
          if (node.dataset.blogBook === book) node.setAttribute("aria-current", "true");
          else node.removeAttribute("aria-current");
        });
        if (sync) setHash(book || tab);
      };
      const syncBlogHash = () => {
        let hash = location.hash.slice(1);
        try {
          hash = decodeURIComponent(hash);
        } catch {
        }
        if (books.some((node) => node.id === hash)) show("books", hash);
        else if (!hash) show(home.dataset.blogDefaultTab || "overview");
        else if (tabs.some((node) => node.dataset.blogTab === hash)) show(hash);
        else if ([...home.querySelectorAll(".home-introduction [id]")].some(
          (node) => node.id === hash
        ))
          show("about-me");
        else show(blogState.tab, blogState.book);
      };
      tabs.forEach((node, index) => {
        events.on(node, "click", (event) => {
          if (!plainClick(event)) return;
          event.preventDefault();
          show(node.dataset.blogTab, "", true);
        });
        events.on(node, "keydown", (event) => {
          let next;
          if (event.key === "ArrowRight") next = (index + 1) % tabs.length;
          else if (event.key === "ArrowLeft") next = (index + tabs.length - 1) % tabs.length;
          else if (event.key === "Home") next = 0;
          else if (event.key === "End") next = tabs.length - 1;
          else if (event.key === " ") {
            event.preventDefault();
            show(node.dataset.blogTab, "", true);
            return;
          } else return;
          event.preventDefault();
          show(tabs[next].dataset.blogTab, "", true);
          tabs[next].focus();
        });
      });
      home.querySelectorAll("[data-blog-book]").forEach(
        (node) => events.on(node, "click", (event) => {
          if (!plainClick(event)) return;
          event.preventDefault();
          show("books", node.dataset.blogBook, true);
          books.find((book) => book.id === node.dataset.blogBook)?.focus();
        })
      );
      home.querySelectorAll("[data-books-back]").forEach(
        (node) => events.on(node, "click", (event) => {
          if (!plainClick(event)) return;
          event.preventDefault();
          const current = blogState.book;
          show("books", "", true);
          [...home.querySelectorAll("[data-book-shelf] [data-blog-book]")].find((book) => book.dataset.blogBook === current)?.focus();
        })
      );
      events.on(home.querySelector("[data-blog-open-posts]"), "click", (event) => {
        event.preventDefault();
        show("posts", "", true);
        tabs.find((node) => node.dataset.blogTab === "posts")?.focus();
      });
      const filter = () => {
        enabled.checked = blogState.enabled;
        clear.disabled = blogState.tags.size === 0;
        tagLinks.forEach((node) => {
          node.setAttribute("role", "button");
          node.setAttribute("aria-pressed", String(blogState.tags.has(node.dataset.blogTag)));
        });
        let count = 0;
        rows.forEach(({ node, tags }) => {
          node.hidden = blogState.enabled && blogState.tags.size > 0 && !tags.some((tag) => blogState.tags.has(tag));
          if (!node.hidden) count++;
        });
        home.querySelectorAll("[data-docs-group]").forEach(
          (node) => node.hidden = ![...node.querySelectorAll("[data-blog-post]")].some(
            (row) => !row.hidden
          )
        );
        empty.hidden = count !== 0 || rows.length === 0;
        status.textContent = (blogState.enabled ? blogState.tags.size ? "필터 적용" : "전체" : "필터 꺼짐 · 전체") + " " + count + "개 글 / " + rows.length + "개";
      };
      tagLinks.forEach((node) => {
        events.on(node, "click", (event) => {
          event.preventDefault();
          const tag = node.dataset.blogTag;
          blogState.tags.has(tag) ? blogState.tags.delete(tag) : blogState.tags.add(tag);
          filter();
        });
        events.on(node, "keydown", (event) => {
          if (event.key === " ") {
            event.preventDefault();
            node.click();
          }
        });
      });
      events.on(enabled, "change", () => {
        blogState.enabled = enabled.checked;
        filter();
      });
      events.on(clear, "click", () => {
        blogState.tags.clear();
        filter();
      });
      events.on(window, "hashchange", () => syncBlogHash());
      syncBlogHash();
      filter();
    };
    return {
      bind: bindBlog,
      dispose: () => {
        events.dispose();
      }
    };
  }

  // client/discussions.mjs
  var reactionSymbols = {
    THUMBS_UP: "👍",
    THUMBS_DOWN: "👎",
    LAUGH: "😄",
    HOORAY: "🎉",
    CONFUSED: "😕",
    HEART: "❤️",
    ROCKET: "🚀",
    EYES: "👀"
  };
  function updateCounts(section, discussion) {
    if (!discussion) return;
    for (const [field, count] of [
      ["reactionCount", discussion.reactionCount],
      ["commentCount", discussion.totalCommentCount]
    ]) {
      if (Number.isSafeInteger(count) && count >= 0) section.dataset[field] = String(count);
    }
    section.dataset.reactionSummary = Object.entries(reactionSymbols).flatMap(([key, emoji]) => {
      const count = discussion.reactions?.[key]?.count;
      return Number.isSafeInteger(count) && count > 0 ? [emoji + " " + count] : [];
    }).join(" · ");
    section.dispatchEvent(new Event("layall:discussion-counts"));
  }
  function discussionTheme(config2, root, system) {
    const name = Object.hasOwn(config2.themes, root.dataset.theme) ? root.dataset.theme : "layall";
    const mode = root.dataset.colorMode === "dark" || root.dataset.colorMode === "system" && system.matches ? "dark" : "light";
    return config2.themes[name][mode];
  }
  function mountDiscussion(config2) {
    const events = listeners(), frameEvents = listeners(), scriptEvents = listeners();
    let disposed = false, observedFrame;
    const root = document.documentElement;
    const holder = document.querySelector("[data-post-discussion]");
    const container = holder?.querySelector(".giscus");
    if (!container || holder.dataset.giscusMounted === "true") return;
    holder.dataset.giscusMounted = "true";
    const status = holder.querySelector("[data-discussion-status]");
    const retry = holder.querySelector("[data-discussion-retry]");
    const system = window.matchMedia("(prefers-color-scheme: dark)");
    const themeUrl = () => discussionTheme(config2, root, system);
    const frame = () => container.querySelector("iframe.giscus-frame");
    let lastTheme = "";
    const sync = (force = false) => {
      if (disposed) return;
      const target = frame();
      const theme = themeUrl();
      if (!target?.contentWindow || !force && theme === lastTheme) return;
      target.contentWindow.postMessage(
        { giscus: { setConfig: { theme } } },
        "https://giscus.app"
      );
      lastTheme = theme;
    };
    const appearance = new MutationObserver(() => sync());
    appearance.observe(root, {
      attributes: true,
      attributeFilter: ["data-theme", "data-color-mode"]
    });
    const frames = new MutationObserver(() => {
      const target = frame();
      if (target !== observedFrame) {
        frameEvents.dispose();
        observedFrame = target;
        frameEvents.on(target, "load", () => sync(true));
        sync(true);
      }
    });
    frames.observe(container, { childList: true });
    events.on(system, "change", () => sync());
    events.on(window, "message", (event) => {
      if (disposed || event.origin !== "https://giscus.app" || event.source !== frame()?.contentWindow || !event.data?.giscus)
        return;
      updateCounts(holder, event.data.giscus.discussion);
      if (event.data.giscus.error) {
        status.hidden = false;
        status.textContent = "댓글을 불러오지 못했습니다. 잠시 후 페이지를 새로고침해 주세요.";
      } else if (event.data.giscus.discussion || Number.isFinite(event.data.giscus.resizeHeight)) {
        status.hidden = true;
        sync();
      }
    });
    const start = () => {
      if (disposed || frame() || holder.querySelector("script[data-layall-giscus]")) return;
      scriptEvents.dispose();
      retry.hidden = true;
      status.hidden = false;
      status.textContent = "댓글·반응 불러오는 중…";
      const script = document.createElement("script");
      script.src = "https://giscus.app/client.js";
      script.async = true;
      script.crossOrigin = "anonymous";
      const attributes = {
        "data-layall-giscus": "true",
        "data-repo": config2.repo,
        "data-repo-id": config2.repoId,
        "data-category": config2.category,
        "data-category-id": config2.categoryId,
        "data-mapping": "number",
        "data-term": String(config2.post.number),
        "data-reactions-enabled": "1",
        "data-emit-metadata": "1",
        "data-input-position": "top",
        "data-theme": themeUrl(),
        "data-lang": config2.lang
      };
      for (const [name, value] of Object.entries(attributes)) script.setAttribute(name, value);
      scriptEvents.on(script, "error", () => {
        if (disposed) return;
        script.remove();
        status.hidden = false;
        status.textContent = "댓글 서비스를 연결하지 못했습니다. 연결을 확인하고 다시 시도해 주세요.";
        retry.hidden = false;
      });
      holder.append(script);
    };
    events.on(retry, "click", start);
    start();
    return () => {
      if (disposed) return;
      disposed = true;
      appearance.disconnect();
      frames.disconnect();
      events.dispose();
      frameEvents.dispose();
      scriptEvents.dispose();
      holder.querySelector("script[data-layall-giscus]")?.remove();
      container.replaceChildren();
      delete holder.dataset.giscusMounted;
    };
  }

  // client/navigation-data.mjs
  function navigationPath(href, postPrefix, origin) {
    const url = new URL(href, origin);
    const segment = url.pathname.slice(postPrefix.length);
    if (!/^https?:$/.test(url.protocol) || url.origin !== origin || !url.pathname.startsWith(postPrefix) || !/^[a-z0-9][a-z0-9-]{0,127}\/$/.test(segment) || url.search || url.hash || url.username || url.password)
      throw new Error("Invalid navigation link");
    return url.pathname;
  }
  function validateNavigation(data, postPrefix, origin) {
    if (!data || data.format !== "layall-docs-navigation" || data.version !== 1)
      throw new Error("Invalid navigation");
    const paths = /* @__PURE__ */ new Set();
    let count = 0;
    const branch = (nodes, depth = 0) => {
      if (!Array.isArray(nodes) || depth > 128) throw new Error("Invalid navigation");
      for (const node of nodes) {
        if (!node || typeof node.label !== "string" || ++count > 5e4)
          throw new Error("Invalid navigation");
        if (typeof node.href === "string") {
          const path = navigationPath(node.href, postPrefix, origin);
          if (paths.has(path) || node.children !== void 0)
            throw new Error("Invalid navigation link");
          paths.add(path);
        } else branch(node.children, depth + 1);
      }
    };
    branch(data.tree);
    bookGroups(data.books, postPrefix, origin);
    return data;
  }
  function bookGroups(books, postPrefix, origin) {
    if (!Array.isArray(books)) throw new Error("Invalid book navigation");
    const paths = /* @__PURE__ */ new Set();
    const groups = books.map((book) => {
      if (!Array.isArray(book)) throw new Error("Invalid book navigation");
      return book.map((entry) => {
        if (typeof entry?.label !== "string" || typeof entry.href !== "string" || paths.size >= 5e4)
          throw new Error("Invalid book link");
        const path = navigationPath(entry.href, postPrefix, origin);
        if (paths.has(path)) throw new Error("Invalid book link");
        paths.add(path);
        return { label: entry.label, href: path };
      });
    });
    return groups;
  }
  function postDirectory(current) {
    const path = current.endsWith("/index.html") ? current.slice(0, -10) : current;
    return path.endsWith("/") ? path : path + "/";
  }
  function bookNeighbors(books, current, postPrefix, origin) {
    const groups = bookGroups(books, postPrefix, origin);
    const pathname = postDirectory(current);
    const group = groups.find((book) => book.some((entry) => entry.href === pathname));
    const index = group?.findIndex((entry) => entry.href === pathname) ?? -1;
    return index < 0 ? null : { entries: group, index, prev: group[index - 1] ?? null, next: group[index + 1] ?? null };
  }

  // client/docs-navigation.mjs
  function createDocsNavigation({ config: config2, root, mount }) {
    let docsRequest, activeController;
    let disposed = false, generation = 0, timeout;
    const loadingDocs = /* @__PURE__ */ new WeakSet();
    const loadedDocs = /* @__PURE__ */ new WeakSet();
    const docsResource = config2.docsResource;
    const postPrefix = config2.postPrefix;
    const requestDocs = (descriptor) => {
      if (disposed) throw new Error("Navigation disposed");
      const url = new URL(descriptor, location.href);
      if (!/^https?:$/.test(url.protocol) || url.origin !== location.origin || url.pathname !== docsResource || url.search || url.hash || url.username || url.password)
        throw new Error("Invalid navigation resource");
      if (!docsRequest) {
        const controller = new AbortController();
        activeController = controller;
        const requestTimeout = setTimeout(() => controller.abort(), 8e3);
        timeout = requestTimeout;
        const request = (async () => {
          const response = await fetch(url.href, {
            mode: "same-origin",
            credentials: "omit",
            redirect: "error",
            cache: "no-cache",
            signal: controller.signal
          });
          if (!response.ok || response.url !== url.href)
            throw new Error("Navigation unavailable");
          const text = await response.text();
          if (text.length > 8 * 1024 * 1024) throw new Error("Navigation too large");
          if (disposed || controller.signal.aborted) throw new Error("Navigation cancelled");
          const data = validateNavigation(JSON.parse(text), postPrefix, location.origin);
          if (location.pathname.startsWith(postPrefix) && !bookNeighbors(data.books, location.pathname, postPrefix, location.origin))
            throw new Error("Book not found");
          return data;
        })().catch((error) => {
          if (docsRequest === request) docsRequest = null;
          throw error;
        }).finally(() => {
          clearTimeout(requestTimeout);
          if (activeController === controller) {
            activeController = null;
            timeout = void 0;
          }
        });
        docsRequest = request;
      }
      return docsRequest;
    };
    const docsTree = (entries) => {
      const current = location.pathname.endsWith("/index.html") ? location.pathname.slice(0, -10) : location.pathname;
      const branch = (nodes) => {
        const list = document.createElement("ul");
        for (const node of nodes) {
          const li = document.createElement("li");
          if (typeof node.href === "string") {
            const path = navigationPath(node.href, postPrefix, location.origin);
            const link = document.createElement("a");
            link.href = path;
            link.textContent = node.label;
            if (path === current) link.setAttribute("aria-current", "page");
            li.append(link);
          } else {
            const label = document.createElement("span");
            label.textContent = node.label;
            li.append(label, branch(node.children));
          }
          list.append(li);
        }
        return list;
      };
      return branch(entries);
    };
    const loadDocs = async (nav) => {
      if (disposed || !nav || loadingDocs.has(nav) || loadedDocs.has(nav)) return;
      const tree = nav.querySelector("[data-docs-tree]");
      const status = nav.querySelector("[data-docs-status]");
      if (!tree || !status) return;
      const mounted = generation;
      const current = () => !disposed && mounted === generation && nav.isConnected && mount.contains(nav);
      loadingDocs.add(nav);
      tree.setAttribute("aria-busy", "true");
      let request;
      try {
        request = requestDocs(nav.dataset.docsResource);
        const entries = await request;
        if (!current()) return;
        tree.replaceChildren(docsTree(entries.tree));
        loadedDocs.add(nav);
        status.textContent = "";
      } catch {
        if (docsRequest === request) docsRequest = null;
        if (current())
          status.textContent = "목록을 불러오지 못했습니다. 전체 문서에서 글을 확인하세요.";
      } finally {
        tree.removeAttribute("aria-busy");
        loadingDocs.delete(nav);
      }
    };
    const bindDocs = () => {
      if (root.dataset.theme === "docs")
        mount?.querySelectorAll("[data-docs-resource]").forEach(loadDocs);
    };
    return {
      bind: bindDocs,
      invalidate() {
        generation++;
      },
      loadBooks: async () => (await requestDocs(docsResource)).books,
      dispose() {
        disposed = true;
        generation++;
        clearTimeout(timeout);
        activeController?.abort();
      }
    };
  }

  // client/home-widgets.mjs
  function createHomeWidgets({ mount }) {
    const events = listeners();
    let selectedReaction = "+1", selectedYear;
    const bindReactions = () => {
      const section = document.querySelector("[data-reaction-ranking]");
      if (!section) return;
      const select = (key) => {
        selectedReaction = key;
        section.querySelectorAll("[data-reaction-kind]").forEach(
          (button) => button.setAttribute("aria-pressed", String(button.dataset.reactionKind === key))
        );
        section.querySelectorAll("[data-reaction-panel]").forEach((panel) => panel.hidden = panel.dataset.reactionPanel !== key);
      };
      section.querySelectorAll("[data-reaction-kind]").forEach(
        (button) => events.on(button, "click", () => select(button.dataset.reactionKind))
      );
      select(selectedReaction);
    };
    const bindHeatmap = () => {
      const section = mount?.querySelector("[data-heatmap]");
      if (!section) return;
      const picker = section.querySelector("[data-heatmap-year-picker]");
      const summary = picker?.querySelector("[data-heatmap-year-label]");
      const total = section.querySelector("[data-heatmap-total]");
      const options = [...section.querySelectorAll("[data-heatmap-year-option]")];
      const panels = [...section.querySelectorAll("[data-heatmap-panel]")];
      if (!picker || !summary || !total || !options.length || !panels.length) return;
      const syncExpanded = () => summary.setAttribute("aria-expanded", String(picker.open));
      const select = (year) => {
        const panel = panels.find((node) => node.dataset.heatmapPanel === year);
        if (!panel) return;
        selectedYear = year;
        summary.textContent = year;
        summary.setAttribute("aria-controls", panel.id);
        total.textContent = panel.dataset.heatmapTotal + "개 글";
        panels.forEach((node) => node.hidden = node !== panel);
        options.forEach(
          (node) => node.setAttribute("aria-selected", String(node.dataset.heatmapYearOption === year))
        );
        picker.open = false;
        syncExpanded();
      };
      options.forEach(
        (option) => events.on(option, "click", () => select(option.dataset.heatmapYearOption))
      );
      events.on(picker, "toggle", syncExpanded);
      const available = options.filter(
        (option) => panels.some((panel) => panel.dataset.heatmapPanel === option.dataset.heatmapYearOption)
      );
      select(
        available.find((option) => option.dataset.heatmapYearOption === selectedYear)?.dataset.heatmapYearOption ?? available.find((option) => option.getAttribute("aria-selected") === "true")?.dataset.heatmapYearOption ?? available[0]?.dataset.heatmapYearOption
      );
    };
    return {
      bind() {
        events.dispose();
        bindHeatmap();
        bindReactions();
      },
      dispose: () => events.dispose()
    };
  }

  // client/navigation.mjs
  function mountNavigation({ nav, navToggle, palettePickers }) {
    const events = listeners();
    const tocToggle = document.querySelector("[data-post-toc-toggle]");
    const tocPanel = document.querySelector("[data-post-toc-panel]");
    const tocClose = document.querySelector("[data-post-toc-close]");
    const closeNav = (restore = false) => {
      palettePickers.forEach((picker) => picker.close());
      if (nav?.dataset.open !== "true") return;
      nav.dataset.open = "false";
      navToggle?.setAttribute("aria-expanded", "false");
      if (restore) navToggle?.focus();
    };
    const closeToc = (restore = false) => {
      if (tocPanel?.dataset.open !== "true") return;
      const hadFocus = tocPanel.contains(document.activeElement);
      tocPanel.dataset.open = "false";
      tocPanel.setAttribute("aria-hidden", "true");
      tocToggle?.setAttribute("aria-expanded", "false");
      if (restore || hadFocus) tocToggle?.focus({ preventScroll: true });
    };
    events.on(window, "layall:reading", () => {
      closeNav();
      closeToc();
    });
    events.on(navToggle, "click", () => {
      if (nav?.dataset.open === "true") closeNav();
      else if (nav) {
        nav.dataset.open = "true";
        navToggle.setAttribute("aria-expanded", "true");
        closeToc();
      }
    });
    events.on(tocToggle, "click", () => {
      const open = tocPanel?.dataset.open !== "true";
      closeNav();
      if (!tocPanel) return;
      tocPanel.dataset.open = String(open);
      tocPanel.setAttribute("aria-hidden", String(!open));
      tocToggle.setAttribute("aria-expanded", String(open));
      if (open) (tocPanel.querySelector("a") || tocPanel).focus();
    });
    events.on(tocClose, "click", () => closeToc(true));
    tocPanel?.querySelectorAll('a[href^="#"]').forEach(
      (link) => events.on(link, "click", () => {
        tocPanel.querySelectorAll('[aria-current="location"]').forEach((active) => active.removeAttribute("aria-current"));
        link.setAttribute("aria-current", "location");
        closeToc();
        const heading = document.getElementById(decodeURIComponent(link.hash.slice(1)));
        if (heading) {
          heading.setAttribute("tabindex", "-1");
          heading.focus({ preventScroll: true });
        }
      })
    );
    events.on(document, "click", (event) => {
      if (tocPanel?.dataset.open === "true" && !tocPanel.contains(event.target) && !tocToggle?.contains(event.target))
        closeToc();
      if (nav?.dataset.open === "true" && !nav.contains(event.target) && !navToggle?.contains(event.target) && !palettePickers.some((picker) => picker.contains(event.target)))
        closeNav();
    });
    events.on(document, "keydown", (event) => {
      if (event.key === "Escape") {
        const tocWasOpen = tocPanel?.dataset.open === "true";
        const navWasOpen = nav?.dataset.open === "true";
        closeToc(tocWasOpen);
        closeNav(!tocWasOpen && navWasOpen);
      }
      if (event.key === "/" && !/INPUT|TEXTAREA|SELECT/.test(document.activeElement?.tagName)) {
        const input = document.querySelector("[data-search-input]");
        if (input) {
          event.preventDefault();
          input.focus();
        }
      }
    });
    return {
      dispose() {
        events.dispose();
        closeNav();
        closeToc();
      }
    };
  }

  // client/reader-library.mjs
  function readerLibrary(window2, home, title) {
    const base = new URL(home).pathname.replace(/\/?$/, "/");
    const prefix = "layall:feldspar:v1:" + base + ":";
    const path = postDirectory(window2.location.pathname);
    const key = prefix + path;
    function read(storageKey = key) {
      const raw = window2.localStorage.getItem(storageKey);
      if (!raw) return null;
      let entry;
      try {
        entry = JSON.parse(raw);
      } catch {
        return null;
      }
      if (typeof entry?.title !== "string" || !Array.isArray(entry.groups)) return null;
      return {
        title: entry.title,
        bookmark: entry.bookmark === true,
        groups: entry.groups.filter((name) => typeof name === "string" && name.length > 0)
      };
    }
    function change(name = "", add = false) {
      const entry = read(key) || { bookmark: false, groups: [] };
      entry.title = title;
      if (!name) entry.bookmark = !entry.bookmark;
      else if (entry.groups.includes(name)) {
        if (!add) entry.groups = entry.groups.filter((item) => item !== name);
      } else entry.groups.push(name);
      if (entry.bookmark || entry.groups.length) window2.localStorage.setItem(key, JSON.stringify(entry));
      else window2.localStorage.removeItem(key);
      return entry;
    }
    return { base, prefix, read, change };
  }

  // client/reader-bookmark.mjs
  function mountReaderBookmark(button, status, window2, home, title) {
    const library = readerLibrary(window2, home, title);
    const events = listeners();
    const sync = (toggle = false) => {
      try {
        const entry = toggle ? library.change() : library.read();
        button.setAttribute("aria-pressed", String(!!entry?.bookmark));
        status.textContent = "";
      } catch {
        if (toggle) status.textContent = "북마크를 저장할 수 없습니다.";
      }
    };
    button.hidden = false;
    sync();
    events.on(button, "click", () => sync(true));
    events.on(window2, "storage", (event) => {
      if (event.key === null || event.key.startsWith(library.prefix)) sync();
    });
    events.on(window2, "pageshow", () => sync());
    return () => {
      events.dispose();
      button.hidden = true;
      status.textContent = "";
    };
  }

  // client/brumal-reader.mjs
  function mountBrumalBookmark(scope, { document: document2, window: window2 }) {
    const button = scope.querySelector("[data-brumal-bookmark]");
    if (!button) return () => {
    };
    const home = document2.querySelector(".site-header .brand").href;
    const title = scope.hasAttribute("data-protected-post") ? "보호된 글" : scope.querySelector("h1").textContent;
    return mountReaderBookmark(button, scope.querySelector(".brumal-status"), window2, home, title);
  }
  function mountBrumalRelated(article, config2, { document: document2, window: window2 }) {
    const host = article?.querySelector("[data-brumal-related]");
    if (!host) return null;
    let active = false;
    let rendered = false;
    let generation = 0;
    let observer, controller;
    const fallback = host.querySelector("a");
    const fill = async (request) => {
      let entries;
      try {
        controller = new AbortController();
        const response = await window2.fetch(host.dataset.brumalRelated, {
          mode: "same-origin",
          credentials: "omit",
          redirect: "error",
          cache: "no-cache",
          signal: controller.signal
        });
        if (!response.ok) return;
        entries = await response.json();
      } catch {
        return;
      }
      if (request !== generation || !active || !Array.isArray(entries)) return;
      const rows = [];
      const current = postDirectory(window2.location.pathname);
      const index = entries.findIndex((entry) => entry?.href === current);
      for (let offset = 1; offset <= entries.length; offset++) {
        const entry = entries[(index + offset) % entries.length];
        if (!entry || entry.href === current || typeof entry.title !== "string") continue;
        const link = document2.createElement("a");
        try {
          link.href = navigationPath(entry.href, config2.postPrefix, window2.location.origin);
        } catch {
          continue;
        }
        link.className = "brumal-row";
        const thumbnail = document2.createElement("span");
        thumbnail.className = "brumal-thumb";
        if (typeof entry.thumbnail === "string" && entry.thumbnail.startsWith(config2.homeUrl + "assets/posts/")) {
          const image = document2.createElement("img");
          image.alt = "";
          image.loading = "lazy";
          image.src = entry.thumbnail;
          thumbnail.append(image);
        }
        const copy3 = document2.createElement("span");
        const title = document2.createElement("strong");
        title.textContent = entry.title;
        copy3.append(title);
        if (typeof entry.excerpt === "string" && entry.excerpt) {
          const excerpt = document2.createElement("small");
          excerpt.textContent = entry.excerpt;
          copy3.append(excerpt);
        }
        link.append(thumbnail, copy3);
        rows.push(link);
        if (rows.length === 3) break;
      }
      host.replaceChildren(...rows);
      host.hidden = !rows.length;
      rendered = true;
    };
    const dispose = () => {
      generation++;
      controller?.abort();
      observer?.disconnect();
      observer = null;
      active = false;
    };
    return {
      refresh() {
        const enabled = document2.documentElement.dataset.theme === "brumal";
        if (enabled === active) return;
        if (!enabled) return dispose();
        active = true;
        if (rendered) return;
        const request = ++generation;
        if (!window2.IntersectionObserver) {
          void fill(request);
        } else {
          observer = new window2.IntersectionObserver((entries) => {
            if (request !== generation || !entries.some((entry) => entry.isIntersecting)) return;
            observer.disconnect();
            void fill(request);
          }, { rootMargin: "320px" });
          observer.observe(host);
        }
      },
      dispose() {
        dispose();
        host.replaceChildren(fallback);
        host.hidden = false;
      }
    };
  }

  // client/narration.mjs
  function nextPhrase(text, start) {
    const rest = text.slice(start, start + 180).replace(/[\uD800-\uDBFF]$/, "");
    if (start + rest.length === text.length) return rest;
    const sentence = rest.match(/^.*[.!?。！？]\s*/u);
    const word = rest.match(/^.*\s+/u);
    return sentence?.[0] || word?.[0] || rest || text[start];
  }
  function createNarration({ window: window2, text, language, deviceOnly, position = 0, onChange, onError }) {
    const speech = window2.speechSynthesis;
    if (!speech || !window2.SpeechSynthesisUtterance || !text.length) return null;
    let cursor = position >= 0 && position < text.length ? position : 0;
    let current = null;
    let complete = false;
    const changed = () => onChange({ position: cursor, playing: !!current, complete });
    const stop = (reset = false) => {
      const speaking = !!current;
      current = null;
      if (speaking) speech.cancel();
      if (reset) {
        cursor = 0;
        complete = false;
      }
      changed();
    };
    const play = () => {
      if (current) return;
      const voice = deviceOnly && speech.getVoices().find(
        (item) => item.localService && item.lang.toLowerCase().split(/[-_]/)[0] === language.toLowerCase().split(/[-_]/)[0]
      );
      if (deviceOnly && !voice) return onError("voice");
      if (complete) {
        cursor = 0;
        complete = false;
      }
      const next = () => {
        while (cursor < text.length && /\s/u.test(text[cursor])) cursor++;
        if (cursor >= text.length) {
          current = null;
          complete = true;
          changed();
          return;
        }
        const start = cursor;
        const phrase = nextPhrase(text, start);
        const utterance = new window2.SpeechSynthesisUtterance(phrase);
        utterance.lang = language;
        if (voice) utterance.voice = voice;
        current = utterance;
        utterance.onboundary = (event) => {
          if (current !== utterance || !Number.isInteger(event.charIndex)) return;
          cursor = start + Math.min(phrase.length, Math.max(0, event.charIndex));
          changed();
        };
        utterance.onend = () => {
          if (current !== utterance) return;
          cursor = start + phrase.length;
          next();
        };
        const fail = () => {
          if (current !== utterance) return;
          current = null;
          changed();
          onError("speech");
        };
        utterance.onerror = fail;
        changed();
        try {
          speech.speak(utterance);
        } catch {
          fail();
        }
      };
      next();
    };
    window2.addEventListener("pagehide", stopOnHide);
    function stopOnHide() {
      stop();
    }
    changed();
    return {
      toggle() {
        if (current) stop();
        else play();
      },
      stop,
      dispose() {
        window2.removeEventListener("pagehide", stopOnHide);
        stop();
      }
    };
  }
  function narrationText(body) {
    return body.innerText.replace(/\s+/gu, " ").trim();
  }

  // client/reader-actions.mjs
  var symbols = {
    headphones: '<path d="M3 14v-2a9 9 0 0 1 18 0v2"/><rect x="2" y="12" width="5" height="9" rx="2.5"/><rect x="17" y="12" width="5" height="9" rx="2.5"/>',
    pause: '<path fill="currentColor" stroke="none" d="M6 4h4v16H6zm8 0h4v16h-4z"/>',
    close: '<path d="m5 5 14 14M19 5 5 19"/>',
    arrowBack: '<path d="M20 12H4m7-7-7 7 7 7"/>',
    previous: '<path d="m15 3-9 9 9 9"/>',
    listen: '<path d="m5 3 15 9-15 9z"/>',
    stop: '<rect x="5" y="5" width="14" height="14" rx="1"/>',
    more: '<g fill="currentColor" stroke="none"><circle cx="3" cy="12" r="2.25"/><circle cx="12" cy="12" r="2.25"/><circle cx="21" cy="12" r="2.25"/></g>',
    remove: '<path d="M3 6h18M9 6V3h6v3M5 7l1 14h12l1-14M10 10v7m4-7v7"/>',
    archive: '<rect x="3" y="3" width="18" height="5" rx="1"/><path d="M5 8v12h14V8M9 12h6"/>',
    back: '<path d="m5 9 7 7 7-7"/>',
    comment: '<path d="M21 11.3c0 4.7-4 8.3-9 8.3a10 10 0 0 1-3.4-.6L3 21l1.5-5A7.8 7.8 0 0 1 3 11.3C3 6.7 7 3 12 3s9 3.7 9 8.3Z"/>',
    reaction: '<path d="m4 13 3.3 2.8-3.6-6.3a1.3 1.3 0 0 1 2.2-1.4l3.6 5.3-3.8-7a1.3 1.3 0 0 1 2.3-1.3l4.3 6.8-2.9-6.4a1.3 1.3 0 0 1 2.3-1.1l4.5 8.1.2-3.6a1.4 1.4 0 0 1 2.8.2l-.1 5a7 7 0 0 1-11.3 5.3l-5.3-4.6A1.3 1.3 0 0 1 4 13Z"/><path d="m16 2 1-1m2 4 2-1"/>',
    bookmark: '<path d="M6 3.5h12v17l-6-4-6 4z"/>',
    link: '<path d="m9 15 6-6m-3-2 2-2a4.3 4.3 0 0 1 6.1 6.1l-3.5 3.5a4.3 4.3 0 0 1-6.1 0m1.5 2.4-2 2a4.3 4.3 0 0 1-6.1-6.1l3.5-3.5a4.3 4.3 0 0 1 6.1 0"/>',
    muted: '<path d="M3 9h4l5-4v14l-5-4H3zM16 9l5 6m0-6-5 6"/>',
    sound: '<path d="M3 9h4l5-4v14l-5-4H3zM16 8a6 6 0 0 1 0 8m3-11a10 10 0 0 1 0 14"/>',
    share: '<path d="M12 15V3m-5 5 5-5 5 5M4.5 14v5a2 2 0 0 0 2 2h11a2 2 0 0 0 2-2v-5"/>',
    video: '<rect x="3" y="5" width="18" height="14" rx="3"/><path fill="currentColor" stroke="none" d="m10 9 5 3-5 3z"/>',
    collection: '<rect x="3.5" y="3.5" width="7" height="7" rx="2"/><rect x="13.5" y="3.5" width="7" height="7" rx="2"/><rect x="3.5" y="13.5" width="7" height="7" rx="2"/><path d="M17 14v6m-3-3h6"/>'
  };
  var readerIcon = (name) => `<svg viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">${symbols[name]}</svg>`;
  function articleDiscussion(scope) {
    const section = scope.querySelector(".discussion-thread");
    return section?.querySelector(".giscus, iframe.giscus-frame") ? section : null;
  }
  function focusArticleDiscussion(section) {
    const frame = section.querySelector("iframe.giscus-frame");
    if (!frame) section.tabIndex = -1;
    section.scrollIntoView({ block: "start" });
    (frame || section).focus({ preventScroll: true });
  }
  function mountReaderShare(button, window2, title, notify, copyButton) {
    let disposed = false;
    const url = window2.location.origin + postDirectory(window2.location.pathname);
    const english = /^en\b/i.test(window2.document?.documentElement.lang);
    const copyLink = async () => {
      try {
        await window2.navigator.clipboard.writeText(url);
        if (!disposed) notify(english ? "Link copied." : "글 주소를 복사했습니다.");
      } catch {
        if (!disposed) window2.prompt(english ? "Article link" : "공유할 글 주소", url);
      }
    };
    const share = async () => {
      if (window2.navigator.share) {
        try {
          await window2.navigator.share({ title, url });
          return;
        } catch (error) {
          if (disposed || error.name === "AbortError") return;
        }
      }
      await copyLink();
    };
    copyButton?.addEventListener("click", copyLink);
    button.addEventListener("click", share);
    return () => {
      disposed = true;
      copyButton?.removeEventListener("click", copyLink);
      button.removeEventListener("click", share);
    };
  }

  // client/article-speech.mjs
  function mountArticleSpeech(button, body, { document: document2, window: window2 }, protectedPost, notify) {
    const language = document2.documentElement.lang;
    const english = /^en\b/i.test(language);
    const labels = english ? { start: "Listen to article", stop: "Stop reading", voice: "No on-device voice for this language.", speech: "Unable to read this article." } : { start: "본문 듣기", stop: "읽기 중지", voice: "이 언어의 기기 음성이 없습니다.", speech: "본문을 읽을 수 없습니다." };
    let active;
    const narration = createNarration({
      window: window2,
      text: narrationText(body),
      language,
      deviceOnly: protectedPost,
      onChange({ playing }) {
        if (active === playing) return;
        active = playing;
        const label = playing ? labels.stop : labels.start;
        button.innerHTML = readerIcon(playing ? "stop" : "listen");
        button.title = label;
        button.setAttribute("aria-label", label);
        button.setAttribute("aria-pressed", String(playing));
      },
      onError(reason) {
        notify(labels[reason]);
      }
    });
    if (!narration) {
      button.hidden = true;
      return () => {
      };
    }
    const toggle = () => {
      if (active) narration.stop(true);
      else narration.toggle();
    };
    button.addEventListener("click", toggle);
    return () => {
      button.removeEventListener("click", toggle);
      narration.dispose();
    };
  }

  // client/essay-toolbar.mjs
  function mountEssayToolbar(scope, document2, theme) {
    const header = document2.querySelector(".site-header .header-inner");
    const menu = header.querySelector("[data-nav-toggle]");
    const home = header.querySelector(".brand").href;
    const english = /^en\b/i.test(document2.documentElement.lang);
    const back = document2.createElement("a");
    back.className = theme + "-back";
    back.href = scope.querySelector(".article-meta a")?.href || home;
    back.setAttribute("aria-label", english ? "Back to articles" : "글 목록으로");
    back.innerHTML = readerIcon("previous");
    header.prepend(back);
    const tools = document2.createElement("div");
    tools.className = theme + "-tools";
    menu.before(tools);
    const menuIcon = document2.createElement("span");
    menuIcon.innerHTML = readerIcon("more");
    const menuLabel = menu.getAttribute("aria-label");
    menu.setAttribute("aria-label", english ? "More" : "더 보기");
    menu.append(menuIcon);
    return {
      back,
      tools,
      home,
      dispose() {
        back.remove();
        tools.remove();
        menuIcon.remove();
        if (menuLabel === null) menu.removeAttribute("aria-label");
        else menu.setAttribute("aria-label", menuLabel);
      }
    };
  }

  // client/comfrey-reader.mjs
  function mountDiscussionActions(scope, row, labels, locale, events) {
    const discussion = articleDiscussion(scope);
    if (!discussion) return;
    row.insertAdjacentHTML("afterbegin", `<details class="comfrey-reactions">
		<summary aria-label="${labels.reactions}">${readerIcon("reaction")}<span></span></summary>
		<div class="comfrey-reaction-menu"><p></p><button type="button">${labels.react}</button></div>
	</details><button type="button" data-comments aria-label="${labels.comments}">${readerIcon("comment")}<span></span></button>`);
    const details = row.querySelector("details");
    const summary = details.querySelector("summary");
    const comments = row.querySelector("[data-comments]");
    const format = new Intl.NumberFormat(locale, { notation: "compact" });
    const breakdown = details.querySelector("p");
    const update = () => {
      breakdown.textContent = discussion.dataset.reactionSummary || "";
      for (const [control, label, count] of [
        [summary, labels.reactions, discussion.dataset.reactionCount],
        [comments, labels.comments, discussion.dataset.commentCount]
      ]) {
        if (count === void 0) continue;
        control.querySelector("span").textContent = format.format(Number(count));
        control.setAttribute("aria-label", label + " · " + count);
      }
    };
    const openDiscussion = () => {
      details.open = false;
      focusArticleDiscussion(discussion);
    };
    events.on(discussion, "layall:discussion-counts", update);
    events.on(details.querySelector("button"), "click", openDiscussion);
    events.on(comments, "click", openDiscussion);
    events.on(row.ownerDocument, "click", (event) => {
      if (details.open && !details.contains(event.target)) details.open = false;
    });
    events.on(row.ownerDocument, "keydown", (event) => {
      if (details.open && event.key === "Escape") {
        details.open = false;
        summary.focus();
      }
    });
    update();
  }
  function mountComfreyReader(scope, body, platform) {
    const { document: document2, window: window2 } = platform;
    const english = /^en\b/i.test(document2.documentElement.lang);
    const labels = english ? { tools: "Article actions", reactions: "Reactions", react: "Leave a reaction", comments: "Comments", save: "Bookmark", share: "Share article", listen: "Listen to article" } : { tools: "글 도구", reactions: "반응", react: "반응 남기기", comments: "댓글", save: "북마크", share: "글 공유", listen: "본문 듣기" };
    const isPrivate = scope.hasAttribute("data-protected-post");
    const title = isPrivate ? english ? "Protected article" : "보호된 글" : scope.querySelector("h1").textContent;
    const toolbar = mountEssayToolbar(scope, document2, "comfrey");
    toolbar.tools.innerHTML = `<button type="button" aria-label="${labels.listen}">${readerIcon("listen")}</button>`;
    const row = document2.createElement("div");
    row.className = "comfrey-actions";
    row.setAttribute("role", "group");
    row.setAttribute("aria-label", labels.tools);
    row.innerHTML = `<button type="button" data-bookmark aria-label="${labels.save}">${readerIcon("bookmark")}</button>
		<button type="button" data-share aria-label="${labels.share}">${readerIcon("share")}</button><span role="status"></span>`;
    body.after(row);
    const events = listeners();
    mountDiscussionActions(scope, row, labels, english ? "en" : "ko", events);
    const status = row.querySelector("[role=status]");
    let timeout;
    const notify = (message) => {
      window2.clearTimeout(timeout);
      status.textContent = message;
      timeout = window2.setTimeout(() => {
        status.textContent = "";
      }, 3e3);
    };
    const closeSpeech = mountArticleSpeech(toolbar.tools.firstElementChild, body, platform, isPrivate, notify);
    const closeBookmark = mountReaderBookmark(row.querySelector("[data-bookmark]"), status, window2, toolbar.home, title);
    const closeShare = mountReaderShare(row.querySelector("[data-share]"), window2, title, notify);
    return {
      dispose() {
        closeSpeech();
        closeBookmark();
        closeShare();
        events.dispose();
        window2.clearTimeout(timeout);
        row.remove();
        toolbar.dispose();
      }
    };
  }

  // client/reader-collections.mjs
  function mountReaderCollections({ document: document2, window: window2, host, home, title, bookmark, collections, removeBookmark, notify }) {
    const events = listeners();
    const library = readerLibrary(window2, home, title);
    const { base, prefix, read } = library;
    const dialog = document2.createElement("dialog");
    dialog.className = "reader-collections";
    dialog.setAttribute("aria-label", "컬렉션");
    dialog.innerHTML = `<header><h2>컬렉션</h2><form method="dialog"><button aria-label="닫기">×</button></form></header>
		<label>컬렉션 선택<select></select></label>
		<button type="button" data-membership></button>
		<ul></ul>
		<form data-create><label>새 컬렉션 이름<input required maxlength="60" autocomplete="off"></label><button>만들고 추가</button></form>
		<p role="status"></p>`;
    host.append(dialog);
    const select = dialog.querySelector("select");
    const list = dialog.querySelector("ul");
    const membership = dialog.querySelector("[data-membership]");
    const form = dialog.querySelector("[data-create]");
    const input = form.querySelector("input");
    const status = dialog.querySelector("[role=status]");
    const defaultGroup = "읽기 목록";
    let group = defaultGroup;
    function sync() {
      const storage = window2.localStorage;
      const current = read();
      bookmark.setAttribute("aria-pressed", String(!!current?.bookmark));
      if (removeBookmark) removeBookmark.hidden = !current?.bookmark;
      if (!dialog.open) return;
      const groups = /* @__PURE__ */ new Set([defaultGroup]);
      if (group) groups.add(group);
      const posts = [];
      for (let i = 0; i < storage.length; i++) {
        const itemKey = storage.key(i);
        if (!itemKey?.startsWith(prefix)) continue;
        let pathname;
        try {
          pathname = navigationPath(itemKey.slice(prefix.length), base + "posts/", window2.location.origin);
        } catch {
          continue;
        }
        const entry = read(itemKey);
        if (!entry) continue;
        for (const name of entry.groups) groups.add(name);
        if (group ? entry.groups.includes(group) : entry.bookmark) posts.push({ pathname, ...entry });
      }
      select.replaceChildren();
      for (const name of ["", ...groups]) {
        const option = document2.createElement("option");
        option.value = name;
        option.textContent = name || "북마크";
        select.append(option);
      }
      select.value = group;
      const saved = group ? current?.groups.includes(group) : current?.bookmark;
      membership.textContent = saved ? "이 글 빼기" : "이 글 추가";
      list.replaceChildren();
      for (const post of posts) {
        const row = document2.createElement("li");
        const link = document2.createElement("a");
        link.href = post.pathname;
        link.textContent = post.title;
        row.append(link);
        list.append(row);
      }
      status.textContent = posts.length ? "" : "저장한 글이 없습니다.";
    }
    function storageAction(action) {
      try {
        action();
      } catch {
        const message = "브라우저 저장소를 사용할 수 없습니다.";
        if (dialog.open) status.textContent = message;
        else notify(message);
      }
    }
    function change(name, add) {
      library.change(name, add);
      sync();
    }
    events.on(bookmark, "click", () => storageAction(() => change("")));
    events.on(removeBookmark, "click", () => storageAction(() => {
      if (read()?.bookmark) change("");
      else sync();
      bookmark.focus({ preventScroll: true });
    }));
    events.on(window2, "pageshow", () => storageAction(sync));
    events.on(collections, "click", () => {
      dialog.showModal();
      storageAction(sync);
    });
    events.on(select, "change", () => {
      group = select.value;
      storageAction(sync);
    });
    events.on(membership, "click", () => storageAction(() => change(group)));
    events.on(form, "submit", (event) => {
      event.preventDefault();
      const name = input.value.trim();
      if (!name || name === "북마크") {
        status.textContent = "다른 컬렉션 이름을 입력하세요.";
        input.focus();
        return;
      }
      storageAction(() => {
        group = name;
        change(name, true);
        input.value = "";
      });
    });
    events.on(window2, "storage", (event) => {
      if (event.key === null || event.key.startsWith(prefix)) storageAction(sync);
    });
    storageAction(sync);
    return () => {
      events.dispose();
      if (dialog.open) dialog.close();
      dialog.remove();
    };
  }

  // client/feldspar-reader.mjs
  function placeCover(body, document2) {
    const children = [...body.children];
    const media = ".article-image, .image-gallery";
    const firstTextBlock = children.find((node) => !node.matches("br, " + media));
    const lead = firstTextBlock?.matches("p") ? firstTextBlock : null;
    const cover = body.dataset.cover || body.closest(".article")?.dataset.feldsparCover;
    let photo = children.find(
      (node) => node.matches(media) && node.querySelector("img") && !node.querySelector("video")
    );
    const placeholder = photo && document2.createComment("Article photo");
    if (photo) photo.before(placeholder);
    else if (cover && !body.querySelector("img:not(.map-place-map img), video")) {
      photo = document2.createElement("figure");
      photo.className = "article-image";
      const image = document2.createElement("img");
      image.src = cover;
      image.alt = "";
      photo.append(image);
    }
    lead?.classList.add("feldspar-lede");
    if (photo) {
      photo.classList.add("feldspar-hero");
      if (lead) lead.after(photo);
      else body.prepend(photo);
    }
    return () => {
      lead?.classList.remove("feldspar-lede");
      photo?.classList.remove("feldspar-hero");
      if (placeholder) placeholder.replaceWith(photo);
      else photo?.remove();
    };
  }
  function mountFeldsparReader(scope, body, strip, { document: document2, window: window2 }) {
    const events = listeners();
    const siteBar = document2.querySelector(".site-header .header-inner");
    const home = siteBar.querySelector(".brand").href;
    const folder = scope.querySelector(".article-meta a");
    const title = scope.querySelector("h1").textContent;
    const publicTitle = scope.hasAttribute("data-protected-post") ? "보호된 글" : title;
    const head = document2.createElement("div");
    head.className = "feldspar-reader-head";
    head.innerHTML = `<div class="feldspar-track" role="progressbar" aria-label="읽기 진행률" aria-valuemin="0" aria-valuemax="100" aria-valuenow="0"></div>
		<a class="feldspar-back" aria-label="글 목록으로" title="글 목록으로">${readerIcon("back")}</a>
		<div class="feldspar-head-copy"><strong></strong><small></small></div>`;
    head.querySelector("a").href = folder?.href || home;
    head.querySelector("strong").textContent = title;
    const estimate = scope.querySelector(".reading-estimate")?.textContent;
    head.querySelector("small").textContent = [folder?.textContent, estimate].filter(Boolean).join(" · ");
    siteBar.prepend(head);
    const track = head.querySelector("[role=progressbar]");
    const restoreCover = placeCover(body, document2);
    const actions = document2.createElement("div");
    actions.className = "feldspar-actions";
    actions.setAttribute("role", "group");
    actions.setAttribute("aria-label", "글 도구");
    const button = (name, label) => {
      const control = document2.createElement("button");
      control.type = "button";
      control.title = label;
      control.setAttribute("aria-label", label);
      control.innerHTML = readerIcon(name);
      actions.append(control);
      return control;
    };
    const bookmark = button("bookmark", "북마크");
    bookmark.className = "feldspar-bookmark";
    bookmark.setAttribute("aria-pressed", "false");
    const share = button("share", "글 공유");
    const video = body.querySelector("video");
    if (video) {
      const play = button("video", "본문 영상 보기");
      events.on(play, "click", () => {
        video.scrollIntoView({ block: "center" });
        video.focus({ preventScroll: true });
        if (video.currentSrc || video.getAttribute("src")) void video.play().catch(() => {
        });
      });
    }
    const collections = button("collection", "컬렉션에 추가");
    collections.setAttribute("aria-haspopup", "dialog");
    const status = document2.createElement("span");
    status.className = "feldspar-status";
    status.setAttribute("role", "status");
    actions.append(status);
    body.after(actions);
    if (strip) actions.after(strip);
    let timer, disposed = false;
    const notify = (message) => {
      if (disposed) return;
      window2.clearTimeout(timer);
      status.textContent = message;
      timer = window2.setTimeout(() => {
        status.textContent = "";
      }, 3e3);
    };
    const closeLibrary = mountReaderCollections({
      document: document2,
      window: window2,
      host: scope,
      home,
      title: publicTitle,
      bookmark,
      collections,
      notify
    });
    const closeShare = mountReaderShare(share, window2, publicTitle, notify);
    return {
      actions,
      progress(percent) {
        track.style.setProperty("--feldspar-progress", percent + "%");
        track.setAttribute("aria-valuenow", String(percent));
      },
      dispose() {
        disposed = true;
        window2.clearTimeout(timer);
        events.dispose();
        closeShare();
        closeLibrary();
        restoreCover();
        if (strip) body.before(strip);
        actions.remove();
        head.remove();
      }
    };
  }

  // client/page-list.mjs
  function mountPageList(bottom, { document: document2, window: window2, loadBook }) {
    const toggle = bottom.querySelector("[data-page-list-toggle]");
    if (!toggle) return { dispose() {
    } };
    const panel = bottom.querySelector("[data-page-list]");
    const list = panel.querySelector("ol");
    const status = panel.querySelector('[role="status"]');
    const retry = panel.querySelector("[data-page-list-retry]");
    const fallback = bottom.querySelector("[data-page-list-fallback]");
    const events = listeners();
    let disposed = false, request = 0, frame = 0;
    toggle.hidden = false;
    fallback.hidden = true;
    const position = () => {
      if (panel.hidden || disposed) return;
      const rect = bottom.getBoundingClientRect();
      const above = Math.max(0, rect.top - 8);
      const below = Math.max(0, document2.documentElement.clientHeight - rect.bottom - 8);
      panel.dataset.placement = above >= below ? "above" : "below";
      panel.style.maxHeight = `${Math.min(384, document2.documentElement.clientHeight * 0.4, Math.max(above, below))}px`;
    };
    const reposition = () => {
      if (frame || panel.hidden || disposed) return;
      frame = window2.requestAnimationFrame(() => {
        frame = 0;
        position();
      });
    };
    const close = (restore = false) => {
      if (panel.hidden) return;
      const hadFocus = panel.contains(document2.activeElement);
      panel.hidden = true;
      request++;
      toggle.setAttribute("aria-expanded", "false");
      if (restore || hadFocus) toggle.focus({ preventScroll: true });
    };
    const populate = async () => {
      const id = ++request;
      status.textContent = "목록을 불러오는 중…";
      status.hidden = false;
      retry.hidden = true;
      try {
        const book = await loadBook();
        if (disposed || panel.hidden || id !== request) return;
        const rows = book.entries.map((entry, index) => {
          const row = document2.createElement("li");
          const link = document2.createElement("a");
          link.href = entry.href;
          link.textContent = entry.label;
          if (index === book.index) link.setAttribute("aria-current", "page");
          row.append(link);
          return row;
        });
        list.replaceChildren(...rows);
        status.hidden = true;
        const current = list.querySelector('[aria-current="page"]');
        if (document2.activeElement === toggle || document2.activeElement === retry) {
          current?.focus({ preventScroll: true });
          if (current)
            panel.scrollTop = Math.max(0, current.offsetTop - panel.clientHeight / 2);
        }
      } catch {
        if (disposed || panel.hidden || id !== request) return;
        status.textContent = "목록을 불러오지 못했어요.";
        retry.hidden = false;
      }
    };
    events.on(toggle, "click", () => {
      if (!panel.hidden) return close(true);
      toggle.focus({ preventScroll: true });
      panel.hidden = false;
      toggle.setAttribute("aria-expanded", "true");
      position();
      void populate();
    });
    events.on(retry, "click", () => void populate());
    events.on(list, "click", (event) => {
      if (event.target.closest("a")) close();
    });
    events.on(document2, "click", (event) => {
      if (!panel.contains(event.target) && !toggle.contains(event.target)) close();
    });
    events.on(document2, "focusin", (event) => {
      if (!panel.contains(event.target) && !toggle.contains(event.target)) close();
    });
    events.on(document2, "keydown", (event) => {
      if (event.key === "Escape" && !panel.hidden) {
        event.preventDefault();
        close(true);
      }
    });
    events.on(window2, "layall:reading", () => close());
    events.on(window2, "layall:page-navigation-hide", () => close());
    events.on(window2, "pagehide", () => close());
    events.on(window2, "scroll", reposition, { passive: true });
    events.on(window2, "resize", reposition);
    return {
      dispose() {
        disposed = true;
        close();
        events.dispose();
        if (frame) window2.cancelAnimationFrame(frame);
        panel.style.removeProperty("max-height");
        delete panel.dataset.placement;
        list.replaceChildren();
        toggle.hidden = true;
        fallback.hidden = false;
      }
    };
  }

  // client/quadrat-reader.mjs
  function mountQuadratReader(scope, { document: document2, window: window2 }) {
    const toolbar = mountEssayToolbar(scope, document2, "quadrat");
    const english = /^en\b/i.test(document2.documentElement.lang);
    toolbar.back.append(english ? "Back" : "뒤로");
    const title = scope.hasAttribute("data-protected-post") ? english ? "Protected article" : "보호된 글" : scope.querySelector("h1").textContent;
    const button = (name, label) => {
      const control = document2.createElement("button");
      control.type = "button";
      control.setAttribute("aria-label", label);
      control.title = label;
      control.innerHTML = readerIcon(name);
      toolbar.tools.append(control);
      return control;
    };
    const bookmark = button("bookmark", english ? "Save for later" : "북마크");
    const share = button("share", english ? "Share" : "공유");
    const status = document2.createElement("span");
    status.setAttribute("role", "status");
    toolbar.tools.append(status);
    const stopBookmark = mountReaderBookmark(bookmark, status, window2, toolbar.home, title);
    const stopShare = mountReaderShare(share, window2, title, (message) => {
      status.textContent = message;
    });
    return {
      dispose() {
        stopBookmark();
        stopShare();
        toolbar.dispose();
      }
    };
  }

  // client/reading-bar.mjs
  function readingBarPosition(anchorTop, headerHeight) {
    return { pinned: anchorTop <= 0, headerShift: Math.min(0, anchorTop - headerHeight) };
  }
  function mountReadingBar(strip, toggle, { document: document2, window: window2 }) {
    const header = document2.querySelector(".site-header");
    const original = header && {
      inert: header.inert,
      aria: header.getAttribute("aria-hidden")
    };
    let revealed = false;
    let lastScroll;
    let travel = 0;
    const footerAnchor = strip.closest?.(".article")?.querySelector(".page-nav-anchor");
    const footer = footerAnchor?.querySelector(".article-bottom-nav");
    const content = footerAnchor || strip.closest?.(".article");
    const focusReader = () => {
      if (toggle) return toggle.focus({ preventScroll: true });
      const originalTabIndex = strip.getAttribute("tabindex");
      strip.setAttribute("tabindex", "-1");
      strip.focus({ preventScroll: true });
      if (originalTabIndex === null) strip.removeAttribute("tabindex");
      else strip.setAttribute("tabindex", originalTabIndex);
    };
    strip.dataset.readingReady = "true";
    const restoreHeader = () => {
      if (!header) return;
      delete header.dataset.readingHidden;
      delete header.dataset.readingRevealed;
      header.style.removeProperty("--reading-header-shift");
      header.inert = original.inert;
      if (original.aria === null) header.removeAttribute("aria-hidden");
      else header.setAttribute("aria-hidden", original.aria);
    };
    return {
      refresh(scrolling = false) {
        const height = toggle?.getBoundingClientRect().height || 0;
        const contentWidth = content?.getBoundingClientRect().width || 0;
        const headerHeight = header?.getBoundingClientRect().height || 0;
        const position = readingBarPosition(strip.getBoundingClientRect().top, headerHeight);
        const scroller = document2.scrollingElement || document2.documentElement;
        const scroll = Math.max(
          0,
          Math.min(
            scroller.scrollTop,
            Math.max(0, scroller.scrollHeight - scroller.clientHeight)
          )
        );
        if (scrolling && lastScroll !== void 0) {
          const delta = scroll - lastScroll;
          if (delta) travel = Math.sign(delta) === Math.sign(travel) ? travel + delta : delta;
          if (Math.abs(travel) >= 8) revealed = travel < 0;
        }
        lastScroll = scroll;
        const top = revealed ? headerHeight : 0;
        strip.style.setProperty("--reading-bar-height", `${height}px`);
        strip.style.setProperty("--reading-bar-top", `${top}px`);
        if (contentWidth > 0)
          strip.style.setProperty("--reading-content-width", `${contentWidth}px`);
        else strip.style.removeProperty("--reading-content-width");
        strip.dataset.pinned = String(position.pinned);
        if (header) {
          const hidden = position.pinned && !revealed;
          if (hidden && header.dataset.readingHidden !== "true") {
            const moveFocus = header.contains(document2.activeElement) || footerAnchor?.dataset.docked === "true" && footer.contains(document2.activeElement) || document2.activeElement?.closest?.("[data-palette-options]");
            window2.dispatchEvent(new window2.Event("layall:reading"));
            if (moveFocus) focusReader();
            header.inert = true;
            header.setAttribute("aria-hidden", "true");
            header.dataset.readingHidden = "true";
          } else if (!hidden) {
            restoreHeader();
          }
          header.style.setProperty(
            "--reading-header-shift",
            `${revealed ? 0 : position.headerShift}px`
          );
          if (revealed) header.dataset.readingRevealed = "true";
          else delete header.dataset.readingRevealed;
        }
        if (footer) {
          const footerHeight = footer.getBoundingClientRect().height;
          footerAnchor.style.setProperty("--page-nav-height", `${footerHeight}px`);
          const belowViewport = footerAnchor.getBoundingClientRect().top + footerHeight > scroller.clientHeight;
          const docked = revealed && belowViewport;
          if (footerAnchor.dataset.docked === "true" && !docked && belowViewport) {
            const moveFocus = footer.contains(document2.activeElement);
            window2.dispatchEvent(new window2.Event("layall:page-navigation-hide"));
            if (moveFocus) focusReader();
          }
          footerAnchor.dataset.docked = String(docked);
        }
        return top + height + 16;
      },
      reset() {
        revealed = false;
        lastScroll = void 0;
        travel = 0;
        delete strip.dataset.pinned;
        strip.style.removeProperty("--reading-bar-top");
        strip.style.removeProperty("--reading-content-width");
        if (footerAnchor) {
          delete footerAnchor.dataset.docked;
          footerAnchor.style.removeProperty("--page-nav-height");
        }
        restoreHeader();
      },
      dispose() {
        this.reset();
        delete strip.dataset.readingReady;
        strip.style.removeProperty("--reading-bar-height");
      }
    };
  }

  // client/sirocco-reader.mjs
  function mountSiroccoReader(scope, body, { document: document2, window: window2 }) {
    const toolbar = mountEssayToolbar(scope, document2, "sirocco");
    const { tools, home } = toolbar;
    const protectedPost = scope.hasAttribute("data-protected-post");
    const title = protectedPost ? "보호된 글" : scope.querySelector("h1").textContent;
    const shelf = document2.createElement("div");
    shelf.className = "sirocco-shelf-actions";
    shelf.setAttribute("role", "group");
    shelf.setAttribute("aria-label", "읽기 목록");
    body.after(shelf);
    const button = (host, name, label) => {
      const element = document2.createElement("button");
      element.type = "button";
      element.title = label;
      element.setAttribute("aria-label", label);
      element.innerHTML = readerIcon(name);
      host.append(element);
      return element;
    };
    const listen = button(tools, "listen", "본문 듣기");
    const share = button(tools, "share", "글 공유");
    const bookmark = button(tools, "bookmark", "북마크");
    bookmark.setAttribute("aria-pressed", "false");
    const removeBookmark = button(shelf, "remove", "북마크에서 제거");
    removeBookmark.hidden = true;
    const collections = button(shelf, "archive", "컬렉션 열기");
    collections.setAttribute("aria-haspopup", "dialog");
    const status = document2.createElement("span");
    status.setAttribute("role", "status");
    shelf.append(status);
    let timer;
    const notify = (message) => {
      window2.clearTimeout(timer);
      status.textContent = message;
      timer = window2.setTimeout(() => {
        status.textContent = "";
      }, 3e3);
    };
    const closeLibrary = mountReaderCollections({
      document: document2,
      window: window2,
      host: scope,
      home,
      title,
      bookmark,
      collections,
      removeBookmark,
      notify
    });
    const closeShare = mountReaderShare(share, window2, title, notify);
    const closeSpeech = mountArticleSpeech(listen, body, { document: document2, window: window2 }, protectedPost, notify);
    return {
      dispose() {
        closeSpeech();
        closeShare();
        closeLibrary();
        window2.clearTimeout(timer);
        shelf.remove();
        toolbar.dispose();
      }
    };
  }

  // client/portolan-reader.mjs
  var copy = {
    en: {
      back: "Back",
      save: "Bookmark",
      share: "Share story",
      heading: "Hear this story",
      start: "Listen",
      resume: "Resume listening",
      pause: "Pause",
      again: "Listen again",
      close: "Close player",
      publisher: "Published by",
      remaining: (n) => `About ${n} min left`,
      voice: "No on-device voice for this language.",
      speech: "Narration is unavailable."
    },
    ko: {
      back: "목록",
      save: "북마크",
      share: "글 공유",
      heading: "이 글 듣기",
      start: "듣기",
      resume: "이어서 듣기",
      pause: "일시정지",
      again: "다시 듣기",
      close: "플레이어 닫기",
      publisher: "발행",
      remaining: (n) => `약 ${n}분 남음`,
      voice: "이 언어의 기기 음성이 없습니다.",
      speech: "본문을 읽을 수 없습니다."
    }
  };
  function resumeKey(pathname, text) {
    let hash = 0;
    for (let i = 0; i < text.length; i++) hash = Math.imul(hash, 31) + text.charCodeAt(i) | 0;
    return { key: "layall:narration:" + postDirectory(pathname), version: hash };
  }
  function mountAudio(scope, body, { document: document2, window: window2 }, labels, title, section, publisher, isPrivate) {
    if (!window2.speechSynthesis || !window2.SpeechSynthesisUtterance) return () => {
    };
    const text = narrationText(body);
    if (!text) return () => {
    };
    const saved = !isPrivate && resumeKey(window2.location.pathname, text);
    let offset = 0;
    if (saved) {
      try {
        const stored = JSON.parse(window2.localStorage.getItem(saved.key));
        if (stored?.version === saved.version && Number.isInteger(stored.offset)) offset = stored.offset;
      } catch {
      }
    }
    const events = listeners();
    const card = document2.createElement("section");
    card.className = "portolan-audio";
    card.setAttribute("aria-label", labels.heading);
    card.innerHTML = `<div class="portolan-card"><h2>${readerIcon("headphones")}${labels.heading}</h2>
		<p class="portolan-story-title"></p><button type="button" class="portolan-listen">
		<span class="portolan-disc" aria-hidden="true"></span><span data-label></span></button>
		<span class="portolan-time"></span><p class="portolan-notice" role="status"></p></div>`;
    card.querySelector(".portolan-story-title").textContent = title;
    if (publisher) {
      const credit = document2.createElement("p");
      credit.className = "portolan-presented";
      credit.textContent = labels.publisher + " " + publisher;
      card.append(credit);
    }
    body.before(card);
    const mini = document2.createElement("div");
    mini.className = "portolan-mini";
    mini.setAttribute("role", "group");
    mini.setAttribute("aria-label", labels.heading);
    mini.innerHTML = `<div class="portolan-track" aria-hidden="true"><i></i></div>
		<div class="portolan-mini-row"><button type="button" class="portolan-close" aria-label="${labels.close}">${readerIcon("close")}</button>
		<div class="portolan-title"><small></small><strong></strong></div><button type="button" class="portolan-play"></button></div>`;
    const kicker = mini.querySelector("small");
    kicker.textContent = section;
    mini.querySelector("strong").textContent = title;
    body.after(mini);
    const mainButton = card.querySelector("button");
    const miniButton = mini.querySelector(".portolan-play");
    const disc = card.querySelector(".portolan-disc");
    const action = card.querySelector("[data-label]");
    const remaining = card.querySelector(".portolan-time");
    const notice = card.querySelector("[role=status]");
    const track = mini.querySelector(".portolan-track i");
    const cjk = /[\p{Script=Han}\p{Script=Hangul}\p{Script=Hiragana}\p{Script=Katakana}]/gu;
    const characters = text.match(cjk)?.length ?? 0;
    const words = text.replace(cjk, " ").match(/[\p{L}\p{N}]+/gu)?.length ?? 0;
    const minutes = Math.max(1, characters / 300 + words / 155);
    let lastLabel, lastSave = 0, persisted = offset;
    const narration = createNarration({
      window: window2,
      text,
      language: document2.documentElement.lang,
      deviceOnly: isPrivate,
      position: offset,
      onChange({ position, playing, complete }) {
        const progress = position / text.length;
        track.style.width = progress * 100 + "%";
        remaining.textContent = complete ? "" : labels.remaining(Math.ceil(minutes * (1 - progress)));
        const label = playing ? labels.pause : complete ? labels.again : position ? labels.resume : labels.start;
        if (label !== lastLabel) {
          const icon = readerIcon(playing ? "pause" : "listen");
          disc.innerHTML = miniButton.innerHTML = icon;
          action.textContent = label;
          miniButton.setAttribute("aria-label", label);
          lastLabel = label;
        }
        const checkpoint = complete ? 0 : position;
        if (saved && checkpoint !== persisted && (!playing || Date.now() - lastSave >= 1e4)) {
          try {
            if (checkpoint) window2.localStorage.setItem(saved.key, JSON.stringify({ version: saved.version, offset: checkpoint }));
            else window2.localStorage.removeItem(saved.key);
            persisted = checkpoint;
          } catch {
          }
          lastSave = Date.now();
        }
      },
      onError(reason) {
        notice.textContent = labels[reason];
        kicker.textContent = labels[reason];
      }
    });
    const show = (open) => {
      mini.hidden = !open;
      scope.toggleAttribute("data-portolan-player", open);
    };
    show(true);
    const toggle = () => {
      notice.textContent = "";
      kicker.textContent = section;
      show(true);
      narration.toggle();
    };
    events.on(mainButton, "click", toggle);
    events.on(miniButton, "click", toggle);
    events.on(mini.querySelector(".portolan-close"), "click", () => {
      narration.stop();
      show(false);
      mainButton.focus({ preventScroll: true });
    });
    return () => {
      events.dispose();
      narration.dispose();
      show(false);
      mini.remove();
      card.remove();
    };
  }
  function mountPortolanReader(scope, body, platform) {
    const { document: document2, window: window2 } = platform;
    const labels = /^en\b/i.test(document2.documentElement.lang) ? copy.en : copy.ko;
    const header = document2.querySelector(".site-header .header-inner");
    const brand = header.querySelector(".brand");
    const folder = scope.querySelector(".article-meta a");
    const title = scope.querySelector("h1").textContent;
    const isPrivate = scope.hasAttribute("data-protected-post");
    const publicTitle = isPrivate ? "보호된 글" : title;
    const back = document2.createElement("a");
    back.className = "portolan-back";
    back.href = folder?.href || brand.href;
    back.innerHTML = readerIcon("arrowBack") + labels.back;
    header.prepend(back);
    const tools = document2.createElement("div");
    tools.className = "portolan-tools";
    tools.innerHTML = `<button type="button" aria-label="${labels.save}">${readerIcon("bookmark")}</button>
		<button type="button" aria-label="${labels.share}">${readerIcon("share")}</button><span role="status"></span>`;
    header.querySelector("[data-nav-toggle]").before(tools);
    const [bookmark, share] = tools.querySelectorAll("button");
    const status = tools.querySelector("[role=status]");
    const closeBookmark = mountReaderBookmark(bookmark, status, window2, brand.href, publicTitle);
    const closeShare = mountReaderShare(share, window2, publicTitle, (message) => {
      status.textContent = message;
    });
    const closeAudio = mountAudio(scope, body, platform, labels, title, folder?.textContent || "", brand.textContent.trim(), isPrivate);
    return {
      dispose() {
        closeAudio();
        closeShare();
        closeBookmark();
        tools.remove();
        back.remove();
      }
    };
  }

  // client/woad-media.mjs
  var clock = (seconds) => Math.floor(seconds / 60) + ":" + String(Math.floor(seconds % 60)).padStart(2, "0");
  function mountWoadMedia(hero, body, { document: document2, window: window2 }, labels) {
    if (!hero) return () => {
    };
    const videoFigure = body.querySelector("figure.article-video");
    const imageFigure = body.querySelector("img:not(.map-place-map img)")?.closest("figure.article-image");
    const figure = videoFigure || imageFigure?.parentElement === body && imageFigure;
    if (!figure) return () => {
    };
    const video = videoFigure?.querySelector("video");
    const marker = document2.createComment("Article footage");
    figure.before(marker);
    const move = (to, before = null) => {
      if (to.moveBefore) to.moveBefore(figure, before);
      else {
        const playing = video && !video.paused && !video.ended;
        to.insertBefore(figure, before);
        if (playing) void video.play().catch(() => {
        });
      }
    };
    const restoreFigure = () => {
      if (marker.parentNode) move(marker.parentNode, marker);
      marker.remove();
    };
    move(hero);
    if (!video) return restoreFigure;
    const events = listeners();
    const autoplay = video.autoplay;
    const nativeControls = video.controls;
    const motion = window2.matchMedia("(prefers-reduced-motion: reduce)");
    const honorMotion = () => {
      video.autoplay = autoplay && !motion.matches;
      if (motion.matches) video.pause();
    };
    honorMotion();
    video.controls = false;
    const controls = document2.createElement("div");
    controls.className = "woad-video-controls";
    controls.innerHTML = `<button type="button" class="woad-play"></button>
		<div class="woad-transport"><input type="range" aria-label="${labels.seek}" value="0" min="0" max="1" step="0.1">
		<button type="button" class="woad-mute"></button></div>`;
    hero.append(controls);
    const play = controls.querySelector(".woad-play");
    const mute = controls.querySelector(".woad-mute");
    const range = controls.querySelector("input");
    const syncTime = () => {
      const available = Number.isFinite(video.duration) && video.duration > 0;
      range.disabled = !available;
      if (!available) return;
      range.max = video.duration;
      range.value = video.currentTime;
      range.setAttribute("aria-valuetext", clock(video.currentTime) + " / " + clock(video.duration));
    };
    const sync = () => {
      const paused = video.paused || video.ended;
      hero.toggleAttribute("data-playing", !paused);
      hero.toggleAttribute("data-has-frame", video.readyState >= 2 && !video.error);
      play.disabled = !(video.currentSrc || video.getAttribute("src")) || !!video.error;
      play.innerHTML = readerIcon(paused ? "listen" : "pause");
      play.setAttribute("aria-label", paused ? labels.play : labels.pause);
      mute.innerHTML = readerIcon(video.muted ? "muted" : "sound");
      mute.setAttribute("aria-label", video.muted ? labels.unmute : labels.mute);
      mute.disabled = play.disabled;
      syncTime();
    };
    events.on(play, "click", () => {
      if (video.paused || video.ended) {
        void video.play().catch((error) => {
          const status = figure.querySelector("[data-video-status]");
          if (status && controls.isConnected && error.name !== "AbortError") status.textContent = labels.playError;
          sync();
        });
      } else video.pause();
    });
    events.on(mute, "click", () => {
      video.muted = !video.muted;
    });
    events.on(range, "input", () => {
      if (!range.disabled) video.currentTime = range.valueAsNumber;
    });
    for (const type of ["loadstart", "loadedmetadata", "loadeddata", "durationchange", "play", "pause", "volumechange", "ended", "emptied", "error"])
      events.on(video, type, sync);
    events.on(video, "timeupdate", syncTime);
    events.on(motion, "change", honorMotion);
    sync();
    return () => {
      events.dispose();
      controls.remove();
      hero.removeAttribute("data-playing");
      hero.removeAttribute("data-has-frame");
      video.controls = nativeControls;
      restoreFigure();
      video.autoplay = autoplay;
    };
  }

  // client/woad-reader.mjs
  var copy2 = {
    en: {
      tools: "Article actions",
      comments: "View comments",
      size: "Text size",
      copy: "Copy link",
      share: "Share article",
      protected: "Protected article",
      play: "Play",
      pause: "Pause",
      playError: "Unable to play the video.",
      seek: "Video position",
      unmute: "Unmute",
      mute: "Mute"
    },
    ko: {
      tools: "글 도구",
      comments: "댓글 보기",
      size: "글자 크기",
      copy: "주소 복사",
      share: "글 공유",
      protected: "보호된 글",
      play: "재생",
      pause: "일시정지",
      playError: "영상을 재생할 수 없습니다.",
      seek: "영상 재생 위치",
      unmute: "소리 켜기",
      mute: "음소거"
    }
  };
  function mountTextSize(select, scope, window2, home, events) {
    const key = "layall:woad-text-size:" + home;
    const saved = scope.style.getPropertyValue("--font-scale");
    const apply = (value) => {
      select.value = value;
      if (select.selectedIndex === -1) select.value = "1";
      if (select.value !== "1") scope.style.setProperty("--font-scale", select.value);
      else if (saved) scope.style.setProperty("--font-scale", saved);
      else scope.style.removeProperty("--font-scale");
    };
    try {
      apply(window2.localStorage.getItem(key) || "1");
    } catch {
      apply("1");
    }
    events.on(select, "change", () => {
      apply(select.value);
      try {
        window2.localStorage.setItem(key, select.value);
      } catch {
      }
    });
    events.on(window2, "storage", (event) => {
      if (event.key === null || event.key === key) apply(event.newValue || "1");
    });
    return () => {
      if (saved) scope.style.setProperty("--font-scale", saved);
      else scope.style.removeProperty("--font-scale");
    };
  }
  function mountWoadReader(scope, body, platform) {
    const { document: document2, window: window2 } = platform;
    const labels = /^en\b/i.test(document2.documentElement.lang) ? copy2.en : copy2.ko;
    const cleanMedia = mountWoadMedia(scope.querySelector(".woad-hero"), body, platform, labels);
    const events = listeners();
    const actions = document2.createElement("div");
    actions.className = "woad-actions";
    actions.setAttribute("role", "group");
    actions.setAttribute("aria-label", labels.tools);
    actions.innerHTML = `<button type="button" class="woad-comments">${readerIcon("comment")}<span>${labels.comments}</span></button>
		<label class="woad-size"><span aria-hidden="true"><small>A</small>A</span>
		<select aria-label="${labels.size}"><option value="1">100%</option><option value="1.15">115%</option>
		<option value="1.3">130%</option><option value="1.5">150%</option></select></label>
		<button type="button" data-copy aria-label="${labels.copy}">${readerIcon("link")}</button>
		<button type="button" data-share aria-label="${labels.share}">${readerIcon("share")}</button><span role="status"></span>`;
    body.after(actions);
    const comments = actions.querySelector(".woad-comments");
    const discussion = articleDiscussion(scope);
    if (discussion) events.on(comments, "click", () => focusArticleDiscussion(discussion));
    else comments.hidden = true;
    const home = document2.querySelector(".site-header .brand").href;
    const restoreSize = mountTextSize(actions.querySelector("select"), scope, window2, home, events);
    const status = actions.querySelector("[role=status]");
    let timer;
    const notify = (message) => {
      window2.clearTimeout(timer);
      status.textContent = message;
      timer = window2.setTimeout(() => {
        status.textContent = "";
      }, 3e3);
    };
    const title = scope.hasAttribute("data-protected-post") ? labels.protected : scope.querySelector("h1").textContent;
    const cleanShare = mountReaderShare(actions.querySelector("[data-share]"), window2, title, notify, actions.querySelector("[data-copy]"));
    return {
      dispose() {
        window2.clearTimeout(timer);
        cleanShare();
        cleanMedia();
        restoreSize();
        events.dispose();
        actions.remove();
      }
    };
  }

  // client/note-navigation.mjs
  function readingHeading(headings, offset) {
    let current = headings[0];
    for (const heading of headings) {
      if (heading.getBoundingClientRect().top > offset) break;
      current = heading;
    }
    return current;
  }
  function mountNoteToc(scope, { document: document2, window: window2 }) {
    const body = scope.querySelector(".article-body");
    if (!body) return { refresh() {
    }, dispose() {
    } };
    const strip = scope.querySelector("[data-note-toc-strip]");
    const summary = scope.querySelector("[data-reading-summary]");
    const pill = strip || summary;
    const toggle = strip?.querySelector("[data-note-toc-toggle]");
    const dropdown = strip?.querySelector("[data-note-toc-dropdown]");
    const marker = strip?.querySelector("[data-note-toc-marker]");
    const label = strip?.querySelector("[data-note-toc-label]");
    const items = [...dropdown?.querySelectorAll("[data-toc-target]") || []];
    const headings = [...body.querySelectorAll("h1[id], h2[id], h3[id], h4[id], h5[id], h6[id]")];
    const header = document2.querySelector(".site-header");
    const root = document2.documentElement;
    const events = listeners();
    const anchor = strip || body;
    const readingBar = mountReadingBar(anchor, toggle, { document: document2, window: window2 });
    let mountedTheme, themeReader;
    let bottomReader = false;
    const setBottomReader = (enabled) => {
      if (bottomReader === enabled) return;
      bottomReader = enabled;
      readingBar.reset();
      if (!pill) return;
      pill.classList.toggle("reading-pill", enabled);
      if (enabled) body.after(pill);
      else {
        body.before(pill);
        pill.style.removeProperty("--reading-progress");
        toggle?.removeAttribute("aria-description");
      }
      if (summary) summary.hidden = !enabled;
    };
    let suspended = false;
    let scrolled = false;
    let frame = 0, disposed = false, hashTarget;
    const select = (heading) => {
      if (!heading) return;
      for (const item of items) {
        const active = item.dataset.tocTarget === heading.id;
        item.classList.toggle("active", active);
        const link = item.querySelector("a");
        if (active) {
          link.setAttribute("aria-current", "location");
          label.textContent = item.querySelector(".note-toc-item-title").textContent;
          marker.textContent = /^H[12]$/.test(heading.tagName) ? "§" : "•";
        } else link.removeAttribute("aria-current");
      }
    };
    const close = (restore = false) => {
      if (!dropdown || dropdown.hidden) return;
      const hadFocus = dropdown.contains(document2.activeElement);
      dropdown.hidden = true;
      toggle.setAttribute("aria-expanded", "false");
      toggle.setAttribute("aria-label", "목차 열기");
      if (restore || hadFocus) toggle.focus({ preventScroll: true });
    };
    const refresh = () => {
      if (disposed || suspended || frame) return;
      frame = window2.requestAnimationFrame(() => {
        frame = 0;
        if (disposed || suspended) return;
        const theme = root.dataset.theme;
        if (theme !== mountedTheme) {
          themeReader?.dispose();
          themeReader = null;
          mountedTheme = theme;
          setBottomReader(theme === "static-site-search");
          const platform = { document: document2, window: window2 };
          if (theme === "feldspar") themeReader = mountFeldsparReader(scope, body, strip, platform);
          else if (theme === "quadrat") themeReader = mountQuadratReader(scope, platform);
          else if (theme === "woad-markets") themeReader = mountWoadReader(scope, body, platform);
          else if (theme === "comfrey") themeReader = mountComfreyReader(scope, body, platform);
          else if (theme === "sirocco") themeReader = mountSiroccoReader(scope, body, platform);
          else if (theme === "portolan-quarterly") themeReader = mountPortolanReader(scope, body, platform);
          else if (theme === "brumal") themeReader = { dispose: mountBrumalBookmark(scope, platform) };
          if (themeReader && theme !== "brumal") readingBar.reset();
        }
        const feldspar = theme === "feldspar" && themeReader;
        const scroller = document2.scrollingElement || root;
        const offset = bottomReader || themeReader && theme !== "brumal" ? (header?.getBoundingClientRect().height || 0) + 16 : readingBar.refresh(scrolled);
        scrolled = false;
        scope.style.setProperty("--note-heading-offset", `${offset}px`);
        const maxScroll = scroller.scrollHeight - scroller.clientHeight;
        const atBottom = maxScroll > 0 && scroller.scrollTop > 0 && maxScroll - scroller.scrollTop <= 2;
        select(
          hashTarget || (atBottom ? headings.at(-1) : readingHeading(headings, offset + 1))
        );
        const progressBar = feldspar?.actions || bottomReader && pill;
        if (progressBar) {
          const unread = body.getBoundingClientRect().bottom - progressBar.getBoundingClientRect().top;
          const scroll = Math.max(0, scroller.scrollTop);
          const percent = unread <= 0 || atBottom ? 100 : Math.round(100 * scroll / (scroll + unread));
          if (feldspar) feldspar.progress(percent);
          else {
            pill.style.setProperty("--reading-progress", percent + "%");
            if (summary) summary.setAttribute("aria-valuenow", String(percent));
            else toggle?.setAttribute("aria-description", label.textContent + " · " + percent + "%");
          }
        }
        hashTarget = void 0;
      });
    };
    const fromHash = () => {
      try {
        const id = decodeURIComponent(window2.location.hash.slice(1));
        hashTarget = headings.find((heading) => heading.id === id);
      } catch {
        hashTarget = void 0;
      }
      refresh();
    };
    events.on(toggle, "click", () => {
      const open = dropdown.hidden;
      if (!open) return close(true);
      dropdown.hidden = false;
      toggle.setAttribute("aria-expanded", "true");
      toggle.setAttribute("aria-label", "목차 닫기");
      (dropdown.querySelector('[aria-current="location"]') || dropdown.querySelector("a"))?.focus(
        { preventScroll: true }
      );
    });
    for (const item of items)
      events.on(item.querySelector("a"), "click", () => {
        close();
        const heading = headings.find((entry) => entry.id === item.dataset.tocTarget);
        if (heading) {
          heading.setAttribute("tabindex", "-1");
          heading.focus({ preventScroll: true });
          hashTarget = heading;
          refresh();
        }
      });
    events.on(document2, "click", (event) => {
      if (!strip?.contains(event.target)) close();
    });
    events.on(document2, "keydown", (event) => {
      if (event.key === "Escape" && dropdown && !dropdown.hidden) {
        event.preventDefault();
        close(true);
      }
    });
    events.on(
      window2,
      "scroll",
      () => {
        scrolled = true;
        refresh();
      },
      { passive: true }
    );
    events.on(window2, "resize", refresh);
    events.on(window2, "hashchange", fromHash);
    events.on(window2, "pagehide", () => {
      suspended = true;
      scrolled = false;
      close();
      readingBar.reset();
    });
    events.on(window2, "pageshow", () => {
      suspended = false;
      refresh();
    });
    events.on(body, "load", refresh, true);
    const observer = typeof window2.ResizeObserver === "function" ? new window2.ResizeObserver(refresh) : null;
    [
      header,
      toggle,
      body,
      scope,
      anchor.closest?.(".article")?.querySelector(".article-bottom-nav")
    ].filter(Boolean).forEach((node) => observer?.observe(node));
    const appearance = typeof window2.MutationObserver === "function" ? new window2.MutationObserver(() => {
      close();
      refresh();
    }) : null;
    appearance?.observe(root, { attributes: true, attributeFilter: ["data-theme"] });
    document2.fonts?.ready.then(refresh);
    fromHash();
    return {
      refresh,
      dispose() {
        disposed = true;
        events.dispose();
        observer?.disconnect();
        appearance?.disconnect();
        if (frame) window2.cancelAnimationFrame(frame);
        close();
        themeReader?.dispose();
        setBottomReader(false);
        readingBar.dispose();
        scope.style.removeProperty("--note-heading-offset");
      }
    };
  }
  function mountNoteNavigation({ config: config2, loadBooks }, { document: document2, window: window2, location: location2 } = globalThis) {
    const article = document2.querySelector('[data-theme-piece="article"]');
    const toc = article && !article.querySelector("[data-protected-post]") ? mountNoteToc(article, { document: document2, window: window2 }) : null;
    const related = mountBrumalRelated(article, config2, { document: document2, window: window2 });
    const bottom = article?.querySelector(".article-bottom-nav");
    let disposed = false, pending, loaded;
    const loadBook = () => {
      if (disposed || !bottom) return Promise.reject(new Error("Navigation unavailable"));
      if (loaded) return Promise.resolve(loaded);
      if (pending) return pending;
      pending = Promise.resolve().then(loadBooks).then((books) => {
        if (disposed) return;
        const neighbors = bookNeighbors(
          books,
          location2.pathname,
          config2.postPrefix,
          location2.origin
        );
        if (!neighbors) throw new Error("Book not found");
        for (const direction of ["prev", "next"]) {
          const entry = neighbors[direction];
          const link = bottom.querySelector(`[data-nav-${direction}]`);
          if (!entry || !link) {
            const empty = bottom.querySelector(`[data-nav-${direction}-empty]`);
            empty.setAttribute(
              "aria-label",
              direction === "prev" ? "이전글 없음" : "다음글 없음"
            );
            continue;
          }
          link.href = entry.href;
          link.querySelector(`[data-nav-${direction}-title]`).textContent = entry.label;
          link.title = `${direction === "prev" ? "이전 글" : "다음 글"}: ${entry.label}`;
          link.setAttribute("aria-label", link.title);
          link.hidden = false;
          bottom.querySelector(`[data-nav-${direction}-empty]`).hidden = true;
        }
        loaded = neighbors;
        return neighbors;
      }).finally(() => {
        pending = null;
      });
      return pending;
    };
    const list = bottom && mountPageList(bottom, { document: document2, window: window2, loadBook });
    const refresh = () => {
      related?.refresh();
      toc?.refresh();
      if (!disposed && bottom) void loadBook().catch(() => {
      });
    };
    refresh();
    return {
      refresh,
      dispose() {
        disposed = true;
        related?.dispose();
        toc?.dispose();
        list?.dispose();
      }
    };
  }

  // client/palette.mjs
  function mountPalettes({ root, nav, current, onSelect }) {
    const events = listeners();
    const palettePickers = [];
    const disposers = [];
    document.querySelectorAll("[data-palette-picker]").forEach((picker) => {
      const summary = picker.querySelector("summary");
      const panel = picker.querySelector("[data-palette-options]");
      const choices = [...panel.querySelectorAll("[data-palette-choice]")];
      document.body.append(panel);
      const viewport = window.visualViewport;
      const watchingEvents = listeners();
      let frame = 0;
      let watching = false;
      const contains = (target) => picker.contains(target) || panel.contains(target);
      const close = (focus = false) => {
        picker.open = false;
        panel.hidden = true;
        summary.setAttribute("aria-expanded", "false");
        window.cancelAnimationFrame(frame);
        frame = 0;
        watchingEvents.dispose();
        observer?.disconnect();
        watching = false;
        if (focus) summary.focus({ preventScroll: true });
      };
      const position = () => {
        if (!picker.open) return;
        const anchor = summary.getBoundingClientRect();
        const menu = nav?.getBoundingClientRect();
        const left = viewport?.offsetLeft || 0, top = viewport?.offsetTop || 0;
        const width = viewport?.width || root.clientWidth, height = viewport?.height || root.clientHeight;
        if (!summary.isConnected || !anchor.width || !anchor.height || anchor.bottom <= Math.max(top, menu?.top ?? top) || anchor.top >= Math.min(top + height, menu?.bottom ?? top + height) || anchor.right <= left || anchor.left >= left + width) {
          close();
          return;
        }
        const edge = 8, gap = 4;
        const minX = left + edge, minY = top + edge;
        panel.style.maxWidth = Math.max(0, width - edge * 2) + "px";
        panel.style.maxHeight = Math.max(0, height - edge * 2) + "px";
        const below = Math.max(0, top + height - edge - anchor.bottom - gap), above = Math.max(0, anchor.top - gap - minY);
        const up = below < panel.scrollHeight + 2 && above > below;
        panel.style.maxHeight = Math.max(0, up ? above : below) + "px";
        const box = panel.getBoundingClientRect();
        panel.style.left = Math.max(minX, Math.min(anchor.left, left + width - edge - box.width)) + "px";
        panel.style.top = Math.max(
          minY,
          Math.min(
            up ? anchor.top - gap - box.height : anchor.bottom + gap,
            top + height - edge - box.height
          )
        ) + "px";
      };
      const schedule = (event) => {
        if (!picker.open || panel.contains(event?.target) || frame) return;
        frame = window.requestAnimationFrame(() => {
          frame = 0;
          position();
        });
      };
      const observer = typeof window.ResizeObserver === "function" ? new window.ResizeObserver(schedule) : null;
      const open = () => {
        picker.open = true;
        panel.hidden = false;
        summary.setAttribute("aria-expanded", "true");
        position();
        if (!picker.open || watching) return;
        watching = true;
        watchingEvents.on(window, "resize", schedule);
        watchingEvents.on(window, "scroll", schedule, true);
        watchingEvents.on(viewport, "resize", schedule);
        watchingEvents.on(viewport, "scroll", schedule);
        observer?.observe(summary);
        if (nav) observer?.observe(nav);
      };
      const selected = () => choices.find((button) => button.dataset.paletteChoice === current()) || choices[0];
      const choose = (button) => {
        const next = button.dataset.paletteChoice;
        onSelect(next);
        position();
      };
      choices.forEach(
        (button) => events.on(button, "click", () => {
          choose(button);
          close(true);
        })
      );
      events.on(summary, "click", (event) => {
        event.preventDefault();
        picker.open ? close() : open();
      });
      events.on(summary, "keydown", (event) => {
        if (["ArrowDown", "ArrowUp", "Home", "End"].includes(event.key)) {
          event.preventDefault();
          open();
          if (picker.open)
            (event.key === "Home" ? choices[0] : event.key === "End" ? choices.at(-1) : selected())?.focus();
        } else if (event.key === "Tab" && !event.shiftKey && picker.open) {
          event.preventDefault();
          selected()?.focus();
        }
      });
      const keydown = (event) => {
        if (event.key === "Escape" && picker.open) {
          event.preventDefault();
          event.stopPropagation();
          close(true);
          return;
        }
        const index = choices.indexOf(event.target);
        if (event.key === "Tab" && (index >= 0 || event.target === panel)) {
          if (event.shiftKey) event.preventDefault();
          close(true);
          return;
        }
        if (index < 0) return;
        let next = index;
        if (event.key === "ArrowDown" || event.key === "ArrowRight")
          next = (index + 1) % choices.length;
        else if (event.key === "ArrowUp" || event.key === "ArrowLeft")
          next = (index + choices.length - 1) % choices.length;
        else if (event.key === "Home") next = 0;
        else if (event.key === "End") next = choices.length - 1;
        else return;
        event.preventDefault();
        choose(choices[next]);
        choices[next].focus();
      };
      const focusout = (event) => {
        if (!contains(event.relatedTarget)) close();
      };
      events.on(picker, "keydown", keydown);
      events.on(panel, "keydown", keydown);
      events.on(picker, "focusout", focusout);
      events.on(panel, "focusout", focusout);
      events.on(picker, "toggle", () => picker.open ? open() : close());
      const outside = (event) => {
        if (!contains(event.target)) close();
      };
      const pagehide = () => close();
      events.on(document, "click", outside);
      events.on(window, "pagehide", pagehide);
      disposers.push(() => {
        close();
        picker.append(panel);
      });
      palettePickers.push({ contains, close });
    });
    return {
      pickers: palettePickers,
      dispose() {
        events.dispose();
        disposers.splice(0).forEach((dispose) => dispose());
      }
    };
  }

  // client/search.mjs
  function createSearch(config2) {
    let pageGeneration = 0, queryGeneration = 0, indexPromise;
    const loadIndex = () => indexPromise ??= fetch(config2.searchUrl).then((response) => {
      if (!response.ok) throw new Error("Search index unavailable");
      return response.json();
    }).then(
      (entries) => entries.map((entry) => ({
        entry,
        text: [entry.title, entry.body, entry.folder, ...entry.tags].join(" ").toLocaleLowerCase()
      }))
    ).catch((error) => {
      indexPromise = void 0;
      throw error;
    });
    const events = listeners();
    const bindSearch = (preservedQuery) => {
      events.dispose();
      const generation = ++pageGeneration;
      const form = document.querySelector("[data-search-form]");
      const input = document.querySelector("[data-search-input]");
      const results = document.querySelector("[data-search-results]");
      const status = document.querySelector("[data-search-status]");
      if (!form || !input || !results || !status) return;
      const run = async (syncUrl = false) => {
        const request = ++queryGeneration;
        const value = input.value.trim();
        const query = value.toLocaleLowerCase();
        const current = () => generation === pageGeneration && request === queryGeneration && input.isConnected !== false;
        let entries;
        try {
          entries = await loadIndex();
        } catch {
          if (current()) status.textContent = "검색 색인을 불러오지 못했습니다.";
          return;
        }
        if (!current()) return;
        const found = (query ? entries.filter(({ text }) => text.includes(query)) : entries).map(({ entry }) => entry);
        results.replaceChildren(
          ...found.map((entry) => {
            const li = document.createElement("li");
            const row = document.createElement("div");
            row.className = "post-row";
            const strong = document.createElement("strong");
            strong.className = "linked-post-title";
            const folder = document.createElement("a");
            folder.setAttribute(
              "href",
              config2.homeUrl + "#" + encodeURIComponent(entry.bookId)
            );
            folder.setAttribute("data-blog-book", entry.bookId);
            folder.textContent = entry.folder;
            const post = document.createElement("a");
            post.className = "post-title-link";
            post.setAttribute(
              "href",
              config2.postPrefix + encodeURIComponent(entry.permalink) + "/"
            );
            post.textContent = entry.title;
            strong.append(folder, " / ", post);
            const span = document.createElement("span");
            span.className = "post-meta";
            span.textContent = entry.tags.map((tag) => "#" + tag).join(" · ");
            row.append(strong, span);
            li.append(row);
            return li;
          })
        );
        status.textContent = found.length + "개 결과";
        if (syncUrl) {
          const url = new URL(location.href);
          query ? url.searchParams.set("q", value) : url.searchParams.delete("q");
          history.replaceState(null, "", url);
        }
      };
      events.on(form, "submit", (event) => {
        event.preventDefault();
        void run(true);
      });
      input.value = preservedQuery ?? new URL(location.href).searchParams.get("q") ?? "";
      void run();
    };
    return {
      bind: bindSearch,
      invalidate: () => {
        pageGeneration++;
        events.dispose();
      }
    };
  }

  // client/theme-controller.mjs
  function applyArticleAppearance(root, mount, next) {
    const articleShell = mount.querySelector("[data-article-shell]");
    if (!articleShell) return false;
    root.dataset.theme = next;
    root.dataset.layallTheme = next;
    articleShell.className = next === "docs" ? "docs-layout" : "article-frame";
    articleShell.querySelector("[data-article-main]").className = next === "docs" ? "docs-content" : "article-shell theme-article-" + next;
    return true;
  }
  function createThemeController({
    config: config2,
    root,
    mount,
    beforeReplace,
    onPageMounted,
    onArticleAppearance
  }) {
    const events = listeners();
    const colorModes = /* @__PURE__ */ new Set(["light", "dark", "system"]);
    const layoutThemes = new Set(config2.themeOrder);
    const authorTheme = config2.theme;
    const layoutKey = config2.layoutStorageKey;
    const pool = document.querySelector("[data-theme-pool]");
    const readStored = (key) => {
      try {
        return localStorage.getItem(key) || "";
      } catch {
        return "";
      }
    };
    const writeStored = (key, value) => {
      try {
        localStorage.setItem(key, value);
      } catch {
      }
    };
    const syncColor = () => document.querySelectorAll("[data-color]").forEach(
      (button) => button.setAttribute(
        "aria-pressed",
        String(button.dataset.color === root.dataset.colorMode)
      )
    );
    const paletteNames = config2.paletteNames;
    const syncLayout = () => {
      document.querySelectorAll("[data-layout-theme]").forEach((select) => select.value = root.dataset.theme);
      document.querySelectorAll("[data-palette-choice]").forEach((button) => {
        const selected = button.dataset.paletteChoice === root.dataset.theme;
        button.setAttribute("aria-checked", String(selected));
        button.setAttribute("tabindex", selected ? "0" : "-1");
      });
      document.querySelectorAll("[data-palette-current]").forEach((node) => {
        node.textContent = paletteNames[root.dataset.theme];
        node.parentElement?.setAttribute("data-palette", root.dataset.theme);
      });
    };
    const activate = (next, preserveInput = true) => {
      if (!layoutThemes.has(next) || !mount) return false;
      if (root.dataset.theme === next) return true;
      if (applyArticleAppearance(root, mount, next)) {
        syncLayout();
        onArticleAppearance();
        return true;
      }
      const template = document.querySelector('template[data-theme-layout="' + next + '"]');
      if (!template) return false;
      const query = preserveInput ? document.querySelector("[data-search-input]")?.value : void 0;
      const fragment = template.content.cloneNode(true);
      fragment.querySelectorAll("[data-layout-id]").forEach((node) => {
        node.id = node.dataset.layoutId;
        node.removeAttribute("data-layout-id");
      });
      const retained = new Map(
        [...document.querySelectorAll("[data-theme-piece]")].map((node) => [
          node.dataset.themePiece,
          node
        ])
      );
      const used = /* @__PURE__ */ new Set();
      beforeReplace();
      fragment.querySelectorAll("[data-theme-slot]").forEach((target) => {
        const piece = retained.get(target.dataset.themeSlot);
        if (piece) {
          used.add(target.dataset.themeSlot);
          target.replaceWith(piece);
        }
      });
      if (pool)
        pool.replaceChildren(
          ...[...retained].filter(([name]) => !used.has(name)).map(([, node]) => node)
        );
      root.dataset.theme = next;
      root.dataset.layallTheme = next;
      mount.replaceChildren(fragment);
      syncLayout();
      onPageMounted(query);
      return true;
    };
    const savedColor = readStored("layall-color-mode");
    if (colorModes.has(savedColor)) root.dataset.colorMode = savedColor;
    syncColor();
    document.querySelectorAll("[data-color]").forEach(
      (button) => events.on(button, "click", () => {
        const mode = button.dataset.color;
        if (!colorModes.has(mode)) return;
        root.dataset.colorMode = mode;
        writeStored("layall-color-mode", mode);
        syncColor();
      })
    );
    document.querySelectorAll("[data-layout-theme]").forEach(
      (select) => events.on(select, "change", () => {
        const next = select.value;
        if (!layoutThemes.has(next)) {
          syncLayout();
          return;
        }
        if (activate(next)) writeStored(layoutKey, next);
        else syncLayout();
      })
    );
    return {
      current: () => root.dataset.theme,
      select(next) {
        const success = activate(next);
        if (success) writeStored(layoutKey, next);
        else syncLayout();
        return success;
      },
      restore() {
        const remembered = readStored(layoutKey);
        if (layoutThemes.has(remembered) && remembered !== authorTheme && activate(remembered, false)) {
          if (mount?.querySelector("[data-article-shell]")) onPageMounted();
        } else {
          root.dataset.theme = authorTheme;
          root.dataset.layallTheme = authorTheme;
          syncLayout();
          onPageMounted();
        }
      },
      dispose: () => events.dispose()
    };
  }

  // core/mp4.mjs
  function inspectMp4(bytes) {
    if (bytes.length < 32 || bytes.length > 20 * 1024 * 1024) return null;
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    const fourcc = (at) => String.fromCharCode(...bytes.subarray(at, at + 4));
    let remaining = 2e4;
    const boxes = (start, end) => {
      const result = [];
      while (start < end) {
        if (--remaining < 0 || start + 8 > end) throw new Error("Invalid MP4 box");
        let size = view.getUint32(start);
        let header = 8;
        if (size === 1) {
          if (start + 16 > end || view.getUint32(start + 8) !== 0)
            throw new Error("Oversized MP4 box");
          size = view.getUint32(start + 12);
          header = 16;
        } else if (size === 0) size = end - start;
        if (size < header || start + size > end) throw new Error("Truncated MP4 box");
        result.push({ type: fourcc(start + 4), start: start + header, end: start + size });
        start += size;
      }
      return result;
    };
    const aac = (start, end) => {
      const descriptor = (at2) => {
        const tag = bytes[at2++];
        let size = 0, count = 0, value;
        do {
          if (at2 >= end || count++ === 4) throw new Error("Invalid descriptor");
          value = bytes[at2++];
          size = size * 128 + (value & 127);
        } while (value & 128);
        if (at2 + size > end) throw new Error("Truncated descriptor");
        return { tag, start: at2, end: at2 + size };
      };
      const es = descriptor(start + 4);
      if (es.tag !== 3 || es.start + 3 > es.end) return false;
      const flags = bytes[es.start + 2];
      let at = es.start + 3;
      if (flags & 128) at += 2;
      if (flags & 64) at += 1 + bytes[at];
      if (flags & 32) at += 2;
      const decoder = descriptor(at);
      if (decoder.tag !== 4 || decoder.start + 13 > decoder.end || decoder.end > es.end || bytes[decoder.start] !== 64)
        return false;
      const config2 = descriptor(decoder.start + 13);
      return config2.tag === 5 && config2.end <= decoder.end && config2.end - config2.start >= 2 && [2, 5, 29].includes(bytes[config2.start] >>> 3);
    };
    try {
      const top = boxes(0, bytes.length);
      const ftyp = top[0];
      if (ftyp.type !== "ftyp" || ftyp.end - ftyp.start < 8) return null;
      const brands = [fourcc(ftyp.start)];
      for (let at = ftyp.start + 8; at + 4 <= ftyp.end; at += 4) brands.push(fourcc(at));
      if (!brands.some((brand) => /^(isom|iso[2-9]|mp4[12]|avc1)$/.test(brand))) return null;
      const moov = top.find((box) => box.type === "moov");
      if (!moov || !top.some((box) => box.type === "mdat" && box.end > box.start)) return null;
      let video = 0, audio = 0, width = 0, height = 0;
      let audioCodec = "";
      for (const trak of boxes(moov.start, moov.end).filter((box) => box.type === "trak")) {
        let parent = trak;
        for (const type of ["mdia", "minf", "stbl", "stsd"]) {
          const child = boxes(parent.start, parent.end).find((box) => box.type === type);
          if (!child) return null;
          parent = child;
        }
        if (parent.start + 8 > parent.end) return null;
        const entries = boxes(parent.start + 8, parent.end);
        if (entries.length !== 1 || view.getUint32(parent.start + 4) !== 1) return null;
        const entry = entries[0];
        if (entry.type === "avc1" || entry.type === "avc3") {
          if (entry.start + 78 > entry.end) return null;
          const config2 = boxes(entry.start + 78, entry.end).find(
            (box) => box.type === "avcC"
          );
          if (!config2 || config2.end - config2.start < 7 || bytes[config2.start] !== 1)
            return null;
          width = view.getUint16(entry.start + 24);
          height = view.getUint16(entry.start + 26);
          if (!width || !height || Math.max(width, height) > 4096) return null;
          video++;
        } else if (entry.type === "mp4a" || entry.type === "Opus") {
          if (entry.start + 28 > entry.end || view.getUint16(entry.start + 8) !== 0)
            return null;
          const config2 = boxes(entry.start + 28, entry.end).find(
            (box) => box.type === (entry.type === "mp4a" ? "esds" : "dOps")
          );
          if (!config2) return null;
          if (entry.type === "mp4a" ? !aac(config2.start, config2.end) : config2.end - config2.start < 11 || bytes[config2.start] !== 0 || !bytes[config2.start + 1])
            return null;
          audioCodec = entry.type === "mp4a" ? "aac" : "opus";
          audio++;
        } else return null;
      }
      return video === 1 && audio <= 1 ? { width, height, audio: audio === 1, audioCodec } : null;
    } catch {
      return null;
    }
  }

  // client/video.mjs
  var MAX_BYTES = 20 * 1024 * 1024;
  var MAX_ENVELOPE = Math.ceil(MAX_BYTES / 3) * 4 + 16384;
  async function readVideoEnvelope(path, signal, platform = globalThis) {
    const url = new platform.URL(path, platform.location.href);
    if (url.origin !== platform.location.origin || url.search || url.hash || url.username || url.password || !/^\/(?:[a-zA-Z0-9._~-]+\/)*assets\/posts\/[a-zA-Z0-9_-]+\/downloads\/[a-f0-9]{64}\.layall-download\.json$/.test(
      url.pathname
    ) || url.pathname.split("/").some((part) => part === "." || part === ".."))
      throw new Error("Invalid video URL");
    const response = await platform.fetch(url.href, {
      signal,
      credentials: "omit",
      redirect: "error"
    });
    if (!response.ok || !response.body || Number(response.headers.get("content-length")) > MAX_ENVELOPE)
      throw new Error("Video unavailable");
    const reader = response.body.getReader();
    const decoder = new TextDecoder();
    let total = 0, text = "";
    try {
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        total += value.length;
        if (total > MAX_ENVELOPE) throw new Error("Video too large");
        text += decoder.decode(value, { stream: true });
      }
      text += decoder.decode();
    } finally {
      await reader.cancel().catch(() => {
      });
      reader.releaseLock();
    }
    const envelope = JSON.parse(text);
    if (envelope.format !== "layall-download" || envelope.version !== 1 || envelope.mimeType !== "video/mp4" || typeof envelope.data !== "string" || envelope.data.length > Math.ceil(MAX_BYTES / 3) * 4 || !/^[A-Za-z0-9+/]*={0,2}$/.test(envelope.data))
      throw new Error("Invalid video envelope");
    const binary = platform.atob(envelope.data);
    const bytes = Uint8Array.from(binary, (c) => c.charCodeAt(0));
    if (!inspectMp4(bytes)) throw new Error("Invalid MP4");
    return new platform.Blob([bytes], { type: "video/mp4" });
  }
  function mountPublicVideos(root, platform = globalThis) {
    const events = listeners();
    const active = /* @__PURE__ */ new Map();
    let disposed = false, suspended = false, generation = 0;
    const clear = () => {
      generation++;
      for (const [video, entry] of active) {
        entry.abort.abort();
        clearTimeout(entry.timer);
        video.onerror = null;
        video.pause();
        video.removeAttribute("src");
        video.load();
        if (entry.url) platform.URL.revokeObjectURL(entry.url);
      }
      active.clear();
    };
    const refresh = () => {
      clear();
      if (disposed || suspended || !root) return;
      const current = generation;
      void (async () => {
        for (const video of root.querySelectorAll("video[data-layall-video-envelope]")) {
          if (disposed || suspended || current !== generation) return;
          const entry = { abort: new AbortController(), url: null, timer: null };
          active.set(video, entry);
          entry.timer = setTimeout(() => entry.abort.abort(), 3e4);
          const status = video.parentElement?.querySelector("[data-video-status]");
          if (status) status.textContent = "동영상 불러오는 중…";
          try {
            const blob = await readVideoEnvelope(
              video.dataset.layallVideoEnvelope,
              entry.abort.signal,
              platform
            );
            if (current !== generation || disposed) return;
            if (entry.abort.signal.aborted) throw new Error("Video timeout");
            entry.url = platform.URL.createObjectURL(blob);
            video.muted = true;
            video.onerror = () => {
              if (status)
                status.textContent = "이 브라우저에서 동영상을 재생할 수 없습니다.";
            };
            video.src = entry.url;
            if (status) status.textContent = "";
            if (video.autoplay) void video.play()?.catch(() => {
            });
          } catch {
            if (current === generation && !disposed && status)
              status.textContent = "동영상을 불러오지 못했습니다. 페이지를 새로고침해 주세요.";
          } finally {
            clearTimeout(entry.timer);
          }
        }
      })();
    };
    events.on(platform.window, "pagehide", () => {
      suspended = true;
      clear();
    });
    events.on(platform.window, "pageshow", (event) => {
      if (event.persisted) {
        suspended = false;
        refresh();
      }
    });
    events.on(platform.window, "layall:article-content", refresh);
    refresh();
    return {
      clear,
      refresh,
      dispose() {
        disposed = true;
        events.dispose();
        clear();
      }
    };
  }

  // client/site.mjs
  function mountSite(config2, discussionConfig) {
    const events = listeners();
    const root = document.documentElement;
    root.dataset.js = "true";
    const mount = document.querySelector("[data-theme-view]");
    const docs = createDocsNavigation({ config: config2, root, mount });
    const search = createSearch(config2);
    const blog = createBlogHome({ mount });
    const widgets = createHomeWidgets({ mount });
    const nav = document.querySelector("[data-nav]");
    const navToggle = document.querySelector("[data-nav-toggle]");
    let noteNavigation;
    const videos = mountPublicVideos(document);
    const themes = createThemeController({
      config: config2,
      root,
      mount,
      beforeReplace() {
        videos.clear();
        search.invalidate();
        docs.invalidate();
        blog.dispose();
        widgets.dispose();
      },
      onArticleAppearance() {
        docs.bind();
        noteNavigation?.refresh();
      },
      onPageMounted(query) {
        videos.refresh();
        docs.bind();
        search.bind(query);
        blog.bind();
        widgets.bind();
        noteNavigation?.refresh();
      }
    });
    const palettes2 = mountPalettes({ root, nav, current: themes.current, onSelect: themes.select });
    const navigation = mountNavigation({
      nav,
      navToggle,
      palettePickers: palettes2.pickers
    });
    noteNavigation = mountNoteNavigation({ config: config2, loadBooks: docs.loadBooks });
    themes.restore();
    const code = mountArticleCode(
      document.querySelector('[data-theme-piece="article"]'),
      { document, window },
      config2.diagram,
      config2.highlight
    );
    const disposeDiscussion = discussionConfig ? mountDiscussion(discussionConfig) : null;
    let disposed = false;
    const controller = {
      dispose() {
        if (disposed) return;
        disposed = true;
        events.dispose();
        videos.dispose();
        disposeDiscussion?.();
        code.dispose();
        palettes2.dispose();
        navigation.dispose();
        noteNavigation.dispose();
        themes.dispose();
        blog.dispose();
        docs.dispose();
        widgets.dispose();
        search.invalidate();
      }
    };
    events.on(window, "pagehide", (event) => {
      if (!event.persisted) controller.dispose();
    });
    return controller;
  }

  // client/site-entry.mjs
  var config = readConfig("[data-site-config]");
  if (config) {
    mountSite(config, readConfig("[data-discussion-config]"));
    registerWorker(config.pwa);
  }
})();
