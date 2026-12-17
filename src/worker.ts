interface D1PreparedStatement {
  bind(...values: unknown[]): D1PreparedStatement;
  all<T = Record<string, unknown>>(): Promise<{ results: T[] }>;
  run(): Promise<{ success: boolean }>;
}

interface D1Database {
  prepare(query: string): D1PreparedStatement;
}

interface KVNamespace {
  get(key: string): Promise<string | null>;
  put(key: string, value: string): Promise<void>;
  delete(key: string): Promise<void>;
  list(options?: { prefix?: string }): Promise<{ keys: Array<{ name: string }> }>;
}

interface Fetcher {
  fetch(request: Request): Promise<Response>;
}

interface ExecutionContext {
  waitUntil(promise: Promise<unknown>): void;
}

interface SendEmailBinding {
  send(message: {
    from: string | { email: string; name?: string };
    to: string | string[];
    replyTo?: string;
    subject: string;
    text?: string;
    html?: string;
  }): Promise<unknown>;
}

interface R2UploadedPart {
  partNumber: number;
  etag: string;
}

interface R2MultipartUpload {
  readonly key: string;
  readonly uploadId: string;
  uploadPart(
    partNumber: number,
    value: ReadableStream | ArrayBuffer | ArrayBufferView | string | Blob
  ): Promise<R2UploadedPart>;
  abort(): Promise<void>;
  complete(uploadedParts: R2UploadedPart[]): Promise<{ key: string; size: number; etag: string }>;
}

interface R2Bucket {
  head(key: string): Promise<{ key: string; size: number; etag: string } | null>;
  createMultipartUpload(
    key: string,
    options?: {
      httpMetadata?: {
        contentType?: string;
        cacheControl?: string;
      };
    }
  ): Promise<R2MultipartUpload>;
  resumeMultipartUpload(key: string, uploadId: string): R2MultipartUpload;
}

export interface Env {
  ASSETS?: Fetcher;
  SCHEMAS_DB?: D1Database;
  SCHEMAS_KV?: KVNamespace;
  MODELS_BUCKET?: R2Bucket;
  SCHEMA_ADMIN_TOKEN?: string;
  SENDGRID_API_KEY?: string;
  NOTIFY_EMAIL?: string;
  NOTIFY_FROM?: string;
  EMAIL?: SendEmailBinding;
}

interface SchemaRow {
  id: string;
  name: string;
  schema_json: string;
  updated_at: string;
}

interface CustomModelRow {
  id: string;
  name: string;
  url: string;
  size_mb: number | null;
  description: string | null;
  updated_at: string;
}

const SCHEMA_KV_PREFIX = 'schema:';
const MODEL_KV_PREFIX = 'model:';
const FEEDBACK_KV_PREFIX = 'feedback:';
const LEAD_KV_PREFIX = 'lead:';

interface LeadRow {
  id: string;
  name: string;
  company: string;
  email: string;
  team_size: string;
  source: string;
  created_at: string;
}

interface FeedbackRow {
  id: string;
  rating: string;
  message: string;
  email: string | null;
  diagnostics_json: string;
  created_at: string;
}

function jsonResponse(
  data: unknown,
  status = 200,
  extraHeaders: Record<string, string> = {}
): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      'Content-Type': 'application/json',
      'Cache-Control': 'no-store',
      ...extraHeaders,
    },
  });
}

function isAuthorized(request: Request, env: Env): boolean {
  const token = env.SCHEMA_ADMIN_TOKEN?.trim();
  if (!token) return true;
  const auth = request.headers.get('Authorization') || '';
  return auth === `Bearer ${token}`;
}

function validateSchemaPayload(
  body: unknown
): { valid: true; id: string; name: string; schemaJson: string } | { valid: false; error: string } {
  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    return { valid: false, error: 'Request body must be a JSON object.' };
  }

  const record = body as Record<string, unknown>;
  const id = typeof record.id === 'string' ? record.id.trim() : '';
  const name = typeof record.name === 'string' ? record.name.trim() : '';

  if (!id || !name) {
    return { valid: false, error: 'Schema must include non-empty "id" and "name" strings.' };
  }

  if (!Array.isArray(record.items) || record.items.length === 0) {
    return { valid: false, error: 'Schema must include a non-empty "items" array.' };
  }

  for (const item of record.items) {
    if (
      !item ||
      typeof item !== 'object' ||
      typeof (item as Record<string, unknown>).id !== 'string' ||
      typeof (item as Record<string, unknown>).label !== 'string'
    ) {
      return {
        valid: false,
        error: 'Each item in "items" must be an object with string "id" and "label".',
      };
    }
  }

  return {
    valid: true,
    id,
    name,
    schemaJson: JSON.stringify(record),
  };
}

function validateModelPayload(body: unknown):
  | {
      valid: true;
      id: string;
      name: string;
      url: string;
      size_mb: number | null;
      description: string | null;
    }
  | { valid: false; error: string } {
  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    return { valid: false, error: 'Request body must be a JSON object.' };
  }

  const record = body as Record<string, unknown>;
  const name = typeof record.name === 'string' ? record.name.trim() : '';
  const rawId = typeof record.id === 'string' ? record.id.trim() : '';
  const id =
    rawId ||
    name
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-|-$/g, '');
  const url = typeof record.url === 'string' ? record.url.trim() : '';

  if (!id || !name || !url) {
    return { valid: false, error: 'Model must include non-empty "id", "name", and "url".' };
  }

  if (!/^https?:\/\//i.test(url)) {
    return { valid: false, error: 'Model "url" must start with http:// or https://.' };
  }

  let sizeMb: number | null = null;
  if (record.size_mb !== undefined && record.size_mb !== null && record.size_mb !== '') {
    const parsedSize = Number(record.size_mb);
    if (!Number.isFinite(parsedSize) || parsedSize < 0) {
      return { valid: false, error: 'Model "size_mb" must be a non-negative number.' };
    }
    sizeMb = Math.round(parsedSize);
  }

  const description =
    typeof record.description === 'string' && record.description.trim()
      ? record.description.trim()
      : null;

  return { valid: true, id, name, url, size_mb: sizeMb, description };
}

async function listFromKv<T extends { updated_at: string }>(
  kv: KVNamespace,
  prefix: string
): Promise<T[]> {
  const listed = await kv.list({ prefix });
  const rows = await Promise.all(
    listed.keys.map(async (k) => {
      const raw = await kv.get(k.name);
      if (!raw) return null;
      try {
        return JSON.parse(raw) as T;
      } catch {
        return null;
      }
    })
  );
  return rows
    .filter((r): r is T => r !== null)
    .sort((a, b) => (a.updated_at < b.updated_at ? 1 : -1));
}

async function handleSchemasRequest(request: Request, env: Env): Promise<Response> {
  const method = request.method.toUpperCase();

  if (method === 'GET') {
    try {
      if (env.SCHEMAS_DB) {
        const { results } = await env.SCHEMAS_DB.prepare(
          'SELECT id, name, schema_json, updated_at FROM custom_schemas ORDER BY updated_at DESC'
        ).all<SchemaRow>();
        return jsonResponse(results || [], 200, { 'X-Schema-Storage': 'd1' });
      }
      if (env.SCHEMAS_KV) {
        const rows = await listFromKv<SchemaRow>(env.SCHEMAS_KV, SCHEMA_KV_PREFIX);
        return jsonResponse(rows, 200, { 'X-Schema-Storage': 'kv' });
      }
      return jsonResponse([], 200, { 'X-Schema-Storage': 'unconfigured' });
    } catch (err) {
      return jsonResponse(
        { error: err instanceof Error ? err.message : 'Failed to load schemas' },
        500
      );
    }
  }

  if (method === 'POST') {
    if (!isAuthorized(request, env)) {
      return jsonResponse({ error: 'Unauthorized: valid SCHEMA_ADMIN_TOKEN required.' }, 401);
    }

    let body: unknown;
    try {
      body = await request.json();
    } catch {
      return jsonResponse({ error: 'Invalid JSON request body.' }, 400);
    }

    const validation = validateSchemaPayload(body);
    if (!validation.valid) {
      return jsonResponse({ error: validation.error }, 400);
    }

    const row: SchemaRow = {
      id: validation.id,
      name: validation.name,
      schema_json: validation.schemaJson,
      updated_at: new Date().toISOString(),
    };

    try {
      if (env.SCHEMAS_DB) {
        await env.SCHEMAS_DB.prepare(
          `INSERT INTO custom_schemas (id, name, schema_json, updated_at)
           VALUES (?, ?, ?, ?)
           ON CONFLICT(id) DO UPDATE SET
             name = excluded.name,
             schema_json = excluded.schema_json,
             updated_at = excluded.updated_at`
        )
          .bind(row.id, row.name, row.schema_json, row.updated_at)
          .run();
        return jsonResponse({ ok: true, storage: 'd1', ...row }, 200);
      }

      if (env.SCHEMAS_KV) {
        await env.SCHEMAS_KV.put(`${SCHEMA_KV_PREFIX}${row.id}`, JSON.stringify(row));
        return jsonResponse({ ok: true, storage: 'kv', ...row }, 200);
      }

      return jsonResponse(
        { ok: false, error: 'Neither SCHEMAS_DB (D1) nor SCHEMAS_KV (KV) is bound.' },
        501
      );
    } catch (err) {
      return jsonResponse(
        { error: err instanceof Error ? err.message : 'Failed to save schema' },
        500
      );
    }
  }

  if (method === 'DELETE') {
    if (!isAuthorized(request, env)) {
      return jsonResponse({ error: 'Unauthorized: valid SCHEMA_ADMIN_TOKEN required.' }, 401);
    }

    const id = new URL(request.url).searchParams.get('id')?.trim();
    if (!id) {
      return jsonResponse({ error: 'Missing required "id" query parameter.' }, 400);
    }

    try {
      if (env.SCHEMAS_DB) {
        await env.SCHEMAS_DB.prepare('DELETE FROM custom_schemas WHERE id = ?').bind(id).run();
        return jsonResponse({ ok: true, storage: 'd1', deletedId: id }, 200);
      }

      if (env.SCHEMAS_KV) {
        await env.SCHEMAS_KV.delete(`${SCHEMA_KV_PREFIX}${id}`);
        return jsonResponse({ ok: true, storage: 'kv', deletedId: id }, 200);
      }

      return jsonResponse(
        { ok: false, error: 'Neither SCHEMAS_DB (D1) nor SCHEMAS_KV (KV) is bound.' },
        501
      );
    } catch (err) {
      return jsonResponse(
        { error: err instanceof Error ? err.message : 'Failed to delete schema' },
        500
      );
    }
  }

  return jsonResponse({ error: 'Method not allowed' }, 405);
}

async function handleModelsRequest(request: Request, env: Env): Promise<Response> {
  const method = request.method.toUpperCase();

  if (method === 'GET') {
    try {
      if (env.SCHEMAS_DB) {
        const { results } = await env.SCHEMAS_DB.prepare(
          'SELECT id, name, url, size_mb, description, updated_at FROM custom_models ORDER BY updated_at DESC'
        ).all<CustomModelRow>();
        return jsonResponse(results || [], 200, { 'X-Model-Storage': 'd1' });
      }
      if (env.SCHEMAS_KV) {
        const rows = await listFromKv<CustomModelRow>(env.SCHEMAS_KV, MODEL_KV_PREFIX);
        return jsonResponse(rows, 200, { 'X-Model-Storage': 'kv' });
      }
      return jsonResponse([], 200, { 'X-Model-Storage': 'unconfigured' });
    } catch (err) {
      return jsonResponse(
        { error: err instanceof Error ? err.message : 'Failed to load custom models' },
        500
      );
    }
  }

  if (method === 'POST') {
    if (!isAuthorized(request, env)) {
      return jsonResponse({ error: 'Unauthorized: valid SCHEMA_ADMIN_TOKEN required.' }, 401);
    }

    let body: unknown;
    try {
      body = await request.json();
    } catch {
      return jsonResponse({ error: 'Invalid JSON request body.' }, 400);
    }

    const validation = validateModelPayload(body);
    if (!validation.valid) {
      return jsonResponse({ error: validation.error }, 400);
    }

    const row: CustomModelRow = {
      id: validation.id,
      name: validation.name,
      url: validation.url,
      size_mb: validation.size_mb,
      description: validation.description,
      updated_at: new Date().toISOString(),
    };

    try {
      if (env.SCHEMAS_DB) {
        await env.SCHEMAS_DB.prepare(
          `INSERT INTO custom_models (id, name, url, size_mb, description, updated_at)
           VALUES (?, ?, ?, ?, ?, ?)
           ON CONFLICT(id) DO UPDATE SET
             name = excluded.name,
             url = excluded.url,
             size_mb = excluded.size_mb,
             description = excluded.description,
             updated_at = excluded.updated_at`
        )
          .bind(row.id, row.name, row.url, row.size_mb, row.description, row.updated_at)
          .run();
        return jsonResponse({ ok: true, storage: 'd1', ...row }, 200);
      }

      if (env.SCHEMAS_KV) {
        await env.SCHEMAS_KV.put(`${MODEL_KV_PREFIX}${row.id}`, JSON.stringify(row));
        return jsonResponse({ ok: true, storage: 'kv', ...row }, 200);
      }

      return jsonResponse(
        { ok: false, error: 'Neither SCHEMAS_DB (D1) nor SCHEMAS_KV (KV) is bound.' },
        501
      );
    } catch (err) {
      return jsonResponse(
        { error: err instanceof Error ? err.message : 'Failed to save custom model' },
        500
      );
    }
  }

  if (method === 'DELETE') {
    if (!isAuthorized(request, env)) {
      return jsonResponse({ error: 'Unauthorized: valid SCHEMA_ADMIN_TOKEN required.' }, 401);
    }

    const id = new URL(request.url).searchParams.get('id')?.trim();
    if (!id) {
      return jsonResponse({ error: 'Missing required "id" query parameter.' }, 400);
    }

    try {
      if (env.SCHEMAS_DB) {
        await env.SCHEMAS_DB.prepare('DELETE FROM custom_models WHERE id = ?').bind(id).run();
        return jsonResponse({ ok: true, storage: 'd1', deletedId: id }, 200);
      }

      if (env.SCHEMAS_KV) {
        await env.SCHEMAS_KV.delete(`${MODEL_KV_PREFIX}${id}`);
        return jsonResponse({ ok: true, storage: 'kv', deletedId: id }, 200);
      }

      return jsonResponse(
        { ok: false, error: 'Neither SCHEMAS_DB (D1) nor SCHEMAS_KV (KV) is bound.' },
        501
      );
    } catch (err) {
      return jsonResponse(
        { error: err instanceof Error ? err.message : 'Failed to delete custom model' },
        500
      );
    }
  }

  return jsonResponse({ error: 'Method not allowed' }, 405);
}

async function handleModelProxyRequest(request: Request): Promise<Response> {
  if (request.method.toUpperCase() !== 'GET') {
    return jsonResponse({ error: 'Method not allowed' }, 405);
  }

  const target = new URL(request.url).searchParams.get('url')?.trim();
  if (!target || !/^https:\/\//i.test(target)) {
    return jsonResponse({ error: 'Missing or invalid https:// "url" parameter.' }, 400);
  }

  let parsedTarget: URL;
  try {
    parsedTarget = new URL(target);
  } catch {
    return jsonResponse({ error: 'Malformed target URL.' }, 400);
  }

  const host = parsedTarget.hostname.toLowerCase();
  if (
    host === 'localhost' ||
    host === '127.0.0.1' ||
    host.endsWith('.local') ||
    host.startsWith('10.') ||
    host.startsWith('192.168.')
  ) {
    return jsonResponse({ error: 'Blocked private host.' }, 403);
  }

  try {
    const upstreamHeaders = new Headers();
    const range = request.headers.get('Range');
    if (range) upstreamHeaders.set('Range', range);

    const upstream = await fetch(parsedTarget.toString(), {
      method: 'GET',
      headers: upstreamHeaders,
      redirect: 'follow',
    });

    if (!upstream.ok && upstream.status !== 206) {
      return jsonResponse(
        { error: `Upstream model fetch failed (HTTP ${upstream.status})` },
        upstream.status
      );
    }

    const headers = new Headers();
    const contentType = upstream.headers.get('Content-Type') || 'application/octet-stream';
    const contentLength = upstream.headers.get('Content-Length');
    const contentRange = upstream.headers.get('Content-Range');
    headers.set('Content-Type', contentType);
    if (contentLength) headers.set('Content-Length', contentLength);
    if (contentRange) headers.set('Content-Range', contentRange);
    headers.set('Cache-Control', 'no-store');
    headers.set('Cross-Origin-Resource-Policy', 'same-origin');

    return new Response(upstream.body, {
      status: upstream.status,
      headers,
    });
  } catch (err) {
    return jsonResponse(
      { error: err instanceof Error ? err.message : 'Model proxy fetch failed' },
      502
    );
  }
}

const DEFAULT_NOTIFY_EMAIL = 'kevin@oceanfalls.com';
const DEFAULT_NOTIFY_FROM_EMAIL = 'kevin@oceanfalls.com';
const DEFAULT_NOTIFY_FROM_NAME = 'TwinRover';

function parseFromAddress(raw?: string): { email: string; name: string } {
  const trimmed = raw?.trim();
  if (!trimmed) {
    return { email: DEFAULT_NOTIFY_FROM_EMAIL, name: DEFAULT_NOTIFY_FROM_NAME };
  }
  const match = trimmed.match(/^(.*)<([^>]+)>$/);
  if (match) {
    const name = match[1].trim().replace(/^["']|["']$/g, '') || DEFAULT_NOTIFY_FROM_NAME;
    const email = match[2].trim() || DEFAULT_NOTIFY_FROM_EMAIL;
    return { email, name };
  }
  return { email: trimmed, name: DEFAULT_NOTIFY_FROM_NAME };
}

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

async function sendNotificationEmail(
  env: Env,
  opts: {
    subject: string;
    text: string;
    html: string;
    replyTo?: string | null;
  }
): Promise<void> {
  const to = env.NOTIFY_EMAIL?.trim() || DEFAULT_NOTIFY_EMAIL;
  const from = parseFromAddress(env.NOTIFY_FROM);

  if (env.SENDGRID_API_KEY?.trim()) {
    try {
      const payload: Record<string, unknown> = {
        personalizations: [{ to: [{ email: to }] }],
        from: { email: from.email, name: from.name },
        subject: opts.subject,
        content: [
          { type: 'text/plain', value: opts.text },
          { type: 'text/html', value: opts.html },
        ],
      };
      if (opts.replyTo) {
        payload.reply_to = { email: opts.replyTo };
      }
      const resp = await fetch('https://api.sendgrid.com/v3/mail/send', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${env.SENDGRID_API_KEY.trim()}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify(payload),
      });
      if (!resp.ok) {
        const errBody = await resp.text().catch(() => '');
        console.error('SendGrid email notification failed:', resp.status, errBody);
      }
      return;
    } catch (err) {
      console.error('SendGrid email notification error:', err);
    }
  }

  if (env.EMAIL) {
    try {
      await env.EMAIL.send({
        from: { email: from.email, name: from.name },
        to,
        replyTo: opts.replyTo || undefined,
        subject: opts.subject,
        text: opts.text,
        html: opts.html,
      });
    } catch (err) {
      console.error('Cloudflare Email binding send error:', err);
    }
  }
}

async function handleFeedbackRequest(
  request: Request,
  env: Env,
  ctx?: ExecutionContext
): Promise<Response> {
  const method = request.method.toUpperCase();

  if (method === 'GET') {
    if (!isAuthorized(request, env)) {
      return jsonResponse({ error: 'Unauthorized: valid SCHEMA_ADMIN_TOKEN required.' }, 401);
    }

    try {
      if (env.SCHEMAS_DB) {
        const { results } = await env.SCHEMAS_DB.prepare(
          'SELECT id, rating, message, email, diagnostics_json, created_at FROM tester_feedback ORDER BY created_at DESC LIMIT 200'
        ).all<FeedbackRow>();
        return jsonResponse(results || [], 200, { 'X-Feedback-Storage': 'd1' });
      }
      if (env.SCHEMAS_KV) {
        const listed = await env.SCHEMAS_KV.list({ prefix: FEEDBACK_KV_PREFIX });
        const rows = await Promise.all(
          listed.keys.map(async (k) => {
            const raw = await env.SCHEMAS_KV!.get(k.name);
            if (!raw) return null;
            try {
              return JSON.parse(raw) as FeedbackRow;
            } catch {
              return null;
            }
          })
        );
        return jsonResponse(
          rows
            .filter((r): r is FeedbackRow => r !== null)
            .sort((a, b) => (a.created_at < b.created_at ? 1 : -1)),
          200,
          { 'X-Feedback-Storage': 'kv' }
        );
      }
      return jsonResponse([], 200, { 'X-Feedback-Storage': 'logs' });
    } catch (err) {
      return jsonResponse(
        { error: err instanceof Error ? err.message : 'Failed to load feedback' },
        500
      );
    }
  }

  if (method === 'POST') {
    let body: unknown;
    try {
      body = await request.json();
    } catch {
      return jsonResponse({ error: 'Invalid JSON request body.' }, 400);
    }

    if (!body || typeof body !== 'object' || Array.isArray(body)) {
      return jsonResponse({ error: 'Request body must be a JSON object.' }, 400);
    }

    const record = body as Record<string, unknown>;
    const rating = typeof record.rating === 'string' ? record.rating.trim() : '';
    const message = typeof record.message === 'string' ? record.message.trim() : '';
    const email =
      typeof record.email === 'string' && record.email.trim() ? record.email.trim() : null;

    if (!rating) {
      return jsonResponse({ error: 'Feedback must include a "rating".' }, 400);
    }

    const rawDiag =
      record.diagnostics && typeof record.diagnostics === 'object' && !Array.isArray(record.diagnostics)
        ? (record.diagnostics as Record<string, unknown>)
        : {};

    // Strictly whitelist non-sensitive diagnostic metadata (never photos or transcripts).
    const diagnostics = {
      userAgent: typeof rawDiag.userAgent === 'string' ? rawDiag.userAgent.slice(0, 300) : null,
      hasWebGPU: Boolean(rawDiag.hasWebGPU),
      deviceMemory:
        typeof rawDiag.deviceMemory === 'number' && Number.isFinite(rawDiag.deviceMemory)
          ? rawDiag.deviceMemory
          : null,
      activeSchemaId:
        typeof rawDiag.activeSchemaId === 'string' ? rawDiag.activeSchemaId.slice(0, 100) : null,
      inferenceLatencyMs:
        typeof rawDiag.inferenceLatencyMs === 'number' && Number.isFinite(rawDiag.inferenceLatencyMs)
          ? Math.round(rawDiag.inferenceLatencyMs)
          : null,
    };

    const createdAt = new Date().toISOString();
    const id = `fb_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
    const row: FeedbackRow = {
      id,
      rating: rating.slice(0, 80),
      message: message.slice(0, 4000),
      email: email ? email.slice(0, 200) : null,
      diagnostics_json: JSON.stringify(diagnostics),
      created_at: createdAt,
    };

    console.log(JSON.stringify({ type: 'tester_feedback', ...row }));

    const feedbackEmailPromise = sendNotificationEmail(env, {
      subject: `[TwinRover Feedback] ${row.rating}`,
      replyTo: row.email,
      text: [
        'New TwinRover Tester Feedback',
        '',
        `Rating: ${row.rating}`,
        `Email: ${row.email || '(not provided)'}`,
        `Message: ${row.message}`,
        '',
        `Diagnostics: ${row.diagnostics_json}`,
        `Submitted: ${row.created_at}`,
      ].join('\n'),
      html: `
        <h2>New TwinRover Tester Feedback</h2>
        <p><strong>Rating:</strong> ${escapeHtml(row.rating)}</p>
        <p><strong>Email:</strong> ${escapeHtml(row.email || '(not provided)')}</p>
        <p><strong>Message:</strong><br/>${escapeHtml(row.message).replace(/\n/g, '<br/>')}</p>
        <p><strong>Diagnostics:</strong> <code>${escapeHtml(row.diagnostics_json)}</code></p>
        <p style="color:#64748b;font-size:12px;">Submitted: ${escapeHtml(row.created_at)}</p>
      `,
    });
    if (ctx) {
      ctx.waitUntil(feedbackEmailPromise);
    } else {
      await feedbackEmailPromise;
    }

    if (env.SCHEMAS_DB) {
      try {
        await env.SCHEMAS_DB.prepare(
          `INSERT INTO tester_feedback (id, rating, message, email, diagnostics_json, created_at)
           VALUES (?, ?, ?, ?, ?, ?)`
        )
          .bind(row.id, row.rating, row.message, row.email, row.diagnostics_json, row.created_at)
          .run();
        return jsonResponse({ ok: true, storage: 'd1', id: row.id }, 200);
      } catch {
        // Fall through to KV or logs if migration hasn't been applied yet
      }
    }

    if (env.SCHEMAS_KV) {
      await env.SCHEMAS_KV.put(`${FEEDBACK_KV_PREFIX}${row.created_at}_${row.id}`, JSON.stringify(row));
      return jsonResponse({ ok: true, storage: 'kv', id: row.id }, 200);
    }

    return jsonResponse({ ok: true, storage: 'logs', id: row.id }, 200);
  }

  return jsonResponse({ error: 'Method not allowed' }, 405);
}

async function handleLeadRequest(
  request: Request,
  env: Env,
  ctx?: ExecutionContext
): Promise<Response> {
  const method = request.method.toUpperCase();

  if (method === 'GET') {
    if (!isAuthorized(request, env)) {
      return jsonResponse({ error: 'Unauthorized: valid SCHEMA_ADMIN_TOKEN required.' }, 401);
    }

    try {
      if (env.SCHEMAS_DB) {
        const { results } = await env.SCHEMAS_DB.prepare(
          'SELECT id, name, company, email, team_size, source, created_at FROM demo_leads ORDER BY created_at DESC LIMIT 200'
        ).all<LeadRow>();
        return jsonResponse(results || [], 200, { 'X-Lead-Storage': 'd1' });
      }
      if (env.SCHEMAS_KV) {
        const listed = await env.SCHEMAS_KV.list({ prefix: LEAD_KV_PREFIX });
        const rows = await Promise.all(
          listed.keys.map(async (k) => {
            const raw = await env.SCHEMAS_KV!.get(k.name);
            if (!raw) return null;
            try {
              return JSON.parse(raw) as LeadRow;
            } catch {
              return null;
            }
          })
        );
        return jsonResponse(
          rows
            .filter((r): r is LeadRow => r !== null)
            .sort((a, b) => (a.created_at < b.created_at ? 1 : -1)),
          200,
          { 'X-Lead-Storage': 'kv' }
        );
      }
      return jsonResponse([], 200, { 'X-Lead-Storage': 'logs' });
    } catch (err) {
      return jsonResponse(
        { error: err instanceof Error ? err.message : 'Failed to load leads' },
        500
      );
    }
  }

  if (method === 'POST') {
    let body: unknown;
    try {
      body = await request.json();
    } catch {
      return jsonResponse({ error: 'Invalid JSON request body.' }, 400);
    }

    if (!body || typeof body !== 'object' || Array.isArray(body)) {
      return jsonResponse({ error: 'Request body must be a JSON object.' }, 400);
    }

    const record = body as Record<string, unknown>;
    const name = typeof record.name === 'string' ? record.name.trim() : '';
    const company = typeof record.company === 'string' ? record.company.trim() : '';
    const email = typeof record.email === 'string' ? record.email.trim() : '';
    const teamSize =
      typeof record.teamSize === 'string' && record.teamSize.trim()
        ? record.teamSize.trim()
        : '6-20';
    const source =
      typeof record.source === 'string' && record.source.trim()
        ? record.source.trim()
        : 'twinrover-sovereign-sandbox';

    if (!name || !company || !email) {
      return jsonResponse({ error: 'Lead must include non-empty "name", "company", and "email".' }, 400);
    }

    const createdAt = new Date().toISOString();
    const id = `lead_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
    const row: LeadRow = {
      id,
      name: name.slice(0, 150),
      company: company.slice(0, 200),
      email: email.slice(0, 200),
      team_size: teamSize.slice(0, 40),
      source: source.slice(0, 100),
      created_at: createdAt,
    };

    const rawSchema =
      record.customSchema &&
      typeof record.customSchema === 'object' &&
      !Array.isArray(record.customSchema)
        ? (record.customSchema as Record<string, unknown>)
        : null;
    const customSchemaName =
      rawSchema && typeof rawSchema.name === 'string' ? rawSchema.name.trim().slice(0, 120) : null;
    const customSchemaItems =
      rawSchema && Array.isArray(rawSchema.items)
        ? rawSchema.items
            .map((it) =>
              it && typeof it === 'object' && typeof (it as Record<string, unknown>).label === 'string'
                ? String((it as Record<string, unknown>).label).trim()
                : ''
            )
            .filter(Boolean)
            .slice(0, 30)
        : [];
    const customSchemaJson = rawSchema ? JSON.stringify(rawSchema, null, 2).slice(0, 16000) : null;

    console.log(
      JSON.stringify({
        type: 'micronode_lead',
        ...row,
        hasCustomSchema: Boolean(customSchemaJson),
        customSchemaName,
      })
    );

    const textLines = [
      'New TwinRover MicroNode Demo Request',
      '',
      `Name: ${row.name}`,
      `Company: ${row.company}`,
      `Email: ${row.email}`,
      `Team Size: ${row.team_size}`,
      `Source: ${row.source}`,
      `Submitted: ${row.created_at}`,
    ];
    if (customSchemaJson) {
      textLines.push(
        '',
        `Attached Custom Checklist: ${customSchemaName || 'Custom Workflow'} (${customSchemaItems.length} steps)`,
        ...customSchemaItems.map((label, i) => `  ${i + 1}. ${label}`),
        '',
        'Schema JSON:',
        customSchemaJson
      );
    }

    const customSchemaHtml = customSchemaJson
      ? `
          <hr style="border:none;border-top:1px solid #e2e8f0;margin:16px 0;" />
          <h3>Attached Custom Checklist: ${escapeHtml(customSchemaName || 'Custom Workflow')} (${customSchemaItems.length} steps)</h3>
          <ol>${customSchemaItems.map((label) => `<li>${escapeHtml(label)}</li>`).join('')}</ol>
          <pre style="background:#0f172a;color:#e2e8f0;padding:12px;border-radius:8px;overflow:auto;font-size:12px;">${escapeHtml(customSchemaJson)}</pre>
        `
      : '';

    const notifyWork = Promise.allSettled([
      sendNotificationEmail(env, {
        subject: customSchemaName
          ? `[TwinRover Demo Request] ${row.company} (${row.team_size} staff) — ${customSchemaName}`
          : `[TwinRover Demo Request] ${row.company} (${row.team_size} staff)`,
        replyTo: row.email,
        text: textLines.join('\n'),
        html: `
          <h2>New TwinRover MicroNode Demo Request</h2>
          <p><strong>Name:</strong> ${escapeHtml(row.name)}</p>
          <p><strong>Company:</strong> ${escapeHtml(row.company)}</p>
          <p><strong>Email:</strong> <a href="mailto:${escapeHtml(row.email)}">${escapeHtml(row.email)}</a></p>
          <p><strong>Team Size:</strong> ${escapeHtml(row.team_size)}</p>
          <p><strong>Source:</strong> ${escapeHtml(row.source)}</p>
          <p style="color:#64748b;font-size:12px;">Submitted: ${escapeHtml(row.created_at)}</p>
          ${customSchemaHtml}
        `,
      }),
      fetch('https://oceanfalls.com/api/lead', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          name: row.name,
          company: row.company,
          email: row.email,
          teamSize: row.team_size,
          source: row.source,
          createdAt: row.created_at,
          ...(rawSchema ? { customSchema: rawSchema } : {}),
        }),
      }),
    ]);

    if (ctx) {
      ctx.waitUntil(notifyWork);
    } else {
      await notifyWork;
    }

    if (env.SCHEMAS_DB) {
      try {
        await env.SCHEMAS_DB.prepare(
          `CREATE TABLE IF NOT EXISTS demo_leads (
             id TEXT PRIMARY KEY,
             name TEXT NOT NULL,
             company TEXT NOT NULL,
             email TEXT NOT NULL,
             team_size TEXT NOT NULL,
             source TEXT NOT NULL,
             created_at TEXT NOT NULL
           )`
        ).run();
        await env.SCHEMAS_DB.prepare(
          `INSERT INTO demo_leads (id, name, company, email, team_size, source, created_at)
           VALUES (?, ?, ?, ?, ?, ?, ?)`
        )
          .bind(row.id, row.name, row.company, row.email, row.team_size, row.source, row.created_at)
          .run();
        return jsonResponse({ ok: true, storage: 'd1', id: row.id }, 200);
      } catch {
        // Fall through to KV or logs if D1 write fails
      }
    }

    if (env.SCHEMAS_KV) {
      await env.SCHEMAS_KV.put(`${LEAD_KV_PREFIX}${row.created_at}_${row.id}`, JSON.stringify(row));
      return jsonResponse({ ok: true, storage: 'kv', id: row.id }, 200);
    }

    return jsonResponse({ ok: true, storage: 'logs', id: row.id }, 200);
  }

  return jsonResponse({ error: 'Method not allowed' }, 405);
}

async function handleMirrorModelRequest(request: Request, env: Env): Promise<Response> {
  if (request.method !== 'POST') {
    return jsonResponse({ error: 'Method not allowed' }, 405);
  }
  if (!isAuthorized(request, env)) {
    return jsonResponse({ error: 'Unauthorized: set valid Bearer admin token.' }, 401);
  }
  if (!env.MODELS_BUCKET) {
    return jsonResponse({ error: 'MODELS_BUCKET R2 binding is not configured.' }, 500);
  }

  let body: Record<string, unknown>;
  try {
    body = (await request.json()) as Record<string, unknown>;
  } catch {
    return jsonResponse({ error: 'Invalid JSON body.' }, 400);
  }

  const action = typeof body.action === 'string' ? body.action : '';
  const key = typeof body.key === 'string' ? body.key.trim() : '';
  if (!key || !/^[a-zA-Z0-9._-]+$/.test(key)) {
    return jsonResponse({ error: 'Invalid R2 object key.' }, 400);
  }

  if (action === 'head') {
    const existing = await env.MODELS_BUCKET.head(key);
    return jsonResponse({ exists: Boolean(existing), object: existing });
  }

  if (action === 'start') {
    const sourceUrl = typeof body.sourceUrl === 'string' ? body.sourceUrl.trim() : '';
    if (!/^https:\/\//i.test(sourceUrl)) {
      return jsonResponse({ error: 'Valid https:// sourceUrl is required.' }, 400);
    }

    const probe = await fetch(sourceUrl, {
      method: 'GET',
      headers: { Range: 'bytes=0-0' },
      redirect: 'follow',
    });
    if (!probe.ok && probe.status !== 206) {
      return jsonResponse({ error: `Source probe failed (HTTP ${probe.status}).` }, 502);
    }
    await probe.body?.cancel().catch(() => {});

    let totalBytes = 0;
    const cr = probe.headers.get('content-range') || '';
    const match = cr.match(/\/(\d+)$/);
    if (match) {
      totalBytes = Number(match[1]);
    } else {
      totalBytes = Number(probe.headers.get('content-length') || 0);
    }
    if (!totalBytes || totalBytes <= 0) {
      return jsonResponse({ error: 'Could not determine source file size.' }, 502);
    }

    const upload = await env.MODELS_BUCKET.createMultipartUpload(key, {
      httpMetadata: {
        contentType: 'application/octet-stream',
        cacheControl: 'public, max-age=31536000, immutable',
      },
    });

    return jsonResponse({
      ok: true,
      key: upload.key,
      uploadId: upload.uploadId,
      totalBytes,
    });
  }

  if (action === 'part') {
    const uploadId = typeof body.uploadId === 'string' ? body.uploadId : '';
    const sourceUrl = typeof body.sourceUrl === 'string' ? body.sourceUrl.trim() : '';
    const partNumber = Number(body.partNumber);
    const start = Number(body.start);
    const end = Number(body.end);

    if (
      !uploadId ||
      !/^https:\/\//i.test(sourceUrl) ||
      !Number.isInteger(partNumber) ||
      partNumber < 1 ||
      !Number.isFinite(start) ||
      !Number.isFinite(end) ||
      end < start
    ) {
      return jsonResponse({ error: 'Invalid part parameters.' }, 400);
    }

    const resp = await fetch(sourceUrl, {
      method: 'GET',
      headers: { Range: `bytes=${start}-${end}` },
      redirect: 'follow',
    });
    if ((!resp.ok && resp.status !== 206) || !resp.body) {
      return jsonResponse({ error: `Upstream Range fetch failed (HTTP ${resp.status}).` }, 502);
    }

    const upload = env.MODELS_BUCKET.resumeMultipartUpload(key, uploadId);
    const uploadedPart = await upload.uploadPart(partNumber, resp.body);
    return jsonResponse({ ok: true, partNumber: uploadedPart.partNumber, etag: uploadedPart.etag });
  }

  if (action === 'complete') {
    const uploadId = typeof body.uploadId === 'string' ? body.uploadId : '';
    const parts = Array.isArray(body.parts) ? (body.parts as R2UploadedPart[]) : [];
    if (!uploadId || parts.length === 0) {
      return jsonResponse({ error: 'uploadId and parts array are required.' }, 400);
    }

    const upload = env.MODELS_BUCKET.resumeMultipartUpload(key, uploadId);
    const finished = await upload.complete(parts);
    return jsonResponse({
      ok: true,
      key: finished.key,
      size: finished.size,
      etag: finished.etag,
      publicUrl: `https://models.twinrover.com/${finished.key}`,
    });
  }

  return jsonResponse({ error: 'Unsupported action. Use head, start, part, or complete.' }, 400);
}

export default {
  async fetch(request: Request, env: Env, ctx?: ExecutionContext): Promise<Response> {
    const url = new URL(request.url);

    if (url.pathname === '/api/schemas') {
      return handleSchemasRequest(request, env);
    }

    if (url.pathname === '/api/models') {
      return handleModelsRequest(request, env);
    }

    if (url.pathname === '/api/model-proxy') {
      return handleModelProxyRequest(request);
    }

    if (url.pathname === '/api/admin/mirror-model') {
      return handleMirrorModelRequest(request, env);
    }

    if (url.pathname === '/api/feedback') {
      return handleFeedbackRequest(request, env, ctx);
    }

    if (url.pathname === '/api/lead') {
      return handleLeadRequest(request, env, ctx);
    }

    if (env.ASSETS) {
      return env.ASSETS.fetch(request);
    }

    return new Response('Not Found', { status: 404 });
  },
};
