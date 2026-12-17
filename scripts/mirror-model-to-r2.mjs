/**
 * Mirrors a large .litertlm model file directly from Hugging Face into the
 * `twinrover-models` Cloudflare R2 bucket via the deployed Worker's stateless
 * multipart mirror API (server-to-server, zero local 2.18 GB upload).
 *
 * Usage:
 *   $env:SCHEMA_ADMIN_TOKEN="your-token"   # if SCHEMA_ADMIN_TOKEN is set on Worker
 *   node scripts/mirror-model-to-r2.mjs
 */
const WORKER_URL = (process.env.TWINROVER_WORKER_URL || 'https://twinrover.com').replace(/\/$/, '');
const ADMIN_TOKEN = process.env.SCHEMA_ADMIN_TOKEN || '';
const MODEL_KEY = process.env.MODEL_KEY || 'gemma-4-E2B-it-gpu.litertlm';
const SOURCE_URL =
  process.env.MODEL_SOURCE_URL ||
  'https://huggingface.co/litert-community/gemma-4-E2B-it-litert-lm/resolve/main/gemma-4-E2B-it-gpu.litertlm';
const PART_SIZE = 50 * 1024 * 1024; // 50 MiB parts (~45 parts for 2.18 GB)

async function callMirror(payload) {
  const headers = { 'Content-Type': 'application/json' };
  if (ADMIN_TOKEN) headers.Authorization = `Bearer ${ADMIN_TOKEN}`;
  const resp = await fetch(`${WORKER_URL}/api/admin/mirror-model`, {
    method: 'POST',
    headers,
    body: JSON.stringify(payload),
  });
  const data = await resp.json().catch(() => ({}));
  if (!resp.ok) {
    throw new Error(`Mirror API HTTP ${resp.status}: ${data.error || JSON.stringify(data)}`);
  }
  return data;
}

async function main() {
  console.log(`Checking if ${MODEL_KEY} is already in R2...`);
  const head = await callMirror({ action: 'head', key: MODEL_KEY });
  if (head.exists && head.object?.size > 2_000_000_000) {
    console.log(
      `Already mirrored in R2: ${MODEL_KEY} (${(head.object.size / 1024 ** 3).toFixed(2)} GB)`
    );
    return;
  }

  console.log(`Starting server-to-server R2 multipart mirror for ${MODEL_KEY}...`);
  const started = await callMirror({
    action: 'start',
    key: MODEL_KEY,
    sourceUrl: SOURCE_URL,
  });

  const { uploadId, totalBytes } = started;
  const totalParts = Math.ceil(totalBytes / PART_SIZE);
  console.log(
    `Upload ID acquired. Total size: ${(totalBytes / 1024 ** 3).toFixed(2)} GB (${totalParts} parts x 50 MiB)`
  );

  const parts = [];
  const t0 = Date.now();

  for (let partNumber = 1; partNumber <= totalParts; partNumber++) {
    const start = (partNumber - 1) * PART_SIZE;
    const end = Math.min(start + PART_SIZE - 1, totalBytes - 1);

    let uploaded = null;
    for (let attempt = 1; attempt <= 4; attempt++) {
      try {
        uploaded = await callMirror({
          action: 'part',
          key: MODEL_KEY,
          uploadId,
          partNumber,
          sourceUrl: SOURCE_URL,
          start,
          end,
        });
        break;
      } catch (err) {
        if (attempt === 4) throw err;
        console.warn(`\n  Part ${partNumber} attempt ${attempt} failed (${err.message}), retrying...`);
        await new Promise((r) => setTimeout(r, 1000 * attempt));
      }
    }

    parts.push({ partNumber: uploaded.partNumber, etag: uploaded.etag });
    const elapsedSec = ((Date.now() - t0) / 1000).toFixed(1);
    const pct = Math.round((partNumber / totalParts) * 100);
    process.stdout.write(`\r  Mirrored part ${partNumber}/${totalParts} (${pct}%) · ${elapsedSec}s`);
  }

  console.log('\nFinalizing R2 multipart upload...');
  const done = await callMirror({
    action: 'complete',
    key: MODEL_KEY,
    uploadId,
    parts,
  });

  console.log(`Complete! Mirrored ${(done.size / 1024 ** 3).toFixed(2)} GB to:`);
  console.log(`  ${done.publicUrl}`);
}

main().catch((err) => {
  console.error('\nMirror failed:', err instanceof Error ? err.message : err);
  process.exit(1);
});
