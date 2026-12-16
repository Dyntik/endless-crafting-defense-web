/*
 * Dynty Tower Defense service worker (offline play).
 * Template: customize_browser_html.py replaces e1b97f62887f83a9, 0.9-cp312 and {"release": "e1b97f62887f83a9", "runtime_base": "https://pygame-web.github.io/archives/", "apk": "endless-crafting-defense.apk?release=e1b97f62887f83a9", "precache": ["index.html", "release-manifest.json", "favicon.png", "manifest.webmanifest", "icon-192.png", "icon-512.png", "privacy.html"], "runtime": ["https://pygame-web.github.io/archives/0.9/pythons.js", "https://pygame-web.github.io/archives/0.9//browserfs.min.js", "https://pygame-web.github.io/archives/0.9/cpython312/main.js", "https://pygame-web.github.io/archives/0.9/cpython312/main.data", "https://pygame-web.github.io/archives/0.9/cpython312/main.wasm", "https://pygame-web.github.io/archives/0.9/vt.js", "https://pygame-web.github.io/archives/0.9/vtx.js", "https://pygame-web.github.io/archives/0.9/cpythonrc.py", "https://pygame-web.github.io/archives/0.9/vt/xterm.js", "https://pygame-web.github.io/archives/0.9/vt/xterm-addon-image.js", "https://pygame-web.github.io/archives/0.9/empty.html", "https://pygame-web.github.io/archives/repo/index-090-cp312.json", "https://pygame-web.github.io/archives/repo/repodata.json", "https://pygame-web.github.io/archives/repo/cp312/pygame_static-1.0-cp312-cp312-wasm32_bi_emscripten.whl"]} when it writes
 * sw.js into the browser release.
 *
 * Two caches, so a new release does not download the runtime again:
 *  - runtime cache  dynty-td-runtime-<runtime key>: the Pygbag runtime (archives). Kept across releases; only a new
 *    runtime version (RUNTIME_KEY) gets a new cache and deletes the old one. Keys are canonical CDN URLs, so the
 *    same file is found whether the page asked pygame-web.github.io or a local /archives/ path.
 *  - release cache dynty-td-v2-<release key>: the APK and the small release files. Replaced on every release.
 *
 * Strategies:
 *  - Runtime and APK: cache-first. Their URLs are versioned or immutable, so a cached copy never goes stale.
 *    Range requests are answered from the cached copy (206 slice); a miss passes through to the network.
 *  - index.html and release-manifest.json (and navigations): network-first with a timeout, cache fallback.
 *  - *.supabase.co (leaderboard API): never cached, never intercepted.
 *  - Everything else: left to the browser.
 * Install fetches only the small release files. The APK and runtime files are stored by the warm message with the
 *  default cache mode, so the browser HTTP cache serves the copy the page just loaded (no second download).
 */
const CONFIG = {"release": "e1b97f62887f83a9", "runtime_base": "https://pygame-web.github.io/archives/", "apk": "endless-crafting-defense.apk?release=e1b97f62887f83a9", "precache": ["index.html", "release-manifest.json", "favicon.png", "manifest.webmanifest", "icon-192.png", "icon-512.png", "privacy.html"], "runtime": ["https://pygame-web.github.io/archives/0.9/pythons.js", "https://pygame-web.github.io/archives/0.9//browserfs.min.js", "https://pygame-web.github.io/archives/0.9/cpython312/main.js", "https://pygame-web.github.io/archives/0.9/cpython312/main.data", "https://pygame-web.github.io/archives/0.9/cpython312/main.wasm", "https://pygame-web.github.io/archives/0.9/vt.js", "https://pygame-web.github.io/archives/0.9/vtx.js", "https://pygame-web.github.io/archives/0.9/cpythonrc.py", "https://pygame-web.github.io/archives/0.9/vt/xterm.js", "https://pygame-web.github.io/archives/0.9/vt/xterm-addon-image.js", "https://pygame-web.github.io/archives/0.9/empty.html", "https://pygame-web.github.io/archives/repo/index-090-cp312.json", "https://pygame-web.github.io/archives/repo/repodata.json", "https://pygame-web.github.io/archives/repo/cp312/pygame_static-1.0-cp312-cp312-wasm32_bi_emscripten.whl"]};
const CACHE = "dynty-td-v2-e1b97f62887f83a9";
const RUNTIME_CACHE = "dynty-td-runtime-0.9-cp312";
const CDN_HOST = "pygame-web.github.io";
const ARCHIVE_PATH = "/archives/";
const NETWORK_TIMEOUT_MS = 4000;
const NETWORK_FIRST_FILES = ["index.html", "release-manifest.json"];

function scopeUrl(path) {
  return new URL(path, self.registration.scope).href;
}

function basename(url) {
  return url.pathname.split("/").pop();
}

// Path of a runtime file below .../archives/ (CDN or same-origin proxy), or null when the URL is not a runtime file.
function archivePath(url) {
  if (url.hostname === CDN_HOST && url.pathname.startsWith(ARCHIVE_PATH)) {
    return url.pathname.slice(ARCHIVE_PATH.length);
  }
  if (url.origin === self.location.origin && url.pathname.startsWith(ARCHIVE_PATH)) {
    return url.pathname.slice(ARCHIVE_PATH.length);
  }
  return null;
}

// Canonical cache key for a runtime file: always the CDN URL, whichever host the page asked.
function runtimeKey(url) {
  const path = archivePath(url);
  return path === null ? null : CONFIG.runtime_base + path;
}

function isSameOriginApk(url) {
  return url.origin === self.location.origin && url.pathname.endsWith(".apk");
}

function isCacheableUrl(url) {
  return runtimeKey(url) !== null || isSameOriginApk(url);
}

// Fetch with CORS; cross-origin files that refuse CORS are stored as opaque responses (status 0).
async function storeFromNetwork(cache, fetchUrl, init, keyUrl) {
  let response;
  try {
    response = await fetch(fetchUrl, Object.assign({ mode: "cors" }, init));
  } catch (error) {
    response = await fetch(fetchUrl, Object.assign({ mode: "no-cors" }, init));
  }
  if (response.ok || response.type === "opaque") {
    await cache.put(keyUrl || fetchUrl, response.clone());
  }
  return response;
}

function withTimeout(promise, ms) {
  let timer;
  const timeout = new Promise((_, reject) => {
    timer = setTimeout(() => reject(new Error("network timeout")), ms);
  });
  return Promise.race([promise, timeout]).finally(() => clearTimeout(timer));
}

async function networkFirst(request, url) {
  const cache = await caches.open(CACHE);
  const network = fetch(request).then(async (response) => {
    if (response.ok) {
      await cache.put(url.href, response.clone());
    }
    return response;
  });
  network.catch(() => undefined);
  try {
    return await withTimeout(network, NETWORK_TIMEOUT_MS);
  } catch (error) {
    const cached = await cache.match(url.href, { ignoreSearch: true })
      || (request.mode === "navigate" ? await cache.match(scopeUrl("index.html"), { ignoreSearch: true }) : undefined);
    if (cached) {
      return cached;
    }
    return network;
  }
}

// Answer a Range request from a full cached copy (206 slice); anything else is served as stored.
async function sliceRange(response, header) {
  const body = await response.arrayBuffer();
  const size = body.byteLength;
  const match = /^bytes=(\d*)-(\d*)$/.exec(String(header).trim());
  if (!match || (match[1] === "" && match[2] === "")) {
    return new Response(body, { status: 200, headers: response.headers });
  }
  let start;
  let end;
  if (match[1] === "") {
    start = Math.max(0, size - Number(match[2]));
    end = size - 1;
  } else {
    start = Number(match[1]);
    end = match[2] === "" ? size - 1 : Math.min(Number(match[2]), size - 1);
  }
  if (start > end || start >= size) {
    return new Response(null, { status: 416, headers: { "Content-Range": "bytes */" + size } });
  }
  return new Response(body.slice(start, end + 1), {
    status: 206,
    headers: {
      "Content-Type": response.headers.get("Content-Type") || "application/octet-stream",
      "Content-Range": "bytes " + start + "-" + end + "/" + size,
      "Content-Length": String(end - start + 1),
      "Accept-Ranges": "bytes",
    },
  });
}

// Cache-first for one cache. keyUrl is the cache key (canonical CDN URL for runtime files).
async function cacheFirst(request, cacheName, keyUrl) {
  const cache = await caches.open(cacheName);
  const range = request.headers.get("range");
  const cached = await cache.match(keyUrl);
  if (range) {
    if (cached && cached.status === 200) {
      return sliceRange(cached, range);
    }
    return fetch(request);
  }
  if (cached) {
    return cached;
  }
  return storeFromNetwork(cache, keyUrl, undefined, keyUrl);
}

// Install fetches only the small release files. The APK and runtime are NOT fetched here: install runs while the
// page is still downloading them, so a copy made now would be a second download. The page's warm message (below)
// stores them from the browser HTTP cache, where the page's own copies already are.
self.addEventListener("install", (event) => {
  event.waitUntil((async () => {
    const release = await caches.open(CACHE);
    await Promise.all(CONFIG.precache.map((path) => (
      storeFromNetwork(release, scopeUrl(path), { cache: "reload" }).catch(() => undefined)
    )));
    await self.skipWaiting();
  })());
});

self.addEventListener("activate", (event) => {
  event.waitUntil((async () => {
    const keys = await caches.keys();
    await Promise.all(keys
      .filter((key) => key.startsWith("dynty-td-") && key !== CACHE && key !== RUNTIME_CACHE)
      .map((key) => caches.delete(key)));
    await self.clients.claim();
  })());
});

self.addEventListener("fetch", (event) => {
  const request = event.request;
  if (request.method !== "GET") {
    return;
  }
  const url = new URL(request.url);
  if (url.hostname.endsWith(".supabase.co")) {
    return;
  }
  const sameOrigin = url.origin === self.location.origin;
  if (sameOrigin && (request.mode === "navigate" || NETWORK_FIRST_FILES.includes(basename(url)))) {
    event.respondWith(networkFirst(request, url));
  } else if (runtimeKey(url) !== null) {
    event.respondWith(cacheFirst(request, RUNTIME_CACHE, runtimeKey(url)));
  } else if (isSameOriginApk(url)) {
    event.respondWith(cacheFirst(request, CACHE, request.url));
  }
});

// The page reports the files it actually loaded (Resource Timing), so the first online visit fills the caches
// even though the service worker only controls the page after it activates.
self.addEventListener("message", (event) => {
  const data = event.data;
  if (!data || data.type !== "warm" || !Array.isArray(data.urls)) {
    return;
  }
  const urls = data.urls.filter((value) => {
    try {
      return typeof value === "string" && isCacheableUrl(new URL(value));
    } catch (error) {
      return false;
    }
  });
  event.waitUntil((async () => {
    const runtime = await caches.open(RUNTIME_CACHE);
    const release = await caches.open(CACHE);
    for (const value of urls) {
      const url = new URL(value);
      const key = runtimeKey(url);
      if (key !== null) {
        if (!(await runtime.match(key))) {
          await storeFromNetwork(runtime, key, undefined, key).catch(() => undefined);
        }
      } else if (!(await release.match(url.href))) {
        await storeFromNetwork(release, url.href).catch(() => undefined);
      }
    }
  })());
});
