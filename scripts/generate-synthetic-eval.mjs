/**
 * Generates randomized synthetic test images (SVG, natively decoded by browser
 * Canvas into 768px JPEGs during Batch Eval) plus a ground-truth `manifest.json`
 * for unattended bulk testing of Receipts, Business Cards, and Electrical Panels.
 *
 * Usage:
 *   node scripts/generate-synthetic-eval.mjs
 *   node scripts/generate-synthetic-eval.mjs --count=60 --category=all
 *   node scripts/generate-synthetic-eval.mjs --count=40 --category=receipts
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = fileURLToPath(new URL('.', import.meta.url));
const rootDir = resolve(__dirname, '..');

function parseArgs(argv) {
  const opts = { count: 30, category: 'all', seed: 42 };
  for (const arg of argv) {
    const m = arg.match(/^--([a-zA-Z0-9_-]+)=(.+)$/);
    if (!m) continue;
    const [, key, val] = m;
    if (key === 'count') opts.count = Math.max(1, Math.min(500, Number(val) || 30));
    if (key === 'category') opts.category = val.toLowerCase();
    if (key === 'seed') opts.seed = Number(val) || 42;
  }
  return opts;
}

// Deterministic PRNG (mulberry32) so synthetic datasets are reproducible
function createRng(seed) {
  let a = seed >>> 0;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function pick(rng, arr) {
  return arr[Math.floor(rng() * arr.length)];
}

function escapeXml(str) {
  return String(str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

const STORES = [
  { name: 'PACIFIC GROCERS', city: 'TSAWWASSEN, BC V4M 0B2', phone: '604-555-0142' },
  { name: 'CASCADE HARDWARE & SUPPLY', city: 'DELTA, BC V4K 3N2', phone: '604-555-0198' },
  { name: 'NORTHSHORE MARKET', city: 'NORTH VANCOUVER, BC V7M 1A8', phone: '604-555-0164' },
  { name: 'FRASER VALLEY FOODS', city: 'SURREY, BC V3W 4E1', phone: '604-555-0129' },
  { name: 'COASTAL PHARMACY', city: 'RICHMOND, BC V6X 2B9', phone: '604-555-0181' },
];

const RECEIPT_ITEMS = [
  ['ORGANIC MILK 2L', 6.28],
  ['FREE RANGE EGGS 12PK', 8.04],
  ['STRAWBERRIES 1LB', 5.98],
  ['BLACKBERRIES 170G', 4.97],
  ['SOURDOUGH LOAF', 5.49],
  ['MANDARIN BAG 2LB', 4.44],
  ['GREEK YOGURT 750G', 6.79],
  ['ROASTED COFFEE 340G', 12.99],
  ['OLIVE OIL 750ML', 14.5],
  ['BUTTER CROISSANTS 6PK', 5.48],
  ['LEMON BULK 2CT', 1.94],
  ['AVOCADO BAG 5CT', 5.99],
  ['SPARKLING WATER 12PK', 7.49],
  ['CHEDDAR BLOCK 400G', 6.99],
];

const FIRST_NAMES = ['Sarah', 'David', 'Priya', 'Marcus', 'Elena', 'Kevin', 'Hannah', 'Daniel', 'Mei', 'Jordan'];
const LAST_NAMES = ['Chen', 'Patel', 'Kowalski', 'Ramirez', 'MacLeod', 'Nguyen', 'Thompson', 'Bouchard', 'Singh', 'Miller'];
const COMPANIES = [
  'Acme Solar Systems',
  'Pacific Grid Engineering',
  'West Coast Logistics',
  'Summit Mechanical Corp',
  'Cedar Ridge Construction',
  'Harbourview Property Group',
  'Northstar Industrial Controls',
  'Cascade Commercial Roofing',
];
const ROLES = [
  'Director of Operations',
  'VP of Facilities',
  'Senior Project Manager',
  'Fleet & Safety Lead',
  'Commercial Underwriter',
  'Chief Building Engineer',
];

const PANEL_BRANDS = ['SIEMENS', 'SQUARE D', 'EATON', 'CUTLER-HAMMER', 'GE INDUSTRIAL'];
const PANEL_AMPS = ['100A', '200A', '400A', '600A'];
const PANEL_VOLTS = ['120/240V 1PH', '120/208V 3PH', '277/480V 3PH'];
const PANEL_CLEARANCES = [
  { text: '36" CLEARANCE VERIFIED', hazard: null },
  { text: '42" CLEAR WORKING SPACE', hazard: null },
  { text: 'WARNING: STORAGE BLOCKING PANEL', hazard: 'Blocked electrical panel clearance' },
  { text: 'NOTE: MISSING KNOCKOUT COVER', hazard: 'Open knockout / exposed bus hazard' },
];

function generateReceipt(rng, idx) {
  const store = pick(rng, STORES);
  const itemCount = 4 + Math.floor(rng() * 5);
  const chosen = [];
  const used = new Set();
  while (chosen.length < itemCount) {
    const item = pick(rng, RECEIPT_ITEMS);
    if (!used.has(item[0])) {
      used.add(item[0]);
      chosen.push(item);
    }
  }

  const subtotal = chosen.reduce((sum, [, price]) => sum + price, 0);
  const gst = +(subtotal * 0.05).toFixed(2);
  const total = +(subtotal + gst).toFixed(2);
  const angle = ((rng() - 0.5) * 4).toFixed(1);
  const last4 = String(1000 + Math.floor(rng() * 8999));

  const itemLines = chosen
    .map(
      ([name, price], i) =>
        `<text x="115" y="${235 + i * 32}" font-size="18">${escapeXml(name)}</text>` +
        `<text x="485" y="${235 + i * 32}" font-size="18" text-anchor="end">$${price.toFixed(2)}</text>`
    )
    .join('\n');

  const summaryY = 250 + chosen.length * 32;
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="600" height="760" viewBox="0 0 600 760">
  <rect width="600" height="760" fill="#2a2d34"/>
  <g transform="rotate(${angle} 300 380)">
    <rect x="85" y="40" width="430" height="680" rx="4" fill="#f7f6f2" stroke="#d1d5db" stroke-width="2"/>
    <g font-family="Courier New, monospace" fill="#1f2937">
      <text x="300" y="95" font-size="22" font-weight="bold" text-anchor="middle">${escapeXml(store.name)}</text>
      <text x="300" y="122" font-size="15" text-anchor="middle">${escapeXml(store.city)}</text>
      <text x="300" y="144" font-size="15" text-anchor="middle">TEL: ${escapeXml(store.phone)}</text>
      <line x1="115" y1="168" x2="485" y2="168" stroke="#6b7280" stroke-dasharray="6,4"/>
      <text x="115" y="196" font-size="15">ITEMS SOLD: ${chosen.length}</text>
      ${itemLines}
      <line x1="115" y1="${summaryY}" x2="485" y2="${summaryY}" stroke="#6b7280" stroke-dasharray="6,4"/>
      <text x="115" y="${summaryY + 32}" font-size="18">SUBTOTAL</text>
      <text x="485" y="${summaryY + 32}" font-size="18" text-anchor="end">$${subtotal.toFixed(2)}</text>
      <text x="115" y="${summaryY + 60}" font-size="18">GST 5.0%</text>
      <text x="485" y="${summaryY + 60}" font-size="18" text-anchor="end">$${gst.toFixed(2)}</text>
      <text x="115" y="${summaryY + 96}" font-size="22" font-weight="bold">TOTAL</text>
      <text x="485" y="${summaryY + 96}" font-size="22" font-weight="bold" text-anchor="end">$${total.toFixed(2)}</text>
      <text x="115" y="${summaryY + 132}" font-size="15" fill="#4b5563">VISA CREDIT **** ${last4}</text>
    </g>
  </g>
</svg>`;

  const filename = `syn_receipt_${String(idx).padStart(3, '0')}.svg`;
  return {
    filename,
    svg,
    caseEntry: {
      id: `syn_receipt_${idx}`,
      label: `Receipt: ${store.name} ($${total.toFixed(2)})`,
      transcript: '',
      imageFilename: filename,
      expectedFields: {
        store: store.name,
        total: `$${total.toFixed(2)}`,
        itemCount: chosen.length,
      },
    },
  };
}

function generateBusinessCard(rng, idx) {
  const first = pick(rng, FIRST_NAMES);
  const last = pick(rng, LAST_NAMES);
  const fullName = `${first} ${last}`;
  const company = pick(rng, COMPANIES);
  const role = pick(rng, ROLES);
  const domain = company.toLowerCase().replace(/[^a-z0-9]+/g, '') + '.com';
  const email = `${first.toLowerCase()}.${last.toLowerCase()}@${domain}`;
  const phone = `604-555-${String(1000 + Math.floor(rng() * 8999))}`;
  const angle = ((rng() - 0.5) * 4).toFixed(1);
  const accent = pick(rng, ['#0ea5e9', '#10b981', '#6366f1', '#f59e0b', '#ec4899']);

  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="760" height="480" viewBox="0 0 760 480">
  <rect width="760" height="480" fill="#1e293b"/>
  <g transform="rotate(${angle} 380 240)">
    <rect x="65" y="55" width="630" height="370" rx="14" fill="#f8fafc" stroke="#cbd5e1" stroke-width="2"/>
    <rect x="65" y="55" width="16" height="370" rx="4" fill="${accent}"/>
    <g font-family="Arial, Helvetica, sans-serif" fill="#0f172a">
      <text x="115" y="128" font-size="20" font-weight="bold" fill="${accent}">${escapeXml(company.toUpperCase())}</text>
      <text x="115" y="196" font-size="36" font-weight="bold">${escapeXml(fullName)}</text>
      <text x="115" y="232" font-size="20" fill="#475569">${escapeXml(role)}</text>
      <line x1="115" y1="264" x2="640" y2="264" stroke="#e2e8f0" stroke-width="2"/>
      <text x="115" y="308" font-size="20">Email: ${escapeXml(email)}</text>
      <text x="115" y="344" font-size="20">Phone: ${escapeXml(phone)}</text>
      <text x="115" y="380" font-size="16" fill="#64748b">www.${escapeXml(domain)}</text>
    </g>
  </g>
</svg>`;

  const filename = `syn_card_${String(idx).padStart(3, '0')}.svg`;
  return {
    filename,
    svg,
    caseEntry: {
      id: `syn_card_${idx}`,
      label: `Card: ${fullName} (${company})`,
      schemaId: 'twinflow-lead-intake',
      transcript: '',
      imageFilename: filename,
      expectedItemId: 'business_card_ocr',
      expectedFields: { name: fullName, company, email, phone },
    },
  };
}

function generateElectricalPanel(rng, idx) {
  const brand = pick(rng, PANEL_BRANDS);
  const amps = pick(rng, PANEL_AMPS);
  const volts = pick(rng, PANEL_VOLTS);
  const clearance = pick(rng, PANEL_CLEARANCES);
  const panelId = `MDP-${1 + Math.floor(rng() * 9)}`;
  const angle = ((rng() - 0.5) * 3).toFixed(1);

  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="640" height="760" viewBox="0 0 640 760">
  <rect width="640" height="760" fill="#334155"/>
  <g transform="rotate(${angle} 320 380)">
    <rect x="90" y="50" width="460" height="660" rx="10" fill="#94a3b8" stroke="#475569" stroke-width="4"/>
    <rect x="125" y="85" width="390" height="590" rx="4" fill="#64748b" stroke="#334155" stroke-width="2"/>
    <rect x="160" y="120" width="320" height="145" rx="6" fill="#f8fafc" stroke="#1e293b" stroke-width="2"/>
    <g font-family="Arial, Helvetica, sans-serif" fill="#0f172a" text-anchor="middle">
      <text x="320" y="158" font-size="26" font-weight="bold">${escapeXml(brand)} MAIN PANEL</text>
      <text x="320" y="196" font-size="30" font-weight="bold" fill="#b91c1c">${escapeXml(amps)} MAIN BREAKER</text>
      <text x="320" y="232" font-size="18" fill="#334155">${escapeXml(volts)} · PANEL ${escapeXml(panelId)}</text>
    </g>
    <rect x="200" y="300" width="240" height="260" rx="4" fill="#1e293b"/>
    <g fill="#0f172a" stroke="#475569" stroke-width="1.5">
      <rect x="220" y="320" width="90" height="30"/><rect x="330" y="320" width="90" height="30"/>
      <rect x="220" y="360" width="90" height="30"/><rect x="330" y="360" width="90" height="30"/>
      <rect x="220" y="400" width="90" height="30"/><rect x="330" y="400" width="90" height="30"/>
      <rect x="220" y="440" width="90" height="30"/><rect x="330" y="440" width="90" height="30"/>
      <rect x="220" y="480" width="90" height="30"/><rect x="330" y="480" width="90" height="30"/>
    </g>
    <rect x="150" y="590" width="340" height="56" rx="6" fill="${clearance.hazard ? '#fef2f2' : '#ecfdf5'}" stroke="${clearance.hazard ? '#ef4444' : '#10b981'}" stroke-width="2"/>
    <text x="320" y="625" font-family="Arial, sans-serif" font-size="15" font-weight="bold" fill="${clearance.hazard ? '#b91c1c' : '#065f46'}" text-anchor="middle">${escapeXml(clearance.text)}</text>
  </g>
</svg>`;

  const filename = `syn_panel_${String(idx).padStart(3, '0')}.svg`;
  return {
    filename,
    svg,
    caseEntry: {
      id: `syn_panel_${idx}`,
      label: `Panel: ${amps} ${brand} (${panelId})`,
      schemaId: 'twincover-cope',
      transcript: '',
      imageFilename: filename,
      expectedItemId: 'electrical_panel',
      expectedFields: {
        electrical_service: `${amps} ${brand}`,
        hazard: clearance.hazard,
      },
    },
  };
}

function main() {
  const { count, category, seed } = parseArgs(process.argv.slice(2));
  const rng = createRng(seed);
  const outDir = join(rootDir, 'eval-dataset', 'synthetic');
  mkdirSync(outDir, { recursive: true });

  const generators =
    category === 'receipts'
      ? [generateReceipt]
      : category === 'cards'
        ? [generateBusinessCard]
        : category === 'panels'
          ? [generateElectricalPanel]
          : [generateReceipt, generateBusinessCard, generateElectricalPanel];

  const manifest = [];
  for (let i = 1; i <= count; i++) {
    const gen = generators[(i - 1) % generators.length];
    const { filename, svg, caseEntry } = gen(rng, i);
    writeFileSync(join(outDir, filename), svg, 'utf8');
    manifest.push(caseEntry);
  }

  writeFileSync(join(outDir, 'manifest.json'), JSON.stringify(manifest, null, 2), 'utf8');
  console.log(`Generated ${manifest.length} synthetic eval images + manifest in:`);
  console.log(`  ${outDir}`);
  console.log('');
  console.log('Next step in Desktop Studio -> Batch Eval:');
  console.log('  1. Click "Import JSON / CSV" and choose eval-dataset/synthetic/manifest.json');
  console.log('  2. Drag all .svg files from eval-dataset/synthetic/ into the photo dropzone.');
  console.log('  3. Click "Run All"!');
}

main();
