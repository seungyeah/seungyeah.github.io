"use strict";
(() => {
  // render/text.mjs
  var esc = (value) => String(value ?? "").replace(
    /[&<>\"]/g,
    (character) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[character]
  );
  var safeExternal = (value) => {
    try {
      const url = new URL(String(value ?? ""));
      return url.protocol === "https:" || url.protocol === "http:" ? url.href : null;
    } catch {
      return null;
    }
  };
  var isInternalHostname = (value) => {
    const hostname = String(value ?? "").toLowerCase().replace(/^\[|\]$/g, "").replace(/\.$/, "");
    if (!hostname || hostname === "localhost" || /\.(?:localhost|local|internal)$/.test(hostname))
      return true;
    const ipv4 = hostname.split(".").map(Number);
    if (ipv4.length === 4 && ipv4.every((part) => Number.isInteger(part) && part >= 0 && part <= 255)) {
      const [first, second] = ipv4;
      return first === 0 || first === 10 || first === 127 || first === 100 && second >= 64 && second <= 127 || first === 169 && second === 254 || first === 172 && second >= 16 && second <= 31 || first === 192 && second === 168 || first >= 224;
    }
    if (hostname.includes(":"))
      return hostname === "::" || hostname === "::1" || /^f[cd]/.test(hostname) || /^fe[89ab]/.test(hostname);
    return !hostname.includes(".");
  };
  var safeSocialImage = (value) => {
    try {
      const url = new URL(String(value ?? ""));
      return url.protocol === "https:" && !url.username && !url.password && !isInternalHostname(url.hostname) ? url.href : null;
    } catch {
      return null;
    }
  };
  var plainText = (value) => String(value ?? "").replace(/```[\s\S]*?```/g, " ").replace(/!?(\[([^\]]*)\])\([^)]*\)/g, "$2").replace(/[#>*_`~-]/g, " ").replace(/\s+/g, " ").trim();
  function readingTimeLabel(html, locale) {
    const text = html.replace(/<[^>]*>|&(?:#\d+|#x[\da-f]+|\w+);/gi, " ");
    const unspaced = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}]/gu;
    const characters = text.match(unspaced)?.length ?? 0;
    const words = text.replace(unspaced, " ").match(/[\p{L}\p{N}]+/gu)?.length ?? 0;
    const minutes = Math.ceil(words / 200 + characters / 400);
    if (!minutes) return "";
    return /^en\b/i.test(locale) ? `${minutes} min read` : `읽는 데 약 ${minutes}분`;
  }
  var excerpt = (value, limit = 180) => {
    const text = plainText(value);
    return text.length > limit ? `${text.slice(0, limit).trimEnd()}…` : text;
  };
  var slugify = (value) => {
    const slug = String(value ?? "").normalize("NFKD").toLowerCase().replace(/[^\p{Letter}\p{Number}]+/gu, "-").replace(/^-|-$/g, "");
    return slug || "section";
  };

  // render/quadrat-map.mjs
  var levels = ["severe", "very-strong", "strong", "moderate"];
  var areaOrder = ["water", ...[...levels].reverse()];
  var labels = {
    en: { levels: ["Severe", "Very strong", "Strong", "Moderate"], epicenter: "Epicenter", source: "Source" },
    ko: { levels: ["심한 진동", "매우 강함", "강함", "보통"], epicenter: "진앙", source: "출처" }
  };
  var width = 416;
  var height = 300;
  var coordinate = (point) => Array.isArray(point) && Number.isFinite(point[0]) && Number.isFinite(point[1]) && Math.abs(point[0]) <= 180 && Math.abs(point[1]) < 90;
  var nonempty = (value) => typeof value === "string" && value.trim().length > 0;
  function mapShapes(features) {
    const shapes = [];
    for (const feature of features) {
      const geometry = feature?.geometry;
      const props = feature?.properties;
      if (feature?.type !== "Feature" || !geometry || !props) return null;
      const coords = geometry.coordinates;
      if (geometry.type === "Point") {
        const role2 = props.role || "city";
        if (!["city", "region", "epicenter"].includes(role2) || !coordinate(coords)) return null;
        if (role2 !== "epicenter" && !nonempty(props.name)) return null;
        shapes.push({ role: role2, point: coords, label: nonempty(props.name) ? props.name.trim() : "", left: props.labelSide === "left" });
        continue;
      }
      const role = props.role === "water" ? "water" : props.intensity;
      const polygons = geometry.type === "Polygon" ? [coords] : geometry.type === "MultiPolygon" ? coords : null;
      if (!levels.includes(role) && role !== "water" || !Array.isArray(polygons) || !polygons.length) return null;
      for (const rings of polygons) {
        if (!Array.isArray(rings) || !rings.length || !rings.every((ring) => Array.isArray(ring) && ring.length >= 4 && ring.every(coordinate))) return null;
        shapes.push({ role, rings });
      }
    }
    return shapes;
  }
  function projection(shapes) {
    let west = Infinity, east = -Infinity, south = Infinity, north = -Infinity, origin;
    const longitude = (lng) => (lng - origin + 540) % 360 - 180;
    function include([lng, lat]) {
      origin ??= lng;
      west = Math.min(west, longitude(lng));
      east = Math.max(east, longitude(lng));
      south = Math.min(south, lat);
      north = Math.max(north, lat);
    }
    for (const shape of shapes) {
      if (shape.point) include(shape.point);
      else for (const ring of shape.rings) ring.forEach(include);
    }
    const kmLat = 111.195;
    const kmLon = kmLat * Math.cos((north + south) * Math.PI / 360);
    if (east - west > 180 || !(east > west && north > south)) return null;
    const pxPerKm = Math.min((width - 64) / ((east - west) * kmLon), (height - 68) / ((north - south) * kmLat));
    if (!Number.isFinite(pxPerKm) || pxPerKm <= 0) return null;
    return {
      xy: ([lng, lat]) => [
        +(width / 2 + (longitude(lng) - (east + west) / 2) * kmLon * pxPerKm).toFixed(2),
        +(height / 2 + ((north + south) / 2 - lat) * kmLat * pxPerKm).toFixed(2)
      ],
      pxPerKm
    };
  }
  function distanceScale(pxPerKm) {
    function bar(kmPerUnit, unit, y) {
      const limit = 88 / (pxPerKm * kmPerUnit);
      const base = 10 ** Math.floor(Math.log10(limit));
      const units = ([5, 2, 1].find((step) => step * base <= limit) || 1) * base;
      const length = +(units * kmPerUnit * pxPerKm).toFixed(2);
      const start = width - 12 - length;
      return `<text x="${start}" y="${y - 6}">${+units.toPrecision(3)} ${unit}</text><path d="M${start} ${y - 3}v6m0-3h${length}m0-3v6"/>`;
    }
    return `<g class="quadrat-scale">${bar(1, "km", height - 31)}${bar(1.609344, "mi", height - 9)}</g>`;
  }
  function annotation(shape, xy, copy3) {
    const [x, y] = xy(shape.point);
    const name = esc(nonempty(shape.label) ? shape.label : copy3.epicenter);
    if (shape.role === "region") return `<text class="quadrat-region" x="${x}" y="${y}" text-anchor="middle">${name}</text>`;
    const left = shape.left || x > width * 0.7;
    const offset = shape.role === "epicenter" ? 24 : 9;
    const dx = left ? -offset : offset;
    const labelX = x + dx;
    const anchor = left ? "end" : "start";
    const marker = shape.role === "epicenter" ? `<path class="quadrat-leader" d="M${x} ${y}h${dx}"/><circle class="quadrat-epicenter-ring" cx="${x}" cy="${y}" r="6"/>` : "";
    return `${marker}<circle class="quadrat-point" cx="${x}" cy="${y}" r="3.2"/><text class="quadrat-label" x="${labelX}" y="${y - 5}" text-anchor="${anchor}">${name}</text>`;
  }
  function quadratMap(source, locale = "ko") {
    if (source.length > 512e3) return "";
    let data;
    try {
      data = JSON.parse(source);
    } catch {
      return "";
    }
    if (data?.type !== "FeatureCollection" || !Array.isArray(data.features) || !data.features.length || !nonempty(data.title) || !nonempty(data.source)) return "";
    const shapes = mapShapes(data.features);
    if (!shapes?.some((shape) => levels.includes(shape.role))) return "";
    const project = projection(shapes);
    if (!project) return "";
    const copy3 = /^en\b/i.test(locale) ? labels.en : labels.ko;
    const areas = shapes.filter((shape) => shape.rings).sort((a, b) => areaOrder.indexOf(a.role) - areaOrder.indexOf(b.role)).map(({ role, rings }) => {
      const path = rings.map((ring) => "M" + ring.map((point) => project.xy(point).join(",")).join("L") + "Z").join("");
      return `<path class="quadrat-${role}" fill-rule="evenodd" d="${path}"/>`;
    }).join("");
    const points = shapes.filter((shape) => shape.point);
    const annotations = points.map((shape) => annotation(shape, project.xy, copy3)).join("");
    const legend = levels.flatMap((level, index) => shapes.some((shape) => shape.role === level) ? [`<li><i class="quadrat-${level}" aria-hidden="true"></i>${copy3.levels[index]}</li>`] : []).join("");
    const title = esc(data.title.trim());
    const placeNames = points.map((shape) => esc(shape.label || copy3.epicenter)).join(", ");
    const url = safeExternal(data.sourceUrl);
    const credit = url ? `<a href="${esc(url)}">${esc(data.source)}</a>` : esc(data.source);
    return `<figure class="quadrat-graphic">
		<figcaption><strong>${title}</strong>${nonempty(data.subtitle) ? `<p>${esc(data.subtitle)}</p>` : ""}</figcaption>
		<ul class="quadrat-legend">${legend}</ul>
		<svg class="quadrat-map" viewBox="0 0 ${width} ${height}" role="img" aria-label="${title}${placeNames ? " · " + placeNames : ""}">${areas}${annotations}${distanceScale(project.pxPerKm)}</svg>
		<div class="quadrat-credit">${copy3.source} · ${credit}</div>
	</figure>`;
  }

  // render/markdown-fences.mjs
  function openFence(line) {
    const match = line.match(/^[ \t]{0,3}(`{3,}|~{3,}|'{3,})[ \t]*([^\s`~']*)/);
    return match ? { marker: match[1][0], length: match[1].length, language: match[2] } : null;
  }
  function closesFence(line, fence) {
    return new RegExp(`^[ 	]{0,3}${fence.marker}{${fence.length},}[ 	]*$`).test(line);
  }

  // render/markdown.mjs
  function createMarkdown({ href = (value) => value, site, locale = site?.locale } = {}) {
    const safeContentHref = (value) => {
      const raw = String(value ?? "").trim();
      if (!raw || raw.startsWith("//") || raw.includes("\\")) return null;
      if (raw.startsWith("#")) return raw.replace(/[^#a-zA-Z0-9_-]/g, "");
      if (raw.startsWith("/")) return href(raw.replace(/\s/g, "%20"));
      if (/^[a-z][a-z0-9+.-]*:/i.test(raw)) return safeExternal(raw);
      return raw.replace(/\s/g, "%20");
    };
    const inlineMarkdown = (source, assets = /* @__PURE__ */ new Map(), figures = false, onImage = null) => {
      const placeholders = [];
      const keep = (html) => {
        const token = `\0${placeholders.length}\0`;
        placeholders.push(html);
        return token;
      };
      let value = String(source ?? "").replace(/\u0000/g, "").replace(/`([^`]+)`/g, (_, code) => keep(`<code>${esc(code)}</code>`));
      value = value.replace(
        /(!?)\[([^\]]*)\]\(([^)\s]+)(?:\s+[\"'][^\"']*[\"'])?\)/g,
        (_, image, label, target) => {
          const attachment = target.startsWith("layall-attachment:");
          const asset = attachment ? assets.get(target.slice("layall-attachment:".length)) : null;
          const safe = attachment ? asset?.url : safeContentHref(target);
          if (!safe || /[\u0000-\u001f\u007f]/.test(safe)) {
            return keep(
              attachment ? `<span class="attachment-missing">첨부파일: ${esc(label || "Attachment")}</span>` : esc(label)
            );
          }
          if (attachment && (asset.videoEnvelope || asset.videoUrl)) {
            const source2 = asset.videoUrl && /^blob:/.test(asset.videoUrl) ? ` src="${esc(asset.videoUrl)}"` : asset.videoEnvelope && /^\/(?!\/)[^\\\s"<>]*\.layall-download\.json$/.test(
              asset.videoEnvelope
            ) ? ` data-layall-video-envelope="${esc(asset.videoEnvelope)}"` : "";
            if (source2) {
              if (asset.posterPublicUrl)
                onImage?.({ url: asset.posterPublicUrl, alt: String(label ?? "") });
              const poster = asset.posterUrl ? ` poster="${esc(asset.posterUrl)}"` : "";
              return keep(
                `<figure class="article-video"><video${source2}${poster} aria-label="${esc(label || "동영상")}" controls autoplay muted loop playsinline preload="metadata"></video>${label.trim() ? `<figcaption>${esc(label)}</figcaption>` : ""}<span data-video-status role="status"></span></figure>`
              );
            }
          }
          if (attachment && asset.mimeType === "video/mp4") {
            return keep(
              '<span class="attachment-missing" role="status">동영상을 재생할 수 없습니다.</span>'
            );
          }
          if (image && (!attachment || asset.image)) {
            const publicUrl = attachment ? asset.publicUrl : safeSocialImage(target);
            if (publicUrl) onImage?.({ url: publicUrl, alt: String(label ?? "") });
            const picture = `<img src="${esc(safe)}" alt="${esc(label)}" loading="lazy" decoding="async">`;
            return keep(
              figures ? `<figure class="article-image">${picture}${label.trim() ? `<figcaption>${esc(label)}</figcaption>` : ""}</figure>` : picture
            );
          }
          return keep(`<a href="${esc(safe)}">${esc(label || "Attachment")}</a>`);
        }
      );
      value = esc(value).replace(/\\\|/g, "|").replace(/\*\*([^*]+)\*\*/g, "<strong>$1</strong>").replace(/__([^_]+)__/g, "<strong>$1</strong>").replace(/(^|[^*])\*([^*]+)\*/g, "$1<em>$2</em>").replace(/(^|[^_])_([^_]+)_/g, "$1<em>$2</em>");
      while (/\u0000\d+\u0000/.test(value))
        value = value.replace(
          /\u0000(\d+)\u0000/g,
          (_, index) => placeholders[Number(index)] ?? ""
        );
      return value;
    };
    const tableCells = (line = "") => {
      let value = line.trim();
      if (!value.includes("|")) return null;
      if (value.startsWith("|")) value = value.slice(1);
      if (value.endsWith("|") && !value.endsWith("\\|")) value = value.slice(0, -1);
      const cells = [];
      let cell = "";
      for (let index = 0; index < value.length; index += 1) {
        if (value[index] === "\\" && index + 1 < value.length) {
          cell += value[index] + value[++index];
        } else if (value[index] === "|") {
          cells.push(cell.trim());
          cell = "";
        } else cell += value[index];
      }
      cells.push(cell.trim());
      return cells;
    };
    const mediaLine = (line, assets) => {
      const pattern = /(!?)\[[^\]]*\]\(([^\s)]+)(?:\s+["'][^"']*["'])?\)/g;
      const media = [...line.matchAll(pattern)];
      return media.length && !line.replace(pattern, "").trim() && media.every((match) => {
        const asset = assets?.get(match[2].replace(/^layall-attachment:/, ""));
        return match[1] || match[2].startsWith("layall-attachment:") && (asset?.videoEnvelope || asset?.videoUrl);
      }) ? media.length : 0;
    };
    const finiteMapCoordinate = (value) => {
      const text = String(value ?? "").trim();
      if (!text) return null;
      const number = Number(text);
      return Number.isFinite(number) ? number : null;
    };
    const mapCoordinatePair = (lat, lng) => {
      if (lat === null || lng === null || Math.abs(lat) > 90 || Math.abs(lng) > 180) return null;
      return { lat, lng };
    };
    const naverCameraPair = (raw) => {
      const parts = String(raw ?? "").split(",");
      if (parts.length < 6) return null;
      return mapCoordinatePair(finiteMapCoordinate(parts[1]), finiteMapCoordinate(parts[0]));
    };
    const parseMapPlaceUrl = (raw) => {
      let url;
      try {
        url = new URL(raw);
      } catch {
        return null;
      }
      if (url.protocol !== "https:" && url.protocol !== "http:") return null;
      const host = url.hostname.replace(/^www\./, "");
      if (host === "google.com" && url.pathname.startsWith("/maps")) {
        const query = url.searchParams.get("query") || url.searchParams.get("q") || "";
        const [latText, lngText] = query.split(",");
        const pair = mapCoordinatePair(
          finiteMapCoordinate(latText),
          finiteMapCoordinate(lngText)
        );
        return pair ? { provider: "google", ...pair } : null;
      }
      if (host === "map.naver.com") {
        const fromPoint = mapCoordinatePair(
          finiteMapCoordinate(url.searchParams.get("lat")),
          finiteMapCoordinate(url.searchParams.get("lng"))
        );
        const pair = fromPoint || naverCameraPair(url.searchParams.get("c"));
        return pair ? { provider: "naver", ...pair } : null;
      }
      return null;
    };
    const naverPlaceOpenUrl = (raw, label, lat, lng) => {
      let url;
      try {
        url = new URL(raw);
      } catch {
        return raw;
      }
      if (url.hostname.replace(/^www\./, "") !== "map.naver.com") return raw;
      if (/\/place\/\d+/.test(url.pathname)) return raw;
      const name = String(label ?? "").trim();
      if (!name) return raw;
      return `https://map.naver.com/p/search/${encodeURIComponent(name)}?c=15.00,0,0,0,dh&lat=${Number(lat).toFixed(6)}&lng=${Number(lng).toFixed(6)}`;
    };
    const mapPlaceFromLine = (line) => {
      const trimmed = String(line ?? "").trim();
      if (!trimmed) return null;
      const pattern = /\[([^\]]*)\]\(([^)\s]+)\)/g;
      const links = [...trimmed.matchAll(pattern)];
      if (!links.length) return null;
      if (trimmed.replace(pattern, "").replace(/[·\s]/g, "").length) return null;
      const places = [];
      for (const match of links) {
        const parsed = parseMapPlaceUrl(match[2]);
        if (!parsed) return null;
        places.push({ label: String(match[1] ?? "").trim(), url: match[2], ...parsed });
      }
      const named = places.find((place) => place.label && place.label !== "네이버 지도") ?? places[0];
      const preferred = places.find((place) => place.provider === "naver") ?? named;
      const label = named.label || `${preferred.lat.toFixed(6)}, ${preferred.lng.toFixed(6)}`;
      return {
        ...preferred,
        label,
        url: preferred.provider === "naver" ? naverPlaceOpenUrl(preferred.url, label, preferred.lat, preferred.lng) : preferred.url
      };
    };
    const mapPlaceTile = (lat, lng, zoom = 16) => {
      const clampedLat = Math.min(85, Math.max(-85, lat));
      const n = 2 ** zoom;
      const worldX = (lng + 180) / 360 * n;
      const latRad = clampedLat * Math.PI / 180;
      const worldY = (1 - Math.log(Math.tan(latRad) + 1 / Math.cos(latRad)) / Math.PI) / 2 * n;
      const tileX = Math.min(n - 1, Math.max(0, Math.floor(worldX)));
      const tileY = Math.min(n - 1, Math.max(0, Math.floor(worldY)));
      return {
        url: `https://tile.openstreetmap.org/${zoom}/${tileX}/${tileY}.png`,
        left: (worldX - tileX) * 100,
        top: (worldY - tileY) * 100
      };
    };
    const mapPlaceCardHtml = (place) => {
      const tile = mapPlaceTile(place.lat, place.lng);
      const caption = place.provider === "naver" ? "네이버 지도" : "Google Map";
      const coords = `${place.lat.toFixed(6)}, ${place.lng.toFixed(6)}`;
      return `<a class="map-place-card" data-map-place="${place.provider}" href="${esc(place.url)}" target="_blank" rel="noopener noreferrer"><span class="map-place-map" aria-hidden="true"><img src="${esc(tile.url)}" alt="" loading="lazy" decoding="async" referrerpolicy="no-referrer"><span class="map-place-pin" style="left:${tile.left.toFixed(2)}%;top:${tile.top.toFixed(2)}%"></span><span class="map-place-credit">© OSM</span></span><span class="map-place-body"><span class="map-place-name">${esc(place.label)}</span><span class="map-place-meta">${esc(caption)}</span><span class="map-place-coords">${esc(coords)}</span></span></a>`;
    };
    const renderMarkdown = (source, assets) => {
      const lines = String(source ?? "").replace(/\r\n?/g, "\n").split("\n");
      const html = [];
      const headings = [];
      let firstImage = null;
      let leadPhoto = null;
      const usedIds = /* @__PURE__ */ new Set();
      const rememberImage = (image) => {
        firstImage ??= image;
      };
      const inline = (value) => inlineMarkdown(value, assets, false, rememberImage);
      let paragraph = [];
      let list = null;
      let fence = null;
      let quote = [];
      const flushParagraph = () => {
        if (!paragraph.length) return;
        for (const line of paragraph) html.push(`<p>${inline(line)}</p>`);
        paragraph = [];
      };
      const flushList = () => {
        if (!list) return;
        html.push(
          `<${list.type}>${list.items.map((item) => `<li>${inline(item)}</li>`).join("")}</${list.type}>`
        );
        list = null;
      };
      const flushQuote = () => {
        if (!quote.length) return;
        html.push(
          `<blockquote>${quote.map((line) => inline(line)).join("<br />")}</blockquote>`
        );
        quote = [];
      };
      const flushAll = () => {
        flushParagraph();
        flushList();
        flushQuote();
      };
      for (let index = 0; index < lines.length; index += 1) {
        const line = lines[index];
        if (fence) {
          if (closesFence(line, fence)) {
            const source2 = fence.lines.join("\n");
            const graphic = fence.language === "quadrat-map" && quadratMap(source2, locale);
            html.push(graphic || `<pre><code${fence.language ? ` data-language="${esc(fence.language)}"` : ""}>${esc(source2)}</code></pre>`);
            fence = null;
          } else fence.lines.push(line);
          continue;
        }
        const fenceMatch = openFence(line);
        if (fenceMatch) {
          flushAll();
          fence = {
            ...fenceMatch,
            lines: []
          };
          continue;
        }
        const mediaCount = mediaLine(line, assets);
        if (mediaCount) {
          flushAll();
          const media = inlineMarkdown(line, assets, true, rememberImage);
          if (!leadPhoto && mediaCount === 1 && media.trimStart().startsWith('<figure class="article-image">'))
            leadPhoto = media.trim();
          html.push(
            mediaCount > 1 ? `<div class="image-gallery" data-image-gallery="true">${media}</div>` : media
          );
          continue;
        }
        const header = tableCells(line);
        const separator = tableCells(lines[index + 1]);
        if (header && separator?.length === header.length && separator.every((cell) => /^:?-{3,}:?$/.test(cell))) {
          flushAll();
          const alignments = separator.map(
            (cell) => cell.endsWith(":") ? cell.startsWith(":") ? "center" : "right" : "left"
          );
          const row = (cells, tag) => `<tr>${header.map((_, column) => `<${tag}${tag === "th" ? ' scope="col"' : ""} class="align-${alignments[column]}">${inline(cells[column] ?? "").replace(/&lt;br\s*\/?&gt;/gi, "<br>")}</${tag}>`).join("")}</tr>`;
          const rows = [];
          index += 1;
          while (index + 1 < lines.length) {
            const cells = tableCells(lines[index + 1]);
            if (!cells || mediaLine(lines[index + 1], assets) || /^#{1,6}\s/.test(lines[index + 1]) || openFence(lines[index + 1]))
              break;
            rows.push(cells);
            index += 1;
          }
          html.push(
            `<div class="article-table" tabindex="0" role="region" aria-label="표"><table><thead>${row(header, "th")}</thead><tbody>${rows.map((cells) => row(cells, "td")).join("")}</tbody></table></div>`
          );
          continue;
        }
        const heading = line.match(/^(#{1,6})\s+(.+)$/);
        if (heading) {
          flushAll();
          const level = heading[1].length;
          const label = plainText(heading[2]);
          const base = `heading-${slugify(label)}`;
          let id = base;
          let suffix = 2;
          while (usedIds.has(id)) id = `${base}-${suffix++}`;
          usedIds.add(id);
          headings.push({ level, label, id });
          html.push(
            `<h${level} id="${esc(id)}">${inline(heading[2])}<a class="heading-anchor" href="#${esc(id)}" aria-label="${esc(label)} 바로가기">#</a></h${level}>`
          );
          continue;
        }
        const unordered = line.match(/^\s*[-*+]\s+(.+)$/);
        const ordered = line.match(/^\s*\d+[.)]\s+(.+)$/);
        if (unordered || ordered) {
          flushParagraph();
          flushQuote();
          const type = ordered ? "ol" : "ul";
          if (list?.type !== type) flushList();
          list ??= { type, items: [] };
          list.items.push((ordered || unordered)[1]);
          continue;
        }
        const quoted = line.match(/^>\s?(.*)$/);
        if (quoted) {
          flushParagraph();
          flushList();
          quote.push(quoted[1]);
          continue;
        }
        if (/^\s*([-*_])(?:\s*\1){2,}\s*$/.test(line)) {
          flushAll();
          html.push("<hr>");
          continue;
        }
        if (!line.trim()) {
          flushAll();
          html.push("<br>");
          continue;
        }
        const mapPlace = mapPlaceFromLine(line);
        if (mapPlace) {
          flushAll();
          html.push(mapPlaceCardHtml(mapPlace));
          continue;
        }
        flushList();
        flushQuote();
        paragraph.push(line.trim());
      }
      if (fence)
        html.push(
          `<pre><code${fence.language ? ` data-language="${esc(fence.language)}"` : ""}>${esc(fence.lines.join("\n"))}</code></pre>`
        );
      flushAll();
      return { html: html.join("\n"), headings, firstImage, leadPhoto };
    };
    return { renderMarkdown, inlineMarkdown };
  }

  // client/config.mjs
  function readConfig(selector) {
    const node = document.querySelector(selector);
    return node ? JSON.parse(node.textContent) : null;
  }

  // render/sentence-comments.mjs
  function sentenceComments(comments) {
    const items = (Array.isArray(comments) ? comments : []).filter((comment) => comment && typeof comment === "object" && !comment.deletedAt).filter((comment) => typeof comment.body === "string" && comment.body.trim()).filter(
      (comment) => typeof comment.selectedText === "string" && comment.selectedText.trim()
    );
    if (!items.length) return "";
    return `<section class="sentence-comments" aria-label="문장 코멘트"><h2>문장 코멘트</h2><ol>${items.map((comment) => `<li><blockquote>${esc(comment.selectedText)}</blockquote><p>${esc(comment.body)}</p></li>`).join("")}</ol></section>`;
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
      let video = 0, audio = 0, width2 = 0, height2 = 0;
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
          width2 = view.getUint16(entry.start + 24);
          height2 = view.getUint16(entry.start + 26);
          if (!width2 || !height2 || Math.max(width2, height2) > 4096) return null;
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
      return video === 1 && audio <= 1 ? { width: width2, height: height2, audio: audio === 1, audioCodec } : null;
    } catch {
      return null;
    }
  }

  // core/protection.mjs
  function folderCrypto(platform = globalThis) {
    const max = 64 * 1024 * 1024;
    const enc = new TextEncoder();
    const fail = () => {
      throw new Error("Invalid protected post");
    };
    const decode = (s, limit) => {
      if (typeof s !== "string" || s.length > Math.ceil(limit / 3) * 4 || !/^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/.test(s))
        fail();
      const b = Uint8Array.from(atob(s), (c) => c.charCodeAt(0));
      if (b.length > limit) fail();
      return b;
    };
    const parameters = (p) => {
      if (!p || Object.keys(p).sort().join(",") !== "folderId,iterations,keyVersion,salt,siteId,version" || p.version !== 1 || p.iterations !== 6e5 || !/^github:[0-9]+$/.test(p.siteId) || !/^[a-zA-Z0-9_-]{1,128}$/.test(p.folderId) || !/^[a-f0-9]{32}$/.test(p.keyVersion) || decode(p.salt, 16).length !== 16)
        fail();
      return p;
    };
    const validate = (e) => {
      const p = e?.protection;
      if (!e || Object.keys(e).sort().join(",") !== "ciphertext,folderId,format,nonce,permalink,postId,protection,version" || e.format !== "layall-protected" || e.version !== 1 || typeof e.postId !== "string" || !/^[a-zA-Z0-9_-]{1,128}$/.test(e.postId) || e.permalink !== e.postId || e.folderId !== null && (typeof e.folderId !== "string" || !/^[a-zA-Z0-9_-]{1,128}$/.test(e.folderId)))
        fail();
      parameters(p);
      if (decode(e.nonce, 12).length !== 12 || typeof e.ciphertext !== "string" || e.ciphertext.length > Math.ceil((max + 16) / 3) * 4 || e.ciphertext.length < 24)
        fail();
      return p;
    };
    const namespace = (e) => {
      const p = validate(e);
      return JSON.stringify([
        platform.location?.origin || "",
        p.siteId,
        p.folderId,
        p.keyVersion,
        p.salt,
        p.iterations
      ]);
    };
    const derive = async (e, password) => {
      const p = validate(e);
      if (typeof password !== "string" || !password) fail();
      const material = await platform.crypto.subtle.importKey(
        "raw",
        enc.encode(password),
        "PBKDF2",
        false,
        ["deriveKey"]
      );
      return platform.crypto.subtle.deriveKey(
        { name: "PBKDF2", salt: decode(p.salt, 16), iterations: p.iterations, hash: "SHA-256" },
        material,
        { name: "AES-GCM", length: 256 },
        false,
        ["decrypt"]
      );
    };
    const open = async (e, key) => {
      const p = validate(e);
      if (!key || key.extractable || key.type !== "secret" || key.algorithm?.name !== "AES-GCM" || key.algorithm.length !== 256 || key.usages.length !== 1 || key.usages[0] !== "decrypt")
        fail();
      const additionalData = enc.encode(
        JSON.stringify([
          "layall-protected",
          1,
          p.siteId,
          p.folderId,
          p.keyVersion,
          p.salt,
          p.iterations,
          e.postId,
          e.folderId
        ])
      );
      const bytes = await platform.crypto.subtle.decrypt(
        { name: "AES-GCM", iv: decode(e.nonce, 12), additionalData, tagLength: 128 },
        key,
        decode(e.ciphertext, max + 16)
      );
      const payload = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes));
      const s = payload.source;
      if (!s || s.format !== "layall-note" || s.postId !== e.postId || s.folderId !== e.folderId || s.permalink !== e.postId || !payload.assets || typeof payload.assets !== "object" || Array.isArray(payload.assets))
        fail();
      for (const [path, bytes2] of Object.entries(payload.assets)) {
        if (!path.startsWith(`content/posts/${e.postId}/assets/`) || path.includes("\\") || path.split("/").some((p2) => !p2 || p2 === "." || p2 === ".."))
          fail();
        decode(bytes2, max);
      }
      return payload;
    };
    const scope = (name) => {
      try {
        return JSON.stringify(JSON.parse(name).slice(0, 3));
      } catch {
        return null;
      }
    };
    const session = /* @__PURE__ */ new Map();
    const epochs = /* @__PURE__ */ new Map();
    const revisions = /* @__PURE__ */ new Map();
    const revoked = () => Object.assign(new Error("Unlock was revoked"), { revoked: true });
    const storage = (op, name, key, expected) => new Promise((resolve, reject) => {
      let db, tx, settled = false, result, reason;
      const end = (error) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        if (error)
          try {
            tx?.abort();
          } catch {
          }
        db?.close();
        error ? reject(reason || new Error("Unlock storage unavailable")) : resolve(result);
      };
      const timer = setTimeout(() => {
        reason = new Error("Unlock storage timed out");
        if (tx) {
          try {
            tx.abort();
            return;
          } catch {
          }
        }
        end(true);
      }, 3e3);
      try {
        const request = platform.indexedDB.open("layall-folder-keys-v1", 1);
        request.onupgradeneeded = () => request.result.createObjectStore("keys");
        request.onerror = request.onblocked = () => end(true);
        request.onsuccess = () => {
          db = request.result;
          if (settled) {
            db.close();
            return;
          }
          try {
            tx = db.transaction(
              "keys",
              op === "forget" || op === "put" ? "readwrite" : "readonly"
            );
            const store = tx.objectStore("keys"), revName = "rev:" + scope(name), r = store.get(revName);
            r.onsuccess = () => {
              const revision = r.result ?? 0;
              if (!Number.isSafeInteger(revision) || revision < 0 || revision >= Number.MAX_SAFE_INTEGER) {
                tx.abort();
                return;
              }
              if (op === "forget") {
                store.put(revision + 1, revName);
                result = revision + 1;
                const all = store.getAllKeys();
                all.onsuccess = () => {
                  for (const candidate of all.result)
                    if (scope(candidate) === scope(name))
                      store.delete(candidate);
                };
              } else if (op === "put") {
                if (revision !== expected) {
                  reason = revoked();
                  tx.abort();
                  return;
                }
                store.put(key, name);
                result = revision;
              } else if (op === "revision") result = revision;
              else {
                const k = store.get(name);
                k.onsuccess = () => {
                  result = { key: k.result, revision };
                };
              }
            };
            tx.oncomplete = () => end(false);
            tx.onerror = tx.onabort = () => end(true);
          } catch {
            end(true);
          }
        };
      } catch {
        end(true);
      }
    });
    const invalidate = (e) => {
      const name = namespace(e), group = scope(name);
      epochs.set(group, (epochs.get(group) || 0) + 1);
      for (const candidate of session.keys())
        if (scope(candidate) === group) session.delete(candidate);
    };
    const observe = (name, revision) => {
      const group = scope(name);
      revisions.set(group, Math.max(revision, revisions.get(group) ?? -1));
    };
    const notify = (e, revision) => {
      const name = namespace(e);
      if (!Number.isSafeInteger(revision) || revision < 0 || revision <= (revisions.get(scope(name)) ?? -1))
        return false;
      observe(name, revision);
      invalidate(e);
      return true;
    };
    const unlock = async (e, password) => {
      const name = namespace(e), epoch = epochs.get(scope(name)) || 0;
      let revision, persisted = true;
      try {
        revision = await storage("revision", name);
        observe(name, revision);
      } catch {
        persisted = false;
      }
      const key = await derive(e, password), payload = await open(e, key);
      if ((epochs.get(scope(name)) || 0) !== epoch) throw revoked();
      if (persisted)
        try {
          await storage("put", name, key, revision);
          if (await storage("revision", name) !== revision) throw revoked();
        } catch (error) {
          if (error.revoked) throw error;
          persisted = false;
        }
      if ((epochs.get(scope(name)) || 0) !== epoch) throw revoked();
      session.set(name, { key, revision, persisted });
      return { payload, persisted };
    };
    const restore = async (e) => {
      const name = namespace(e), epoch = epochs.get(scope(name)) || 0;
      let remembered = session.get(name), storageFailed = false, stored;
      try {
        stored = await storage("get", name);
        observe(name, stored.revision);
      } catch {
        storageFailed = true;
      }
      if (stored && remembered && (remembered.revision !== stored.revision || remembered.persisted && !stored.key)) {
        session.delete(name);
        remembered = null;
      }
      const key = stored?.key || (!storageFailed || !remembered?.persisted) && remembered?.key;
      if (!key) return { payload: null, storageFailed };
      try {
        const payload = await open(e, key);
        if ((epochs.get(scope(name)) || 0) !== epoch) return { payload: null, storageFailed };
        if (stored && await storage("revision", name) !== stored.revision) {
          session.delete(name);
          return { payload: null, storageFailed };
        }
        session.set(name, {
          key,
          revision: stored?.revision ?? remembered?.revision,
          persisted: !!stored?.key
        });
        return { payload, storageFailed };
      } catch {
        session.delete(name);
        return { payload: null, storageFailed };
      }
    };
    const forget = async (e) => {
      invalidate(e);
      const name = namespace(e), revision = await storage("forget", name);
      observe(name, revision);
      return revision;
    };
    return {
      validate,
      parameters,
      namespace,
      scope,
      derive,
      open,
      unlock,
      restore,
      forget,
      invalidate,
      notify,
      decode
    };
  }

  // render/note-toc.mjs
  function noteToc(headings = [], title = "") {
    const visibleHeadings = headings?.filter((h) => h.level >= 1 && h.level <= 6) ?? [];
    if (!visibleHeadings.length) {
      if (!title) return "";
      return `<div class="reading-summary" data-reading-summary hidden role="progressbar" aria-label="읽기 진행률" aria-valuemin="0" aria-valuemax="100" aria-valuenow="0"><span class="note-toc-active-label">${esc(title)}</span><span class="note-toc-caret" aria-hidden="true"></span></div>`;
    }
    const firstHeadingLabel = visibleHeadings[0].label;
    return `<div class="note-toc-strip" data-note-toc-strip><div class="note-toc-bar"><button type="button" class="note-toc-toggle-bar" data-note-toc-toggle aria-expanded="false" aria-label="목차 열기" aria-controls="note-toc-list"><span class="note-toc-current"><span class="note-toc-active-marker" data-note-toc-marker>§</span><span class="note-toc-active-label" data-note-toc-label>${esc(firstHeadingLabel)}</span></span><span class="note-toc-caret" aria-hidden="true"><svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M6 9l6 6 6-6"/></svg></span></button><nav class="note-toc-dropdown" id="note-toc-list" data-note-toc-dropdown hidden aria-label="글 목차"><ol class="note-toc-list">${visibleHeadings.map((h, i) => `<li class="note-toc-item toc-level-${h.level}" data-toc-target="${esc(h.id)}" data-toc-idx="${i}"><a href="#${esc(h.id)}" class="note-toc-link"><span class="note-toc-item-marker">${h.level <= 2 ? "§" : "•"}</span><span class="note-toc-item-title">${esc(h.label)}</span></a></li>`).join("")}</ol></nav></div></div>`;
  }

  // render/woad-markets.mjs
  function marketQuote(tag, href) {
    if (typeof tag !== "string") return "";
    const parts = tag.trim().match(/^(\$?)([A-Z][A-Z0-9.-]{0,11}|\d{6})(?:\s+([$€£₩¥][\d,]+(?:\.\d+)?))?(?:\s+([+−-]?\d+(?:\.\d+)?%))?$/u);
    if (!parts || !(parts[1] || parts[3] || parts[4])) return "";
    const [, , symbol, price, change] = parts;
    const label = `<b>${esc(symbol)}</b>${price ? ` <span>${esc(price)}</span>` : ""}${change ? ` <em${/^[-−]/.test(change) ? ' class="woad-down"' : ""}>${esc(change)}</em>` : ""}`;
    if (!href) return `<span class="woad-private-quote">${label}</span>`;
    return `<a class="tag woad-quote" href="${esc(href)}"><span class="woad-raw-tag">#${esc(tag)}</span><span class="woad-quote-label">${label}</span></a>`;
  }

  // render/article-byline.mjs
  function essaySummary(summaries) {
    const first = Array.isArray(summaries) && summaries.find((entry) => typeof entry === "string" && entry.trim());
    const summary = first && excerpt(first, 220);
    return summary ? `<p class="article-dek">${esc(summary)}</p>` : "";
  }

  // render/editorial-photo.mjs
  var photographs = {
    contour: {
      author: "Martin de Arriba",
      page: "https://www.pexels.com/photo/29858811/",
      en: "Ladders and equipment on an empty rehearsal stage",
      ko: "사다리와 장비가 놓인 빈 연습 무대"
    },
    comfrey: {
      author: "Anastasia Lashkevich",
      page: "https://www.pexels.com/photo/8809677/",
      en: "A person walking through a misty field",
      ko: "안개 낀 들판을 걷는 사람"
    },
    sirocco: {
      author: "Rosa Stone",
      page: "https://www.pexels.com/photo/figurine-of-woman-with-potted-plant-on-head-on-shelf-20879264/",
      en: "A leafy plant growing from a ceramic bust",
      ko: "도자기 흉상 화분에서 자라는 초록 식물"
    },
    portolan: {
      author: "Tokuo Nobuhiro",
      page: "https://www.pexels.com/photo/28184505/",
      en: "A woman in a pale collared shirt beside a window",
      ko: "밝은 셔츠를 입고 창가에 선 여성"
    }
  };
  var editorialPhotoThemes = Object.keys(photographs);
  function editorialPhoto(rendered, cover, stock, locale) {
    if (rendered.leadPhoto)
      return `<div class="editorial-photo" data-lead-from-prose>${rendered.leadPhoto}</div>`;
    const image = rendered.firstImage;
    const src = image?.url || cover;
    const picture = (url, alt) => `<img src="${esc(url)}" alt="${esc(alt)}" loading="lazy" decoding="async">`;
    if (src) {
      const caption = image?.alt ? `<figcaption>${esc(image.alt)}</figcaption>` : "";
      return `<div class="editorial-photo"><figure>${picture(src, image?.alt || "")}${caption}</figure></div>`;
    }
    const english = /^en\b/i.test(locale);
    const figures = Object.entries(photographs).filter(([theme]) => stock[theme]).map(([theme, work]) => {
      const credit = (english ? "Photograph by " : "사진 ") + work.author + " / Pexels";
      return `<figure data-stock="${theme}">${picture(stock[theme], english ? work.en : work.ko)}<figcaption><a href="${work.page}">${credit}</a></figcaption></figure>`;
    });
    return figures.length ? `<div class="editorial-photo">${figures.join("")}</div>` : "";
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
  function mountProtectedDiscussion(config2, host) {
    const events = listeners();
    const section = document.createElement("section");
    section.className = "discussion-thread";
    section.setAttribute("aria-label", "댓글과 반응");
    const status = document.createElement("p");
    status.className = "muted";
    status.setAttribute("role", "status");
    section.append(status);
    host.append(section);
    if (!config2) {
      status.textContent = "댓글 연결이 준비되지 않았습니다.";
      return () => section.remove();
    }
    const notice = document.createElement("p");
    notice.id = "protected-comments-notice";
    notice.textContent = "댓글은 암호화되지 않습니다.";
    notice.style.cssText = "position:absolute;width:1px;height:1px;padding:0;margin:-1px;overflow:hidden;clip-path:inset(50%);white-space:nowrap";
    section.append(notice);
    const frame = document.createElement("iframe");
    frame.className = "giscus-frame";
    frame.title = "댓글과 반응";
    frame.setAttribute("aria-describedby", notice.id);
    frame.setAttribute("scrolling", "no");
    frame.setAttribute("allow", "clipboard-write");
    frame.referrerPolicy = "no-referrer";
    frame.style.cssText = "width:100%;min-height:150px;border:0";
    const root = document.documentElement;
    const system = window.matchMedia("(prefers-color-scheme: dark)");
    const theme = () => discussionTheme(config2, root, system);
    let disposed = false, session = "";
    const returned = new URL(location.href);
    const incoming = returned.searchParams.get("giscus");
    if (incoming) {
      session = incoming;
      returned.searchParams.delete("giscus");
      history.replaceState(history.state, "", returned);
    }
    try {
      if (incoming) localStorage.setItem("giscus-session", JSON.stringify(incoming));
      else session = JSON.parse(localStorage.getItem("giscus-session") || '""');
    } catch {
    }
    if (typeof session !== "string" || session.length > 16384) session = "";
    const start = () => {
      if (disposed) return;
      status.hidden = false;
      status.textContent = "댓글·반응 불러오는 중…";
      const params = new URLSearchParams({
        origin: config2.url,
        backLink: config2.url,
        description: "",
        repo: config2.repo,
        repoId: config2.repoId,
        category: config2.category,
        categoryId: config2.categoryId,
        number: String(config2.number),
        strict: "1",
        reactionsEnabled: "1",
        emitMetadata: "1",
        inputPosition: "top",
        theme: theme(),
        session
      });
      frame.src = `https://giscus.app/${config2.lang}/widget?${params}`;
    };
    const sync = () => {
      if (!disposed)
        frame.contentWindow?.postMessage(
          { giscus: { setConfig: { theme: theme() } } },
          "https://giscus.app"
        );
    };
    const message = (event) => {
      if (disposed || event.origin !== "https://giscus.app" || event.source !== frame.contentWindow || !event.data?.giscus)
        return;
      const data = event.data.giscus;
      updateCounts(section, data.discussion);
      if (data.signOut || typeof data.error === "string" && /Bad credentials|Invalid state value|State has expired/.test(data.error)) {
        try {
          localStorage.removeItem("giscus-session");
        } catch {
        }
        if (session) {
          session = "";
          start();
        }
      } else if (data.error) {
        status.hidden = false;
        status.textContent = "댓글을 불러오지 못했습니다. 페이지를 새로고침해 주세요.";
      } else if (Number.isFinite(data.resizeHeight) && data.resizeHeight > 0) {
        frame.style.height = `${Math.min(1e5, data.resizeHeight)}px`;
        status.hidden = true;
      } else if (data.discussion) status.hidden = true;
    };
    const appearance = new MutationObserver(sync);
    appearance.observe(root, {
      attributes: true,
      attributeFilter: ["data-theme", "data-color-mode"]
    });
    events.on(system, "change", sync);
    events.on(window, "message", message);
    events.on(frame, "load", sync);
    start();
    section.append(frame);
    return () => {
      disposed = true;
      session = "";
      appearance.disconnect();
      events.dispose();
      section.remove();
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
  function postDirectory(current) {
    const path = current.endsWith("/index.html") ? current.slice(0, -10) : current;
    return path.endsWith("/") ? path : path + "/";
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
    const labels2 = english ? { start: "Listen to article", stop: "Stop reading", voice: "No on-device voice for this language.", speech: "Unable to read this article." } : { start: "본문 듣기", stop: "읽기 중지", voice: "이 언어의 기기 음성이 없습니다.", speech: "본문을 읽을 수 없습니다." };
    let active;
    const narration = createNarration({
      window: window2,
      text: narrationText(body),
      language,
      deviceOnly: protectedPost,
      onChange({ playing }) {
        if (active === playing) return;
        active = playing;
        const label = playing ? labels2.stop : labels2.start;
        button.innerHTML = readerIcon(playing ? "stop" : "listen");
        button.title = label;
        button.setAttribute("aria-label", label);
        button.setAttribute("aria-pressed", String(playing));
      },
      onError(reason) {
        notify(labels2[reason]);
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
  function mountDiscussionActions(scope, row, labels2, locale, events) {
    const discussion = articleDiscussion(scope);
    if (!discussion) return;
    row.insertAdjacentHTML("afterbegin", `<details class="comfrey-reactions">
		<summary aria-label="${labels2.reactions}">${readerIcon("reaction")}<span></span></summary>
		<div class="comfrey-reaction-menu"><p></p><button type="button">${labels2.react}</button></div>
	</details><button type="button" data-comments aria-label="${labels2.comments}">${readerIcon("comment")}<span></span></button>`);
    const details = row.querySelector("details");
    const summary = details.querySelector("summary");
    const comments = row.querySelector("[data-comments]");
    const format = new Intl.NumberFormat(locale, { notation: "compact" });
    const breakdown = details.querySelector("p");
    const update = () => {
      breakdown.textContent = discussion.dataset.reactionSummary || "";
      for (const [control, label, count] of [
        [summary, labels2.reactions, discussion.dataset.reactionCount],
        [comments, labels2.comments, discussion.dataset.commentCount]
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
    const labels2 = english ? { tools: "Article actions", reactions: "Reactions", react: "Leave a reaction", comments: "Comments", save: "Bookmark", share: "Share article", listen: "Listen to article" } : { tools: "글 도구", reactions: "반응", react: "반응 남기기", comments: "댓글", save: "북마크", share: "글 공유", listen: "본문 듣기" };
    const isPrivate = scope.hasAttribute("data-protected-post");
    const title = isPrivate ? english ? "Protected article" : "보호된 글" : scope.querySelector("h1").textContent;
    const toolbar = mountEssayToolbar(scope, document2, "comfrey");
    toolbar.tools.innerHTML = `<button type="button" aria-label="${labels2.listen}">${readerIcon("listen")}</button>`;
    const row = document2.createElement("div");
    row.className = "comfrey-actions";
    row.setAttribute("role", "group");
    row.setAttribute("aria-label", labels2.tools);
    row.innerHTML = `<button type="button" data-bookmark aria-label="${labels2.save}">${readerIcon("bookmark")}</button>
		<button type="button" data-share aria-label="${labels2.share}">${readerIcon("share")}</button><span role="status"></span>`;
    body.after(row);
    const events = listeners();
    mountDiscussionActions(scope, row, labels2, english ? "en" : "ko", events);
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
        const height2 = toggle?.getBoundingClientRect().height || 0;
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
        strip.style.setProperty("--reading-bar-height", `${height2}px`);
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
        return top + height2 + 16;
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
  function mountAudio(scope, body, { document: document2, window: window2 }, labels2, title, section, publisher, isPrivate) {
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
    card.setAttribute("aria-label", labels2.heading);
    card.innerHTML = `<div class="portolan-card"><h2>${readerIcon("headphones")}${labels2.heading}</h2>
		<p class="portolan-story-title"></p><button type="button" class="portolan-listen">
		<span class="portolan-disc" aria-hidden="true"></span><span data-label></span></button>
		<span class="portolan-time"></span><p class="portolan-notice" role="status"></p></div>`;
    card.querySelector(".portolan-story-title").textContent = title;
    if (publisher) {
      const credit = document2.createElement("p");
      credit.className = "portolan-presented";
      credit.textContent = labels2.publisher + " " + publisher;
      card.append(credit);
    }
    body.before(card);
    const mini = document2.createElement("div");
    mini.className = "portolan-mini";
    mini.setAttribute("role", "group");
    mini.setAttribute("aria-label", labels2.heading);
    mini.innerHTML = `<div class="portolan-track" aria-hidden="true"><i></i></div>
		<div class="portolan-mini-row"><button type="button" class="portolan-close" aria-label="${labels2.close}">${readerIcon("close")}</button>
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
        remaining.textContent = complete ? "" : labels2.remaining(Math.ceil(minutes * (1 - progress)));
        const label = playing ? labels2.pause : complete ? labels2.again : position ? labels2.resume : labels2.start;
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
        notice.textContent = labels2[reason];
        kicker.textContent = labels2[reason];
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
    const labels2 = /^en\b/i.test(document2.documentElement.lang) ? copy.en : copy.ko;
    const header = document2.querySelector(".site-header .header-inner");
    const brand = header.querySelector(".brand");
    const folder = scope.querySelector(".article-meta a");
    const title = scope.querySelector("h1").textContent;
    const isPrivate = scope.hasAttribute("data-protected-post");
    const publicTitle = isPrivate ? "보호된 글" : title;
    const back = document2.createElement("a");
    back.className = "portolan-back";
    back.href = folder?.href || brand.href;
    back.innerHTML = readerIcon("arrowBack") + labels2.back;
    header.prepend(back);
    const tools = document2.createElement("div");
    tools.className = "portolan-tools";
    tools.innerHTML = `<button type="button" aria-label="${labels2.save}">${readerIcon("bookmark")}</button>
		<button type="button" aria-label="${labels2.share}">${readerIcon("share")}</button><span role="status"></span>`;
    header.querySelector("[data-nav-toggle]").before(tools);
    const [bookmark, share] = tools.querySelectorAll("button");
    const status = tools.querySelector("[role=status]");
    const closeBookmark = mountReaderBookmark(bookmark, status, window2, brand.href, publicTitle);
    const closeShare = mountReaderShare(share, window2, publicTitle, (message) => {
      status.textContent = message;
    });
    const closeAudio = mountAudio(scope, body, platform, labels2, title, folder?.textContent || "", brand.textContent.trim(), isPrivate);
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
  function mountWoadMedia(hero, body, { document: document2, window: window2 }, labels2) {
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
		<div class="woad-transport"><input type="range" aria-label="${labels2.seek}" value="0" min="0" max="1" step="0.1">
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
      play.setAttribute("aria-label", paused ? labels2.play : labels2.pause);
      mute.innerHTML = readerIcon(video.muted ? "muted" : "sound");
      mute.setAttribute("aria-label", video.muted ? labels2.unmute : labels2.mute);
      mute.disabled = play.disabled;
      syncTime();
    };
    events.on(play, "click", () => {
      if (video.paused || video.ended) {
        void video.play().catch((error) => {
          const status = figure.querySelector("[data-video-status]");
          if (status && controls.isConnected && error.name !== "AbortError") status.textContent = labels2.playError;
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
    const labels2 = /^en\b/i.test(document2.documentElement.lang) ? copy2.en : copy2.ko;
    const cleanMedia = mountWoadMedia(scope.querySelector(".woad-hero"), body, platform, labels2);
    const events = listeners();
    const actions = document2.createElement("div");
    actions.className = "woad-actions";
    actions.setAttribute("role", "group");
    actions.setAttribute("aria-label", labels2.tools);
    actions.innerHTML = `<button type="button" class="woad-comments">${readerIcon("comment")}<span>${labels2.comments}</span></button>
		<label class="woad-size"><span aria-hidden="true"><small>A</small>A</span>
		<select aria-label="${labels2.size}"><option value="1">100%</option><option value="1.15">115%</option>
		<option value="1.3">130%</option><option value="1.5">150%</option></select></label>
		<button type="button" data-copy aria-label="${labels2.copy}">${readerIcon("link")}</button>
		<button type="button" data-share aria-label="${labels2.share}">${readerIcon("share")}</button><span role="status"></span>`;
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
    const title = scope.hasAttribute("data-protected-post") ? labels2.protected : scope.querySelector("h1").textContent;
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

  // client/protected.mjs
  function mountProtected(envelope2, renderMarkdown, { platform = globalThis, core = folderCrypto(platform) } = {}) {
    const { document: document2, window: window2, URL: URL2, Blob, BroadcastChannel } = platform;
    const host = document2.querySelector("[data-protected-post]");
    if (!host) return { dispose() {
    } };
    const publicMetadata = [".article-meta", ".article-date"].map(
      (selector) => host.querySelector(selector)?.cloneNode(true)
    );
    const urls = [];
    const events = listeners();
    let disposed = false, suspended = false, pendingLocks = 0;
    let generation = 0, disposeComments, disposeToc;
    const name = core.scope(core.namespace(envelope2));
    const channel = typeof BroadcastChannel === "function" ? new BroadcastChannel("layall-folder-locks-v1") : null;
    const clear = () => {
      generation++;
      disposeToc?.();
      disposeToc = void 0;
      disposeComments?.();
      disposeComments = void 0;
      for (const video of host.querySelectorAll?.("video") ?? []) {
        video.onerror = null;
        video.pause();
        video.removeAttribute("src");
        video.load();
      }
      urls.splice(0).forEach((url) => URL2.revokeObjectURL(url));
      host.replaceChildren();
      window2.dispatchEvent?.(new (window2.Event || Event)("layall:article-content"));
      document2.title = "보호된 글";
    };
    const text = (tag, value) => {
      const el = document2.createElement(tag);
      el.textContent = value;
      return el;
    };
    const locked = (notice = "") => {
      if (disposed || suspended) return;
      clear();
      const badge = publicMetadata[0]?.querySelector(".comfrey-access");
      if (badge) host.append(badge.cloneNode(true));
      host.append(
        text("h1", "보호된 글"),
        text("p", "이 폴더의 비밀번호를 입력하세요. 잠금 해제는 이 브라우저에 기억됩니다.")
      );
      const form = document2.createElement("form");
      form.className = "search-form";
      const input = document2.createElement("input");
      input.type = "password";
      input.autocomplete = "current-password";
      input.required = true;
      input.setAttribute("aria-label", "폴더 비밀번호");
      const button = text("button", "잠금 해제");
      button.type = "submit";
      const status = text("p", notice);
      status.setAttribute("role", "status");
      form.append(input, button);
      host.append(form, status);
      form.onsubmit = async (event) => {
        event.preventDefault();
        if (disposed || suspended) return;
        const current = ++generation;
        button.disabled = true;
        let password = input.value;
        input.value = "";
        try {
          const result = await core.unlock(envelope2, password);
          password = "";
          if (current !== generation) return;
          show(
            result.payload,
            result.persisted ? "" : "브라우저 저장을 확인하지 못했습니다. 현재 페이지는 열리지만 다음 방문에 비밀번호가 다시 필요할 수 있습니다."
          );
        } catch {
          if (current === generation) {
            status.textContent = "비밀번호가 다르거나 글을 열 수 없습니다.";
            button.disabled = false;
          }
        } finally {
          password = "";
        }
      };
    };
    const show = (payload, notice = "") => {
      if (disposed || suspended) return;
      clear();
      const source = payload.source, assets = /* @__PURE__ */ new Map();
      for (const a of Array.isArray(source.attachments) ? source.attachments : []) {
        const bytes = payload.assets[`content/posts/${source.postId}/${a.path}`];
        if (typeof bytes !== "string") continue;
        const decoded = core.decode(bytes, 64 * 1024 * 1024);
        const video = a.mimeType === "video/mp4" && Boolean(inspectMp4(decoded));
        const mime = video ? "video/mp4" : /^image\/(png|jpeg|gif|webp|avif)$/.test(a.mimeType) ? a.mimeType : "application/octet-stream";
        const url = URL2.createObjectURL(new Blob([decoded], { type: mime }));
        urls.push(url);
        assets.set(String(a.id), {
          url,
          image: mime.startsWith("image/"),
          videoUrl: video ? url : null,
          posterId: a.posterId,
          posterFor: a.posterFor,
          mimeType: a.mimeType
        });
      }
      for (const [id, asset] of assets) {
        const poster = assets.get(asset.posterId);
        if (asset.videoUrl && poster?.image && poster.posterFor === id)
          asset.posterUrl = poster.url;
      }
      const relock = text("button", "다시 잠금");
      relock.type = "button";
      const status = text("p", notice);
      status.setAttribute("role", "status");
      relock.onclick = async () => {
        if (disposed || suspended) return;
        clear();
        const current = generation;
        pendingLocks++;
        let failed = false, revision;
        try {
          revision = await core.forget(envelope2);
        } catch {
          failed = true;
        }
        try {
          channel?.postMessage({ scope: name, revision });
        } finally {
          pendingLocks--;
          if (disposed && !pendingLocks) channel?.close();
        }
        if (current !== generation) return;
        locked(
          failed ? "저장된 키를 지우지 못했습니다. 브라우저의 사이트 데이터를 삭제하세요." : "잠금 해제 정보를 지웠습니다."
        );
      };
      const rendered = renderMarkdown(source.body, assets);
      const title = String(source.title || "제목 없는 글");
      const dates = publicMetadata[1]?.cloneNode(true);
      const estimate = readingTimeLabel(rendered.html, document2.documentElement.lang);
      if (dates && estimate) {
        const label = text("span", estimate);
        label.className = "reading-estimate";
        dates.prepend(label);
      }
      const header = document2.createElement("header");
      header.className = "note-protected-header";
      const brumal = document2.querySelector("template[data-brumal-protected]")?.content?.cloneNode(true);
      const cover = [...assets.values()].find((asset) => asset.image && !asset.posterFor);
      if (brumal) {
        brumal.querySelector("h1").textContent = title;
        if (cover) brumal.querySelector(".brumal-hero").style.setProperty("--brumal-cover", "url(" + JSON.stringify(cover.url) + ")");
        const news = brumal.querySelector(".woad-hero");
        const photo2 = rendered.firstImage || cover && { url: cover.url };
        if (news && photo2) {
          news.style.setProperty("--woad-poster", "url(" + JSON.stringify(photo2.url) + ")");
          const poster = news.querySelector(".woad-poster");
          poster.removeAttribute("aria-label");
          poster.removeAttribute("role");
          if (photo2.alt) {
            poster.setAttribute("role", "img");
            poster.setAttribute("aria-label", photo2.alt);
          } else poster.setAttribute("aria-hidden", "true");
        }
      }
      header.append(...[publicMetadata[0]?.cloneNode(true), brumal || text("h1", title), dates].filter(Boolean));
      const quotes = Array.isArray(source.tags) ? source.tags.map((tag) => marketQuote(tag)).join("") : "";
      const summary = essaySummary(source.summaries) + quotes;
      if (summary) {
        const template = document2.createElement("template");
        template.innerHTML = summary;
        header.append(template.content);
      }
      host.append(relock, status, header);
      const content = document2.createElement("div");
      content.className = "article-body";
      if (cover) content.dataset.cover = cover.url;
      content.innerHTML = rendered.html;
      const article = host.closest?.(".article");
      const photos = Object.fromEntries(editorialPhotoThemes.map((name2) => [name2, article?.dataset[name2 + "Stock"]]));
      const photo = editorialPhoto(rendered, cover?.url, photos, document2.documentElement.lang);
      const tocMarkup = noteToc(rendered.headings, title);
      if (photo || tocMarkup) {
        const template = document2.createElement("template");
        template.innerHTML = photo + (tocMarkup || "");
        host.append(template.content);
      }
      host.append(content);
      const commentMarkup = sentenceComments(source.comments);
      if (commentMarkup) {
        const annotations = document2.createElement("div");
        annotations.innerHTML = commentMarkup;
        host.append(annotations);
      }
      for (const video of content.querySelectorAll?.("video") ?? []) {
        video.muted = true;
        video.onerror = () => {
          const status2 = video.parentElement?.querySelector("[data-video-status]");
          if (status2) status2.textContent = "이 브라우저에서 동영상을 재생할 수 없습니다.";
        };
      }
      disposeToc = mountNoteToc(host, platform).dispose;
      for (const [field, label] of [
        ["tags", "태그"],
        ["summaries", "요약"],
        ["tasks", "할 일"],
        ["highlights", "강조 표시"]
      ]) {
        if (!Array.isArray(source[field]) || !source[field].length) continue;
        host.append(text("h2", label));
        for (const item of source[field]) {
          const row = document2.createElement("div");
          row.innerHTML = renderMarkdown(String(item), assets).html;
          host.append(row);
        }
      }
      for (const a of Array.isArray(source.attachments) ? source.attachments : []) {
        const asset = assets.get(String(a.id));
        if (!asset) continue;
        const link = text("a", String(a.path).split("/").pop() || "첨부파일");
        link.href = asset.url;
        link.download = String(a.path).split("/").pop();
        host.append(link, document2.createElement("br"));
      }
      const comments = document2.querySelector("[data-protected-discussion]");
      window2.dispatchEvent?.(new (window2.Event || Event)("layall:article-content"));
      if (comments)
        disposeComments = mountProtectedDiscussion(JSON.parse(comments.textContent), host);
    };
    channel && (channel.onmessage = (event) => {
      if (!disposed && event.data?.scope === name && core.notify(envelope2, event.data.revision)) {
        locked("이 폴더를 다시 잠갔습니다.");
      }
    });
    const restore = async () => {
      if (disposed) return;
      suspended = false;
      locked();
      const current = generation;
      try {
        const result = await core.restore(envelope2);
        if (current !== generation) return;
        if (result.payload) show(result.payload);
        else if (result.storageFailed)
          locked("브라우저의 잠금 해제 저장소에 접근할 수 없습니다.");
      } catch {
        if (current === generation) locked("보호된 글을 열 수 없습니다.");
      }
    };
    const controller = {
      dispose() {
        if (disposed) return;
        disposed = true;
        events.dispose();
        if (channel) channel.onmessage = null;
        if (!pendingLocks) channel?.close();
        core.invalidate(envelope2);
        clear();
      }
    };
    events.on(window2, "pagehide", (event) => {
      if (event?.persisted === false) {
        controller.dispose();
        return;
      }
      suspended = true;
      core.invalidate(envelope2);
      clear();
    });
    events.on(window2, "pageshow", (event) => {
      if (event.persisted) void restore();
    });
    void restore();
    return controller;
  }

  // client/protected-entry.mjs
  var config = readConfig("[data-site-config]");
  var envelope = readConfig("[data-protected-envelope]");
  if (envelope)
    mountProtected(
      envelope,
      createMarkdown({ href: (value) => config.basePath + value, locale: document.documentElement.lang }).renderMarkdown
    );
})();
