import { extname } from "https://deno.land/std@0.224.0/path/mod.ts";
import { contentType } from "https://deno.land/std@0.224.0/media_types/mod.ts";

const STATIC_ROOT = new URL("./static/", import.meta.url);
const assetCache = new Map<string, Promise<Asset>>();

const IMMUTABLE_EXTENSIONS = new Set([
  ".png",
  ".jpg",
  ".jpeg",
  ".webp",
  ".svg",
  ".ico",
  ".css",
  ".js",
]);

interface Asset {
  body: Uint8Array;
  etag: string;
  contentType: string;
  cacheControl: string;
  lastModified: string;
}

function toHex(data: ArrayBuffer): string {
  const bytes = new Uint8Array(data);
  return Array.from(bytes).map((b) => b.toString(16).padStart(2, "0")).join("");
}

async function loadAsset(pathname: string): Promise<Asset> {
  const relative = pathname.startsWith("/") ? pathname.slice(1) : pathname;
  const url = new URL(relative, STATIC_ROOT);
  const file = await Deno.readFile(url);
  const info = await Deno.stat(url);
  const hash = await crypto.subtle.digest("SHA-256", file);
  const etag = `"${toHex(hash)}"`;
  const type = contentType(extname(pathname)) ?? "application/octet-stream";

  const cacheControl = (() => {
    const baseName = relative;
    if (baseName === "index.html") return "no-store";
    if (baseName === "sw.js" || baseName === "manifest.webmanifest") {
      return "no-cache";
    }
    if (IMMUTABLE_EXTENSIONS.has(extname(baseName))) {
      return "public, max-age=86400";
    }
    return "public, max-age=3600";
  })();

  return {
    body: file,
    etag,
    contentType: type,
    cacheControl,
    lastModified: info.mtime?.toUTCString() ?? new Date().toUTCString(),
  };
}

function getAsset(pathname: string): Promise<Asset> {
  if (!assetCache.has(pathname)) {
    assetCache.set(
      pathname,
      loadAsset(pathname).catch((error) => {
        assetCache.delete(pathname);
        throw error;
      }),
    );
  }
  return assetCache.get(pathname)!;
}

function sanitizePath(pathname: string): string | null {
  if (pathname.includes("\0")) return null;
  const normalized = pathname.replace(/\\+/g, "/");
  if (normalized.includes("..")) return null;
  return normalized;
}

async function handleStatic(req: Request, pathname: string): Promise<Response> {
  const sanitized = sanitizePath(pathname);
  if (!sanitized) return new Response("Not Found", { status: 404 });

  let target = sanitized;
  if (target === "/" || target === "") target = "/index.html";
  if (target.endsWith("/")) target = `${target}index.html`;

  try {
    const asset = await getAsset(target);
    const ifNoneMatch = req.headers.get("if-none-match");
    const ifModifiedSince = req.headers.get("if-modified-since");
    const assetLast = new Date(asset.lastModified);

    if (
      (ifNoneMatch && ifNoneMatch === asset.etag) ||
      (ifModifiedSince && new Date(ifModifiedSince) >= assetLast)
    ) {
      return new Response(null, {
        status: 304,
        headers: {
          "etag": asset.etag,
          "cache-control": asset.cacheControl,
          "last-modified": asset.lastModified,
        },
      });
    }

    return new Response(req.method === "HEAD" ? null : asset.body, {
      headers: {
        "content-type": asset.contentType,
        "etag": asset.etag,
        "cache-control": asset.cacheControl,
        "last-modified": asset.lastModified,
      },
    });
  } catch (error) {
    if (error instanceof Deno.errors.NotFound) {
      return new Response("Not Found", { status: 404 });
    }
    console.error("Error serving", pathname, error);
    return new Response("Internal Server Error", { status: 500 });
  }
}

Deno.serve((req) => {
  const url = new URL(req.url);
  if (req.method !== "GET" && req.method !== "HEAD") {
    return new Response("Method Not Allowed", {
      status: 405,
      headers: { "allow": "GET, HEAD" },
    });
  }

  return handleStatic(req, url.pathname);
});
