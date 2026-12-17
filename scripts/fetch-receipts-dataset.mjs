/**
 * Fetches real store receipt photos + ground-truth metadata from the public
 * HuggingFace CORD-v2 dataset (`naver-clova-ix/cord-v2`) into `eval-dataset/receipts/`
 * along with a ready-to-import `manifest.json` for Desktop Studio -> Batch Eval.
 *
 * Usage:
 *   node scripts/fetch-receipts-dataset.mjs
 *   node scripts/fetch-receipts-dataset.mjs --count=50 --split=test
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = fileURLToPath(new URL('.', import.meta.url));
const rootDir = resolve(__dirname, '..');

function parseArgs(argv) {
  const opts = { count: 25, split: 'test', offset: 0, schemaId: '' };
  for (const arg of argv) {
    const m = arg.match(/^--([a-zA-Z0-9_-]+)=(.+)$/);
    if (!m) continue;
    const [, key, val] = m;
    if (key === 'count') opts.count = Math.max(1, Math.min(200, Number(val) || 25));
    if (key === 'offset') opts.offset = Math.max(0, Number(val) || 0);
    if (key === 'split') opts.split = val;
    if (key === 'schemaId') opts.schemaId = val;
  }
  return opts;
}

function summarizeGroundTruth(gtString) {
  try {
    const parsed = JSON.parse(gtString);
    const gt = parsed?.gt_parse || parsed;
    const total =
      gt?.total?.total_price ||
      gt?.sub_total?.subtotal_price ||
      null;
    const menuRaw = gt?.menu;
    const items = Array.isArray(menuRaw)
      ? menuRaw
          .map((m) => [m?.nm, m?.price].filter(Boolean).join(' '))
          .filter(Boolean)
          .slice(0, 6)
      : menuRaw && typeof menuRaw === 'object'
        ? [[menuRaw.nm, menuRaw.price].filter(Boolean).join(' ')].filter(Boolean)
        : [];
    return { total, items };
  } catch {
    return { total: null, items: [] };
  }
}

async function main() {
  const { count, split, offset, schemaId } = parseArgs(process.argv.slice(2));
  const outDir = join(rootDir, 'eval-dataset', 'receipts');
  mkdirSync(outDir, { recursive: true });

  console.log(
    `Fetching ${count} real receipt photos from HuggingFace naver-clova-ix/cord-v2 (split=${split}, offset=${offset})...`
  );

  const manifest = [];
  const pageSize = 50;
  let fetched = 0;

  while (fetched < count) {
    const length = Math.min(pageSize, count - fetched);
    const url =
      `https://datasets-server.huggingface.co/rows` +
      `?dataset=naver-clova-ix/cord-v2&config=default&split=${encodeURIComponent(split)}` +
      `&offset=${offset + fetched}&length=${length}`;

    const resp = await fetch(url);
    if (!resp.ok) {
      throw new Error(`HuggingFace API returned HTTP ${resp.status}: ${await resp.text()}`);
    }
    const data = await resp.json();
    const rows = Array.isArray(data?.rows) ? data.rows : [];
    if (rows.length === 0) break;

    for (const entry of rows) {
      const rowIdx = entry.row_idx ?? offset + fetched;
      const imgSrc = entry?.row?.image?.src;
      if (!imgSrc) continue;

      const filename = `receipt_${String(rowIdx).padStart(4, '0')}.jpg`;
      const imgResp = await fetch(imgSrc);
      if (!imgResp.ok) {
        console.warn(`  Skipping row ${rowIdx}: image HTTP ${imgResp.status}`);
        continue;
      }
      const bytes = new Uint8Array(await imgResp.arrayBuffer());
      writeFileSync(join(outDir, filename), bytes);

      const summary = summarizeGroundTruth(entry?.row?.ground_truth || '');
      manifest.push({
        id: `cord_${split}_${rowIdx}`,
        label: summary.total ? `${filename} (total: ${summary.total})` : filename,
        ...(schemaId ? { schemaId } : {}),
        transcript: '',
        imageFilename: filename,
        groundTruthTotal: summary.total,
        groundTruthSampleItems: summary.items,
      });

      fetched++;
      process.stdout.write(`\r  Downloaded ${fetched}/${count} receipts...`);
      if (fetched >= count) break;
    }

    if (rows.length < length) break;
  }

  console.log('');
  const manifestPath = join(outDir, 'manifest.json');
  writeFileSync(manifestPath, JSON.stringify(manifest, null, 2), 'utf8');

  console.log(`Done! Saved ${manifest.length} receipt photos + manifest to:`);
  console.log(`  ${outDir}`);
  console.log('');
  console.log('Next step in Desktop Studio -> Batch Eval:');
  console.log('  1. Select your Receipts schema as Default Schema.');
  console.log('  2. Click "Import JSON / CSV" and choose eval-dataset/receipts/manifest.json');
  console.log('  3. Drag all .jpg files from eval-dataset/receipts/ into the photo dropzone.');
  console.log('  4. Click "Run All"!');
}

main().catch((err) => {
  console.error('Receipt dataset fetch failed:', err instanceof Error ? err.message : err);
  process.exit(1);
});
