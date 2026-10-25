/**
 * Page fetches for plugins (`ctx.web.fetchPage`), guarded against SSRF: a plugin hands us URLs
 * it read from search results and model output, so every hop is checked before we connect.
 *
 * - http(s) only, no credentials in the URL.
 * - Every address a host resolves to must be public (the data-source blocklist: private,
 *   loopback, link-local, CGNAT, …). `DATA_SOURCE_ALLOW_PRIVATE_HOSTS` does not apply here: it
 *   is for data sources a person connects, while page URLs come from search results and model
 *   output. We connect to the vetted address itself (TLS still verifies the host name), so DNS
 *   can't change in between.
 * - Redirects are followed by hand (at most 5), each target vetted the same way.
 * - One deadline (10 s by default, combined with the caller's signal) covers every hop and the
 *   body; bodies stop at 2 MB after decompression.
 * - Only HTML, XHTML and plain text are read; anything else is null.
 *
 * Never throws: failures of any kind return null, so a plugin can skip the page.
 */
import { lookup as dnsLookup } from "node:dns/promises";
import { once } from "node:events";
import { IncomingMessage, request as httpRequest } from "node:http";
import { request as httpsRequest } from "node:https";
import { isIP } from "node:net";
import type { Readable, Transform } from "node:stream";
import { createBrotliDecompress, createGunzip, createInflate } from "node:zlib";

import type { FetchedPage } from "@repo/plugin-sdk/server";

import { isBlockedAddress } from "../datasource/postgres/ip-address";
import { normalizeText, readableTextOfHtml, truncateText } from "./readable-text";

const DEFAULT_TIMEOUT_MS = 10_000;
const DEFAULT_MAX_BYTES = 2 * 1024 * 1024;
const DEFAULT_MAX_CHARS = 15_000;
const MAX_CHARS_LIMIT = 200_000;
const MAX_REDIRECTS = 5;
const REDIRECT_STATUSES = new Set([301, 302, 303, 307, 308]);
const READABLE_TYPES = new Set(["text/html", "application/xhtml+xml", "text/plain"]);
/** Bytes scanned for a `<meta charset>` when the header names none. */
const CHARSET_SNIFF_BYTES = 2048;
const META_CHARSET = /<meta\b[^>]*charset\s*=\s*["']?(?<charset>[\w-]+)/iu;
const HEADER_CHARSET = /charset\s*=\s*["']?(?<charset>[\w-]+)/iu;

const USER_AGENT =
  "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0 Safari/537.36";

export interface FetchPageOptions {
  /** Allow private and loopback addresses (tests only); false by default, whatever the env. */
  allowPrivateHosts?: boolean;
  /**
   * Which resolved addresses may be connected to. Defaults to the SSRF blocklist (or everything
   * when private hosts are allowed). Tests narrow it to exercise per-hop checks.
   */
  isAllowedAddress?: (address: string) => boolean;
  /** Body bytes read after decompression (default 2 MB); the rest is ignored. */
  maxBytes?: number;
  /** Characters of text returned (default 15,000). */
  maxChars?: number;
  signal?: AbortSignal;
  /** Deadline for every hop and the body together (default 10 s). */
  timeoutMs?: number;
}

const addressPolicy = (options: FetchPageOptions) => {
  if (options.isAllowedAddress) {
    return options.isAllowedAddress;
  }
  return options.allowPrivateHosts === true
    ? () => true
    : (address: string) => !isBlockedAddress(address);
};

/** Where to connect for `url`: a vetted IP address, or null when the URL or host is refused. */
const resolveTarget = async (url: URL, isAllowed: (address: string) => boolean) => {
  if ((url.protocol !== "http:" && url.protocol !== "https:") || url.username || url.password) {
    return null;
  }
  const host = url.hostname.replace(/^\[(?<address>.*)\]$/u, "$<address>");
  const literal = isIP(host) !== 0;
  const resolved = literal ? [] : await dnsLookup(host, { all: true, order: "verbatim" });
  const addresses = literal ? [host] : resolved.map((entry) => entry.address);
  const [address] = addresses;
  if (address === undefined || !addresses.every(isAllowed)) {
    return null;
  }
  return { address, host };
};

const ignoreRequestError = () => null;

/** GETs `url` from the pinned `address`; the Host header and TLS name stay the URL's host. */
const sendRequest = async (
  url: URL,
  target: { address: string; host: string },
  signal: AbortSignal,
) => {
  const send = url.protocol === "https:" ? httpsRequest : httpRequest;
  const request = send({
    agent: false,
    headers: {
      accept: "text/html,application/xhtml+xml,text/plain;q=0.9",
      "accept-encoding": "gzip, deflate, br",
      "accept-language": "en-US,en;q=0.9",
      host: url.host,
      "user-agent": USER_AGENT,
    },
    host: target.address,
    method: "GET",
    path: `${url.pathname}${url.search}`,
    port: url.port || undefined,
    protocol: url.protocol,
    servername: isIP(target.host) === 0 ? target.host : undefined,
    signal,
  });
  // Failures after the response arrived (a reset mid-body) surface on the body stream; without a
  // listener here they would be an uncaught exception.
  request.on("error", ignoreRequestError);
  request.end();
  const [response]: unknown[] = await once(request, "response", { signal });
  if (!(response instanceof IncomingMessage)) {
    throw new TypeError("No response");
  }
  return response;
};

const DECODERS: ReadonlyMap<string, () => Transform> = new Map([
  ["br", createBrotliDecompress],
  ["deflate", createInflate],
  ["gzip", createGunzip],
  ["x-gzip", createGunzip],
]);

/** The response's body stream, decompressed; null for an encoding we don't decode. */
const decodedBody = (response: IncomingMessage): Readable | null => {
  const encoding = (response.headers["content-encoding"] ?? "").trim().toLowerCase();
  if (encoding === "" || encoding === "identity") {
    return response;
  }
  const decoder = DECODERS.get(encoding)?.();
  if (!decoder) {
    return null;
  }
  response.once("error", (error) => decoder.destroy(error));
  return response.pipe(decoder);
};

/** Reads at most `maxBytes` of a stream, then stops reading it. */
const readCapped = async (stream: Readable, maxBytes: number) => {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of stream) {
    const buffer = Buffer.isBuffer(chunk) ? chunk : Buffer.from(String(chunk));
    const room = maxBytes - size;
    chunks.push(buffer.length > room ? buffer.subarray(0, room) : buffer);
    size += Math.min(buffer.length, room);
    if (size >= maxBytes) {
      break;
    }
  }
  return Buffer.concat(chunks);
};

const decoderFor = (label: string | null) => {
  try {
    return new TextDecoder(label ?? "utf-8");
  } catch {
    return new TextDecoder("utf-8");
  }
};

/** Bytes → string, by the header's charset, else a `<meta charset>`, else UTF-8. */
const decodeText = (bytes: Buffer, contentType: string, isHtml: boolean) => {
  const fromHeader = HEADER_CHARSET.exec(contentType)?.groups?.charset ?? null;
  const sniffed = isHtml
    ? (META_CHARSET.exec(bytes.subarray(0, CHARSET_SNIFF_BYTES).toString("latin1"))?.groups
        ?.charset ?? null)
    : null;
  return decoderFor(fromHeader ?? sniffed).decode(bytes);
};

interface FetchedBody {
  bytes: Buffer;
  contentType: string;
  url: URL;
}

/** Follows redirects by hand, vetting every hop; the final 2xx readable response's body. */
const fetchBody = async (
  start: URL,
  options: FetchPageOptions,
  signal: AbortSignal,
): Promise<FetchedBody | null> => {
  const isAllowed = addressPolicy(options);
  let url = start;
  for (let hop = 0; hop <= MAX_REDIRECTS; hop += 1) {
    const target = await resolveTarget(url, isAllowed);
    if (!target) {
      return null;
    }
    const response = await sendRequest(url, target, signal);
    const status = response.statusCode ?? 0;
    const { location } = response.headers;
    if (REDIRECT_STATUSES.has(status) && location) {
      response.destroy();
      url = new URL(location, url);
      continue;
    }
    const contentType = (response.headers["content-type"] ?? "").toLowerCase();
    const mediaType = contentType.split(";")[0]?.trim() ?? "";
    const readable = status >= 200 && status < 300 && READABLE_TYPES.has(mediaType);
    const stream = readable ? decodedBody(response) : null;
    if (!stream) {
      response.destroy();
      return null;
    }
    const bytes = await readCapped(stream, options.maxBytes ?? DEFAULT_MAX_BYTES);
    response.destroy();
    return { bytes, contentType, url };
  }
  return null;
};

/**
 * Fetches a page and reduces it to readable text: `{ url (after redirects), title, text }`, or
 * null when the URL is refused, the page isn't HTML/text, it fails, times out or has no text.
 */
export const fetchPage = async (
  rawUrl: string,
  options: FetchPageOptions = {},
): Promise<FetchedPage | null> => {
  const deadline = AbortSignal.timeout(options.timeoutMs ?? DEFAULT_TIMEOUT_MS);
  const signal = options.signal ? AbortSignal.any([options.signal, deadline]) : deadline;
  const maxChars = Math.min(Math.max(options.maxChars ?? DEFAULT_MAX_CHARS, 1), MAX_CHARS_LIMIT);
  try {
    const fetched = await fetchBody(new URL(rawUrl), options, signal);
    if (!fetched) {
      return null;
    }
    const isHtml = !fetched.contentType.startsWith("text/plain");
    const decoded = decodeText(fetched.bytes, fetched.contentType, isHtml);
    const { text, title } = isHtml
      ? readableTextOfHtml(decoded)
      : { text: normalizeText(decoded), title: null };
    if (text.length === 0) {
      return null;
    }
    return { text: truncateText(text, maxChars), title, url: fetched.url.toString() };
  } catch {
    return null;
  }
};
