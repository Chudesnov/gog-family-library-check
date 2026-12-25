import { createHash, timingSafeEqual } from 'node:crypto';
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import { createGog, toId } from './gog.ts';
import { createMatcher, TIMED_OUT, UNKNOWN_OFFER, type Match, type Matcher, type Offer } from './match.ts';
import type { Library, Slot, Store } from './store.ts';

export type Users = Record<Slot, { name: string; token: string }>;

export const MAX_BODY_BYTES = 512 * 1024;
export const MAX_IDS = 20_000;
// The Steam plugin gives up after 10 s, a cold start included; the lookup itself goes on and fills the cache.
export const LOOKUP_DEADLINE_MS = 3500;

class HttpError extends Error {
  status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

const sha256 = (value: string) => createHash('sha256').update(value).digest();

function send(res: ServerResponse, status: number, body?: string, headers: Record<string, string> = {}) {
  res.writeHead(status, {
    'Cache-Control': 'private, no-cache',
    ...(body === undefined ? {} : { 'Content-Type': 'application/json; charset=utf-8' }),
    ...headers,
  });
  res.end(body);
}

async function readBody(req: IncomingMessage): Promise<string> {
  const chunks: Buffer[] = [];
  let size = 0;
  // Keep the socket open on early exit so the 413 can still be sent.
  for await (const chunk of req.iterator({ destroyOnReturn: false }) as AsyncIterable<Buffer>) {
    size += chunk.length;
    if (size > MAX_BODY_BYTES) throw new HttpError(413, 'body too large');
    chunks.push(chunk);
  }
  return Buffer.concat(chunks).toString('utf8');
}

function parseIds(raw: string): number[] {
  let body: unknown;
  try {
    body = JSON.parse(raw);
  } catch {
    throw new HttpError(400, 'invalid JSON');
  }
  const ids = (body as { ids?: unknown } | null)?.ids;
  if (!Array.isArray(ids)) throw new HttpError(422, 'ids must be an array');
  if (ids.length === 0) throw new HttpError(422, 'ids must not be empty');
  if (ids.length > MAX_IDS) throw new HttpError(422, 'too many ids');
  if (!ids.every((id) => Number.isSafeInteger(id) && id > 0)) {
    throw new HttpError(422, 'ids must be positive integers');
  }
  return [...new Set<number>(ids)].sort((x, y) => x - y);
}

const etagMatches = (header: string | undefined, etag: string) =>
  header?.split(',').some((v) => v.trim() === '*' || v.trim().replace(/^W\//, '') === etag) ?? false;

// true and false are facts, null is "can't tell".
function owns({ ids, updatedAt }: Library, { match, ids: wanted, complete }: Match): boolean | null {
  if (match === 'unknown') return null;
  const owned = new Set(ids);
  if (wanted.some((id) => owned.has(id))) return true;
  return updatedAt && complete ? false : null;
}

function withDeadline<T>(promise: Promise<T>, ms: number, fallback: T): Promise<T> {
  let timer: NodeJS.Timeout;
  const late = new Promise<T>((resolve) => {
    timer = setTimeout(resolve, ms, fallback);
  });
  return Promise.race([promise, late]).finally(() => clearTimeout(timer));
}

export function createApp(
  store: Store,
  users: Users,
  matcher: Matcher = createMatcher(createGog(store)),
  deadlineMs = LOOKUP_DEADLINE_MS,
) {
  const digests = { a: sha256(users.a.token), b: sha256(users.b.token) };

  function authenticate(req: IncomingMessage): Slot {
    const token = /^Bearer (\S+)$/i.exec(req.headers.authorization ?? '')?.[1] ?? '';
    const digest = sha256(token);
    // Hashing equalizes lengths; both comparisons always run.
    const isA = timingSafeEqual(digest, digests.a);
    const isB = timingSafeEqual(digest, digests.b);
    if (isA) return 'a';
    if (isB) return 'b';
    throw new HttpError(401, 'unauthorized');
  }

  async function handle(req: IncomingMessage, res: ServerResponse) {
    const path = req.url?.split('?')[0];
    const route = `${req.method} ${path}`;

    if (route === 'GET /healthz') return send(res, 200, '{"ok":true}');

    if (route === 'PUT /v1/library') {
      const slot = authenticate(req);
      const ids = parseIds(await readBody(req));
      const updatedAt = store.replace(slot, ids);
      return send(res, 200, JSON.stringify({ count: ids.length, updatedAt }));
    }

    if (route === 'GET /v1/partner') {
      const partner: Slot = authenticate(req) === 'a' ? 'b' : 'a';
      const body = JSON.stringify({ name: users[partner].name, ...store.get(partner) });
      const etag = `"${sha256(body).toString('base64url')}"`;
      if (etagMatches(req.headers['if-none-match'], etag)) return send(res, 304, undefined, { ETag: etag });
      return send(res, 200, body, { ETag: etag });
    }

    const lookup = req.method === 'GET' ? /^\/v1\/(steam|gog)\/([^/]+)$/.exec(path ?? '') : null;
    if (lookup) {
      const me = authenticate(req);
      const id = toId(lookup[2]);
      if (!id) throw new HttpError(422, 'id must be a positive integer');
      const deadline = Date.now() + deadlineMs;

      if (lookup[1] === 'gog') {
        const { match, reason, ids, complete } = await withDeadline(matcher.gog(id), deadlineMs, TIMED_OUT);
        return send(res, 200, JSON.stringify({ id, match, reason, complete, ids }));
      }

      const result = await withDeadline(matcher.steam(id), deadlineMs, TIMED_OUT);
      const offer: Offer = await withDeadline(matcher.offer(result), Math.max(0, deadline - Date.now()), UNKNOWN_OFFER);
      const partner: Slot = me === 'a' ? 'b' : 'a';
      const [mine, theirs] = [store.get(me), store.get(partner)];
      return send(res, 200, JSON.stringify({
        appid: id,
        match: result.match,
        reason: result.reason,
        ownedByMe: owns(mine, result),
        ownedByPartner: owns(theirs, result),
        partnerName: users[partner].name,
        myUpdatedAt: mine.updatedAt,
        partnerUpdatedAt: theirs.updatedAt,
        ...offer,
      }));
    }

    throw new HttpError(404, 'not found');
  }

  return createServer((req, res) => {
    handle(req, res).catch((err: unknown) => {
      if (req.destroyed && !req.complete) return void res.destroy();
      if (!(err instanceof HttpError)) {
        // Name only: messages could echo request data.
        console.error('unhandled error:', err instanceof Error ? err.name : 'unknown');
      }
      const status = err instanceof HttpError ? err.status : 500;
      const message = err instanceof HttpError ? err.message : 'internal error';
      // Don't keep the connection if part of the request body is still unread.
      const headers: Record<string, string> = req.complete ? {} : { Connection: 'close' };
      if (status === 401) headers['WWW-Authenticate'] = 'Bearer';
      send(res, status, JSON.stringify({ error: message }), headers);
    });
  });
}
