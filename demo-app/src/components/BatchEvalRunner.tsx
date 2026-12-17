import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  FileJson,
  FileSpreadsheet,
  FileText,
  FlaskConical,
  ImagePlus,
  Loader2,
  Play,
  Plus,
  RefreshCw,
  Square,
  Trash2,
  Upload,
} from 'lucide-react';
import {
  createChecklistFromSchema,
  downscaleImageToMaxEdge,
  type ChecklistItemState,
  type DeviceCapability,
  type FieldAppSchema,
  type StepEvaluationResult,
} from '@edge-field-assistant/core';
import { evaluateWithOllama } from '../utils/modelSync';

export interface BatchEvalCase {
  id: string;
  label: string;
  schemaId: string;
  transcript: string;
  imageFile?: File | null;
  imageFilename?: string;
  previewUrl?: string | null;
  expectedItemId?: string;
  status: 'pending' | 'running' | 'parsed' | 'fallback' | 'error';
  result?: StepEvaluationResult;
  error?: string;
  latencyMs?: number;
}

interface BatchEvalRunnerProps {
  schemas: FieldAppSchema[];
  activeSchema: FieldAppSchema;
  capability: DeviceCapability;
  onEvaluateWebGpu: (
    frameBlob: Blob | null,
    transcript: string,
    overrideSchema?: FieldAppSchema,
    overrideChecklist?: ChecklistItemState[],
    signal?: AbortSignal
  ) => Promise<StepEvaluationResult>;
}

type StatusFilter = 'all' | 'parsed' | 'fallback' | 'mismatch' | 'error';

function isAbortError(err: unknown): boolean {
  return Boolean(err && typeof err === 'object' && (err as { name?: string }).name === 'AbortError');
}

function csvEscape(value: unknown): string {
  const s = value === null || value === undefined ? '' : String(value);
  if (/[",\r\n]/.test(s)) {
    return `"${s.replace(/"/g, '""')}"`;
  }
  return s;
}

function parseCsvLine(line: string): string[] {
  const out: string[] = [];
  let cur = '';
  let inQuotes = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (inQuotes) {
      if (ch === '"' && line[i + 1] === '"') {
        cur += '"';
        i++;
      } else if (ch === '"') {
        inQuotes = false;
      } else {
        cur += ch;
      }
    } else if (ch === '"') {
      inQuotes = true;
    } else if (ch === ',') {
      out.push(cur.trim());
      cur = '';
    } else {
      cur += ch;
    }
  }
  out.push(cur.trim());
  return out;
}

function formatExtractedCompact(data: Record<string, unknown> | undefined): string {
  if (!data || Object.keys(data).length === 0) return '';
  return Object.entries(data)
    .map(([k, v]) => `${k}: ${typeof v === 'object' && v !== null ? JSON.stringify(v) : String(v)}`)
    .join(' · ');
}

export const BatchEvalRunner: React.FC<BatchEvalRunnerProps> = ({
  schemas,
  activeSchema,
  capability,
  onEvaluateWebGpu,
}) => {
  const [cases, setCases] = useState<BatchEvalCase[]>([]);
  const [defaultSchemaId, setDefaultSchemaId] = useState<string>(activeSchema.id);
  const [backend, setBackend] = useState<'webgpu' | 'ollama'>('webgpu');
  const [ollamaUrl, setOllamaUrl] = useState('http://localhost:11434');
  const [ollamaModel, setOllamaModel] = useState('gemma3:4b');
  const [bulkTextInput, setBulkTextInput] = useState('');
  const [importError, setImportError] = useState<string | null>(null);
  const [running, setRunning] = useState(false);
  const [runElapsedMs, setRunElapsedMs] = useState(0);
  const [statusFilter, setStatusFilter] = useState<StatusFilter>('all');
  const [expandedRawIds, setExpandedRawIds] = useState<Record<string, boolean>>({});
  const [isDragging, setIsDragging] = useState(false);

  const abortControllerRef = useRef<AbortController | null>(null);
  const stopRequestedRef = useRef(false);
  const casesRef = useRef<BatchEvalCase[]>(cases);
  casesRef.current = cases;

  useEffect(() => {
    setDefaultSchemaId(activeSchema.id);
  }, [activeSchema.id]);

  // Revoke object URLs on unmount
  useEffect(() => {
    return () => {
      abortControllerRef.current?.abort();
      for (const c of casesRef.current) {
        if (c.previewUrl) URL.revokeObjectURL(c.previewUrl);
      }
    };
  }, []);

  // Elapsed batch timer
  useEffect(() => {
    if (!running) return;
    const startedAt = performance.now();
    setRunElapsedMs(0);
    const id = window.setInterval(() => {
      setRunElapsedMs(performance.now() - startedAt);
    }, 200);
    return () => window.clearInterval(id);
  }, [running]);

  const schemaById = useMemo(() => {
    const map = new Map<string, FieldAppSchema>();
    for (const s of schemas) map.set(s.id, s);
    return map;
  }, [schemas]);

  const addImageFiles = (files: FileList | File[]) => {
    setImportError(null);
    const imageFiles = Array.from(files).filter((f) => f.type.startsWith('image/'));
    if (imageFiles.length === 0) {
      setImportError('No image files detected. Select JPG, PNG, or WebP images.');
      return;
    }

    setCases((prev) => {
      const next = [...prev];
      const byFilename = new Map<string, number>();
      next.forEach((c, idx) => {
        if (c.imageFilename && !c.imageFile) {
          byFilename.set(c.imageFilename.toLowerCase(), idx);
        }
      });

      let seq = next.length + 1;
      for (const file of imageFiles) {
        const matchIdx = byFilename.get(file.name.toLowerCase());
        const previewUrl = URL.createObjectURL(file);
        if (matchIdx !== undefined) {
          const existing = next[matchIdx];
          if (existing.previewUrl) URL.revokeObjectURL(existing.previewUrl);
          next[matchIdx] = {
            ...existing,
            imageFile: file,
            previewUrl,
          };
        } else {
          next.push({
            id: `case_${Date.now()}_${seq++}`,
            label: file.name,
            schemaId: defaultSchemaId,
            transcript: '',
            imageFile: file,
            imageFilename: file.name,
            previewUrl,
            status: 'pending',
          });
        }
      }
      return next;
    });
  };

  const handleImportManifest = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setImportError(null);

    try {
      const text = await file.text();
      const imported: BatchEvalCase[] = [];

      if (file.name.toLowerCase().endsWith('.json') || text.trim().startsWith('[')) {
        const parsed = JSON.parse(text) as unknown;
        if (!Array.isArray(parsed)) {
          throw new Error('JSON manifest must be an array of test case objects.');
        }
        parsed.forEach((row, idx) => {
          if (!row || typeof row !== 'object') return;
          const r = row as Record<string, unknown>;
          const transcript = typeof r.transcript === 'string' ? r.transcript : '';
          const imageFilename =
            typeof r.imageFilename === 'string'
              ? r.imageFilename
              : typeof r.image === 'string'
                ? r.image
                : undefined;
          const schemaId =
            typeof r.schemaId === 'string' && schemaById.has(r.schemaId)
              ? r.schemaId
              : defaultSchemaId;
          const expectedItemId =
            typeof r.expectedItemId === 'string' && r.expectedItemId.trim()
              ? r.expectedItemId.trim()
              : undefined;
          const label =
            typeof r.label === 'string' && r.label.trim()
              ? r.label.trim()
              : imageFilename || transcript.slice(0, 42) || `Case ${idx + 1}`;

          imported.push({
            id:
              typeof r.id === 'string' && r.id.trim()
                ? r.id.trim()
                : `manifest_${Date.now()}_${idx + 1}`,
            label,
            schemaId,
            transcript,
            imageFilename,
            expectedItemId,
            status: 'pending',
          });
        });
      } else {
        // CSV: header row with label,schemaId,transcript,expectedItemId,imageFilename
        const lines = text.split(/\r?\n/).filter((l) => l.trim().length > 0);
        if (lines.length < 2) {
          throw new Error('CSV must include a header row and at least one data row.');
        }
        const headers = parseCsvLine(lines[0]).map((h) => h.toLowerCase());
        const col = (name: string) => headers.indexOf(name.toLowerCase());
        const iLabel = col('label');
        const iSchema = col('schemaid');
        const iTranscript = col('transcript');
        const iExpected = col('expecteditemid');
        const iImage = col('imagefilename');

        for (let rIdx = 1; rIdx < lines.length; rIdx++) {
          const cols = parseCsvLine(lines[rIdx]);
          const transcript = iTranscript >= 0 ? cols[iTranscript] || '' : '';
          const imageFilename = iImage >= 0 && cols[iImage] ? cols[iImage] : undefined;
          const rawSchema = iSchema >= 0 ? cols[iSchema] : '';
          const schemaId = rawSchema && schemaById.has(rawSchema) ? rawSchema : defaultSchemaId;
          const expectedItemId = iExpected >= 0 && cols[iExpected] ? cols[iExpected] : undefined;
          const label =
            (iLabel >= 0 && cols[iLabel]) ||
            imageFilename ||
            transcript.slice(0, 42) ||
            `Row ${rIdx}`;

          imported.push({
            id: `csv_${Date.now()}_${rIdx}`,
            label,
            schemaId,
            transcript,
            imageFilename,
            expectedItemId,
            status: 'pending',
          });
        }
      }

      if (imported.length === 0) {
        throw new Error('No valid test cases found in manifest.');
      }

      setCases((prev) => [...prev, ...imported]);
    } catch (err) {
      setImportError(err instanceof Error ? err.message : 'Failed to import manifest');
    }
  };

  const handleAddBulkTextCases = () => {
    setImportError(null);
    const lines = bulkTextInput
      .split(/\r?\n/)
      .map((l) => l.trim())
      .filter(Boolean);
    if (lines.length === 0) {
      setImportError('Paste one or more field notes (one per line) first.');
      return;
    }

    const now = Date.now();
    const added: BatchEvalCase[] = lines.map((line, idx) => ({
      id: `text_${now}_${idx + 1}`,
      label: line.length > 48 ? `${line.slice(0, 48)}…` : line,
      schemaId: defaultSchemaId,
      transcript: line,
      status: 'pending',
    }));

    setCases((prev) => [...prev, ...added]);
    setBulkTextInput('');
  };

  const handleLoadSmokeSuite = () => {
    setImportError(null);
    const pickSchema = (preferred: string) =>
      schemaById.has(preferred) ? preferred : defaultSchemaId;
    const now = Date.now();
    const smokeCases: BatchEvalCase[] = [
      {
        id: `smoke_${now}_1`,
        label: 'Lead contact note (John Smith)',
        schemaId: pickSchema('twinflow-lead-intake'),
        transcript: 'John Smith, Acme Solar, john@acme.com, 555-555-5555, interested in Q3 rollout',
        expectedItemId: 'business_card_ocr',
        status: 'pending',
      },
      {
        id: `smoke_${now}_2`,
        label: 'Lead pain point & volume',
        schemaId: pickSchema('twinflow-lead-intake'),
        transcript: 'Manual paper inspections take 4 hours per site, 250 inspections per month across 12 techs',
        expectedItemId: 'pain_points_volume',
        status: 'pending',
      },
      {
        id: `smoke_${now}_3`,
        label: 'COPE electrical panel 200A',
        schemaId: pickSchema('twincover-cope'),
        transcript: '200A Siemens main electrical panel, clean 36 inch clearance, no double-tapped breakers',
        expectedItemId: 'electrical_panel',
        status: 'pending',
      },
      {
        id: `smoke_${now}_4`,
        label: 'COPE sprinkler riser expired tag',
        schemaId: pickSchema('twincover-cope'),
        transcript: 'Wet pipe fire sprinkler riser inspected 2023, tag is expired by 2 years, slight corrosion on gauge',
        expectedItemId: 'fire_protection',
        status: 'pending',
      },
      {
        id: `smoke_${now}_5`,
        label: 'COPE roof membrane condition',
        schemaId: pickSchema('twincover-cope'),
        transcript: 'Flat TPO membrane roof, approximately 8 years old, minor ponding near north scupper',
        expectedItemId: 'roof_condition',
        status: 'pending',
      },
      {
        id: `smoke_${now}_6`,
        label: 'Voice note meeting action items',
        schemaId: pickSchema('general-voice-notes'),
        transcript: 'Met with Sarah Chen at West Coast Logistics. Action: send revised quote by Friday and schedule site walkthrough next Tuesday.',
        status: 'pending',
      },
    ];
    setCases((prev) => [...prev, ...smokeCases]);
  };

  const handleStopBatch = () => {
    stopRequestedRef.current = true;
    abortControllerRef.current?.abort();
    abortControllerRef.current = null;
  };

  const runBatch = async (onlyFailedOrPending = false) => {
    if (running) return;
    setImportError(null);

    const targetIds = cases
      .filter((c) =>
        onlyFailedOrPending
          ? c.status === 'pending' || c.status === 'error' || c.status === 'fallback'
          : true
      )
      .map((c) => c.id);

    if (targetIds.length === 0) {
      setImportError('No test cases to run. Add photos, paste text notes, or load the smoke suite.');
      return;
    }

    if (backend === 'webgpu' && capability.state !== 'opfs_cached') {
      setImportError(
        'On-Device WebGPU model is not cached in OPFS yet. Download it in the Models tab or switch backend to Local Ollama.'
      );
      return;
    }

    stopRequestedRef.current = false;
    setRunning(true);

    // Reset targeted rows to pending
    const targetSet = new Set(targetIds);
    setCases((prev) =>
      prev.map((c) =>
        targetSet.has(c.id)
          ? { ...c, status: 'pending', result: undefined, error: undefined, latencyMs: undefined }
          : c
      )
    );

    try {
      for (const id of targetIds) {
        if (stopRequestedRef.current) break;

        const currentCase = casesRef.current.find((c) => c.id === id);
        if (!currentCase) continue;

        const schema = schemaById.get(currentCase.schemaId) || activeSchema;
        const freshChecklist = createChecklistFromSchema(schema);
        const controller = new AbortController();
        abortControllerRef.current = controller;

        setCases((prev) =>
          prev.map((c) => (c.id === id ? { ...c, status: 'running', error: undefined } : c))
        );

        const caseStarted = performance.now();
        try {
          let frameBlob: Blob | null = null;
          if (currentCase.imageFile) {
            frameBlob = await downscaleImageToMaxEdge(currentCase.imageFile, 768);
          }
          if (controller.signal.aborted || stopRequestedRef.current) {
            setCases((prev) =>
              prev.map((c) => (c.id === id ? { ...c, status: 'pending' } : c))
            );
            break;
          }

          const result =
            backend === 'ollama'
              ? await evaluateWithOllama({
                  baseUrl: ollamaUrl,
                  modelName: ollamaModel,
                  schema,
                  checklist: freshChecklist,
                  transcript: currentCase.transcript,
                  imageBlob: frameBlob,
                })
              : await onEvaluateWebGpu(
                  frameBlob,
                  currentCase.transcript,
                  schema,
                  freshChecklist,
                  controller.signal
                );

          const latencyMs = Math.round(result.latencyMs || performance.now() - caseStarted);
          const nextStatus: BatchEvalCase['status'] = result.parse_fallback ? 'fallback' : 'parsed';

          setCases((prev) =>
            prev.map((c) =>
              c.id === id ? { ...c, status: nextStatus, result, latencyMs, error: undefined } : c
            )
          );
        } catch (err) {
          if (stopRequestedRef.current || isAbortError(err)) {
            setCases((prev) =>
              prev.map((c) => (c.id === id ? { ...c, status: 'pending' } : c))
            );
            break;
          }
          const msg = err instanceof Error ? err.message : 'Evaluation failed';
          const latencyMs = Math.round(performance.now() - caseStarted);
          setCases((prev) =>
            prev.map((c) =>
              c.id === id ? { ...c, status: 'error', error: msg, latencyMs } : c
            )
          );
        } finally {
          if (abortControllerRef.current === controller) {
            abortControllerRef.current = null;
          }
        }
      }
    } finally {
      abortControllerRef.current = null;
      setRunning(false);
    }
  };

  const handleClearQueue = () => {
    if (running) return;
    for (const c of cases) {
      if (c.previewUrl) URL.revokeObjectURL(c.previewUrl);
    }
    setCases([]);
    setExpandedRawIds({});
    setImportError(null);
  };

  const handleRemoveCase = (id: string) => {
    if (running) return;
    setCases((prev) => {
      const target = prev.find((c) => c.id === id);
      if (target?.previewUrl) URL.revokeObjectURL(target.previewUrl);
      return prev.filter((c) => c.id !== id);
    });
  };

  const stats = useMemo(() => {
    const total = cases.length;
    const completed = cases.filter(
      (c) => c.status === 'parsed' || c.status === 'fallback' || c.status === 'error'
    ).length;
    const parsed = cases.filter((c) => c.status === 'parsed').length;
    const fallback = cases.filter((c) => c.status === 'fallback').length;
    const errors = cases.filter((c) => c.status === 'error').length;
    const withExpected = cases.filter((c) => Boolean(c.expectedItemId) && c.result);
    const matchedExpected = withExpected.filter(
      (c) => c.result?.checklist_item_id === c.expectedItemId
    ).length;
    const mismatches = withExpected.length - matchedExpected;
    const latencies = cases
      .map((c) => c.latencyMs)
      .filter((ms): ms is number => typeof ms === 'number' && ms > 0);
    const avgLatencyMs =
      latencies.length > 0
        ? Math.round(latencies.reduce((a, b) => a + b, 0) / latencies.length)
        : 0;

    return {
      total,
      completed,
      parsed,
      fallback,
      errors,
      withExpectedCount: withExpected.length,
      matchedExpected,
      mismatches,
      avgLatencyMs,
      progressPct: total > 0 ? Math.round((completed / total) * 100) : 0,
    };
  }, [cases]);

  const filteredCases = useMemo(() => {
    return cases.filter((c) => {
      if (statusFilter === 'all') return true;
      if (statusFilter === 'parsed') return c.status === 'parsed';
      if (statusFilter === 'fallback') return c.status === 'fallback';
      if (statusFilter === 'error') return c.status === 'error';
      if (statusFilter === 'mismatch') {
        return Boolean(
          c.expectedItemId && c.result && c.result.checklist_item_id !== c.expectedItemId
        );
      }
      return true;
    });
  }, [cases, statusFilter]);

  const exportJsonReport = () => {
    const payload = {
      exportedAt: new Date().toISOString(),
      backend,
      summary: stats,
      results: cases.map((c) => ({
        id: c.id,
        label: c.label,
        schemaId: c.schemaId,
        imageFilename: c.imageFilename || null,
        transcript: c.transcript,
        expectedItemId: c.expectedItemId || null,
        status: c.status,
        latencyMs: c.latencyMs ?? null,
        matchedItemId: c.result?.checklist_item_id ?? null,
        stepMatched:
          c.expectedItemId && c.result
            ? c.result.checklist_item_id === c.expectedItemId
            : null,
        detectedItem: c.result?.detected_item ?? null,
        extractedData: c.result?.extracted_data ?? null,
        redFlags: c.result?.red_flags ?? null,
        parseFallback: Boolean(c.result?.parse_fallback),
        engine: c.result?.engine ?? null,
        rawText: c.result?.raw_text ?? null,
        error: c.error ?? null,
      })),
    };
    const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `twinrover-batch-eval-${Date.now()}.json`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const exportCsvReport = () => {
    const header = [
      'id',
      'label',
      'schemaId',
      'imageFilename',
      'transcript',
      'expectedItemId',
      'matchedItemId',
      'stepMatched',
      'status',
      'latencyMs',
      'detectedItem',
      'extractedData',
      'engine',
      'error',
      'rawText',
    ];
    const rows = cases.map((c) => [
      c.id,
      c.label,
      c.schemaId,
      c.imageFilename || '',
      c.transcript,
      c.expectedItemId || '',
      c.result?.checklist_item_id || '',
      c.expectedItemId && c.result
        ? String(c.result.checklist_item_id === c.expectedItemId)
        : '',
      c.status,
      c.latencyMs ?? '',
      c.result?.detected_item || '',
      c.result?.extracted_data ? JSON.stringify(c.result.extracted_data) : '',
      c.result?.engine || '',
      c.error || '',
      c.result?.raw_text || '',
    ]);
    const csv = [header, ...rows].map((r) => r.map(csvEscape).join(',')).join('\n');
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `twinrover-batch-eval-${Date.now()}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  };

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
      {/* Top Controls & Queue Builder */}
      <div className="card" style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
        <div
          style={{
            display: 'flex',
            justifyContent: 'space-between',
            alignItems: 'flex-start',
            flexWrap: 'wrap',
            gap: 12,
          }}
        >
          <div>
            <div style={{ fontSize: 16, fontWeight: 700, display: 'flex', alignItems: 'center', gap: 8 }}>
              <FlaskConical size={17} style={{ color: '#38bdf8' }} />
              Batch Evaluation Runner
            </div>
            <div style={{ fontSize: 12, color: 'var(--text-muted)', marginTop: 2 }}>
              Queue dozens or hundreds of photos and text notes, run them unattended through the live
              TwinRover WebGPU or Ollama pipeline, and export a CSV/JSON accuracy report.
            </div>
          </div>

          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
            <button
              type="button"
              className="btn"
              onClick={handleLoadSmokeSuite}
              disabled={running}
              title="Load 6 built-in test cases across COPE, Lead Intake, and Voice Notes"
            >
              <Plus size={14} /> Load 6 Smoke Cases
            </button>
            <label
              className="btn"
              style={{
                cursor: running ? 'not-allowed' : 'pointer',
                opacity: running ? 0.5 : 1,
                pointerEvents: running ? 'none' : 'auto',
              }}
              title="Import a JSON array or CSV manifest (label,schemaId,transcript,expectedItemId,imageFilename)"
            >
              <Upload size={14} /> Import JSON / CSV
              <input
                type="file"
                accept=".json,.csv,application/json,text/csv"
                style={{ display: 'none' }}
                disabled={running}
                onChange={(e) => void handleImportManifest(e)}
              />
            </label>
            <button
              type="button"
              className="btn btn-danger"
              onClick={handleClearQueue}
              disabled={running || cases.length === 0}
            >
              <Trash2 size={14} /> Clear Queue
            </button>
          </div>
        </div>

        {/* Backend & Default Schema Bar */}
        <div
          style={{
            display: 'grid',
            gridTemplateColumns: 'repeat(auto-fit, minmax(210px, 1fr))',
            gap: 10,
            padding: 12,
            borderRadius: 10,
            background: 'rgba(15, 23, 42, 0.55)',
            border: '1px solid var(--border)',
          }}
        >
          <div>
            <label style={{ fontSize: 11, color: 'var(--text-muted)', display: 'block', marginBottom: 4 }}>
              Default Schema (for newly added photos / text)
            </label>
            <select
              className="select"
              style={{ fontSize: 12, padding: '7px 10px' }}
              value={defaultSchemaId}
              onChange={(e) => setDefaultSchemaId(e.target.value)}
              disabled={running}
            >
              {schemas.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.name} ({s.items.length} steps)
                </option>
              ))}
            </select>
          </div>

          <div>
            <label style={{ fontSize: 11, color: 'var(--text-muted)', display: 'block', marginBottom: 4 }}>
              Inference Engine
            </label>
            <select
              className="select"
              style={{ fontSize: 12, padding: '7px 10px' }}
              value={backend}
              onChange={(e) => setBackend(e.target.value as 'webgpu' | 'ollama')}
              disabled={running}
            >
              <option value="webgpu">
                On-Device WebGPU OPFS ({capability.state === 'opfs_cached' ? 'Ready' : 'Not Cached'})
              </option>
              <option value="ollama">Local Ollama HTTP</option>
            </select>
          </div>

          {backend === 'ollama' && (
            <>
              <div>
                <label style={{ fontSize: 11, color: 'var(--text-muted)', display: 'block', marginBottom: 4 }}>
                  Ollama URL
                </label>
                <input
                  className="input"
                  style={{ fontSize: 12, padding: '7px 10px' }}
                  value={ollamaUrl}
                  onChange={(e) => setOllamaUrl(e.target.value)}
                  disabled={running}
                />
              </div>
              <div>
                <label style={{ fontSize: 11, color: 'var(--text-muted)', display: 'block', marginBottom: 4 }}>
                  Ollama Model
                </label>
                <input
                  className="input"
                  style={{ fontSize: 12, padding: '7px 10px' }}
                  value={ollamaModel}
                  onChange={(e) => setOllamaModel(e.target.value)}
                  disabled={running}
                />
              </div>
            </>
          )}
        </div>

        {/* Two Input Zones: Multi-Photo Dropzone + Bulk Text Paste */}
        <div className="grid-2" style={{ gap: 12 }}>
          <div
            onDragOver={(e) => {
              e.preventDefault();
              if (!running) setIsDragging(true);
            }}
            onDragLeave={() => setIsDragging(false)}
            onDrop={(e) => {
              e.preventDefault();
              setIsDragging(false);
              if (!running && e.dataTransfer.files.length > 0) {
                addImageFiles(e.dataTransfer.files);
              }
            }}
            style={{
              border: `1.5px dashed ${isDragging ? '#38bdf8' : 'var(--border)'}`,
              background: isDragging ? 'rgba(14, 165, 233, 0.08)' : 'rgba(6, 10, 18, 0.45)',
              borderRadius: 12,
              padding: 16,
              display: 'flex',
              flexDirection: 'column',
              alignItems: 'center',
              justifyContent: 'center',
              gap: 8,
              textAlign: 'center',
              minHeight: 120,
            }}
          >
            <ImagePlus size={22} style={{ color: '#38bdf8' }} />
            <div style={{ fontSize: 13, fontWeight: 600 }}>
              Drop multiple photos here (or click to select)
            </div>
            <div style={{ fontSize: 11, color: 'var(--text-muted)' }}>
              Matches filenames against imported JSON/CSV manifests automatically
            </div>
            <label
              className="btn btn-primary"
              style={{
                padding: '7px 12px',
                fontSize: 12,
                cursor: running ? 'not-allowed' : 'pointer',
                opacity: running ? 0.5 : 1,
                pointerEvents: running ? 'none' : 'auto',
              }}
            >
              Select Photos
              <input
                type="file"
                accept="image/*"
                multiple
                style={{ display: 'none' }}
                disabled={running}
                onChange={(e) => {
                  if (e.target.files) addImageFiles(e.target.files);
                  e.target.value = '';
                }}
              />
            </label>
          </div>

          <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
            <textarea
              className="textarea"
              style={{ minHeight: 84, fontSize: 12 }}
              placeholder="Paste text-only test notes (one test case per line)..."
              value={bulkTextInput}
              onChange={(e) => setBulkTextInput(e.target.value)}
              disabled={running}
            />
            <div style={{ display: 'flex', justifyContent: 'flex-end' }}>
              <button
                type="button"
                className="btn"
                style={{ fontSize: 12 }}
                onClick={handleAddBulkTextCases}
                disabled={running || !bulkTextInput.trim()}
              >
                <Plus size={14} /> Add Text Cases
              </button>
            </div>
          </div>
        </div>

        {importError && (
          <div
            role="alert"
            style={{
              display: 'flex',
              alignItems: 'center',
              gap: 8,
              padding: '9px 12px',
              borderRadius: 10,
              border: '1px solid rgba(239, 68, 68, 0.45)',
              background: 'rgba(239, 68, 68, 0.12)',
              color: '#fecaca',
              fontSize: 12,
            }}
          >
            <AlertCircle size={15} style={{ flexShrink: 0, color: '#f87171' }} />
            <span style={{ flex: 1 }}>{importError}</span>
          </div>
        )}

        {/* Run Bar & KPI Summary */}
        <div
          style={{
            display: 'flex',
            flexWrap: 'wrap',
            alignItems: 'center',
            justifyContent: 'space-between',
            gap: 10,
            paddingTop: 4,
          }}
        >
          <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 8 }}>
            {!running ? (
              <>
                <button
                  type="button"
                  className="btn btn-success"
                  onClick={() => void runBatch(false)}
                  disabled={cases.length === 0}
                >
                  <Play size={14} /> Run All ({cases.length})
                </button>
                {stats.completed > 0 && stats.completed < stats.total + stats.errors + stats.fallback && (
                  <button
                    type="button"
                    className="btn"
                    onClick={() => void runBatch(true)}
                  >
                    <RefreshCw size={14} /> Run Pending / Failed
                  </button>
                )}
              </>
            ) : (
              <button
                type="button"
                className="btn btn-danger"
                onClick={handleStopBatch}
              >
                <Square size={14} /> Stop Batch
              </button>
            )}

            <button
              type="button"
              className="btn"
              onClick={exportCsvReport}
              disabled={cases.length === 0}
            >
              <FileSpreadsheet size={14} /> Export CSV
            </button>
            <button
              type="button"
              className="btn"
              onClick={exportJsonReport}
              disabled={cases.length === 0}
            >
              <FileJson size={14} /> Export JSON
            </button>
          </div>

          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8, fontSize: 12 }}>
            <span className="pill">
              Progress: {stats.completed}/{stats.total} ({stats.progressPct}%)
            </span>
            <span className="pill pill-green">Parsed: {stats.parsed}</span>
            {stats.fallback > 0 && (
              <span className="pill pill-amber">Fallback: {stats.fallback}</span>
            )}
            {stats.errors > 0 && (
              <span className="pill pill-red">Errors: {stats.errors}</span>
            )}
            {stats.withExpectedCount > 0 && (
              <span className="pill">
                Step Accuracy: {stats.matchedExpected}/{stats.withExpectedCount} (
                {Math.round((stats.matchedExpected / stats.withExpectedCount) * 100)}%)
              </span>
            )}
            {stats.avgLatencyMs > 0 && (
              <span className="pill">Avg: {(stats.avgLatencyMs / 1000).toFixed(1)}s</span>
            )}
            {running && (
              <span className="pill" style={{ color: '#7dd3fc' }}>
                <Loader2 size={12} style={{ animation: 'spin 1s linear infinite' }} />
                {(runElapsedMs / 1000).toFixed(1)}s
              </span>
            )}
          </div>
        </div>

        {cases.length > 0 && (
          <div className="progress-bar-track">
            <div className="progress-bar-fill" style={{ width: `${stats.progressPct}%` }} />
          </div>
        )}
      </div>

      {/* Results Table */}
      {cases.length > 0 && (
        <div className="card" style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
          <div
            style={{
              display: 'flex',
              justifyContent: 'space-between',
              alignItems: 'center',
              flexWrap: 'wrap',
              gap: 8,
            }}
          >
            <strong style={{ fontSize: 14 }}>
              Queue & Results ({filteredCases.length}/{cases.length})
            </strong>
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
              {(
                [
                  ['all', `All (${cases.length})`],
                  ['parsed', `Parsed (${stats.parsed})`],
                  ['fallback', `Fallback (${stats.fallback})`],
                  ['mismatch', `Mismatch (${stats.mismatches})`],
                  ['error', `Error (${stats.errors})`],
                ] as Array<[StatusFilter, string]>
              ).map(([key, label]) => (
                <button
                  key={key}
                  type="button"
                  className={statusFilter === key ? 'btn btn-primary' : 'btn'}
                  style={{ padding: '4px 10px', fontSize: 11 }}
                  onClick={() => setStatusFilter(key)}
                >
                  {label}
                </button>
              ))}
            </div>
          </div>

          <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
            {filteredCases.map((c, idx) => {
              const stepMismatch = Boolean(
                c.expectedItemId && c.result && c.result.checklist_item_id !== c.expectedItemId
              );
              const isRawOpen = Boolean(expandedRawIds[c.id]);
              const extractedSummary = formatExtractedCompact(c.result?.extracted_data);

              return (
                <div
                  key={c.id}
                  style={{
                    padding: '10px 12px',
                    borderRadius: 10,
                    border: '1px solid var(--border)',
                    background: 'rgba(15, 23, 42, 0.55)',
                    display: 'flex',
                    flexDirection: 'column',
                    gap: 8,
                  }}
                >
                  <div
                    style={{
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'space-between',
                      gap: 10,
                      flexWrap: 'wrap',
                    }}
                  >
                    <div style={{ display: 'flex', alignItems: 'center', gap: 10, minWidth: 0, flex: 1 }}>
                      <span style={{ fontSize: 11, color: 'var(--text-muted)', width: 24 }}>
                        #{idx + 1}
                      </span>
                      {c.previewUrl && (
                        <img
                          src={c.previewUrl}
                          alt={c.label}
                          style={{
                            width: 36,
                            height: 36,
                            objectFit: 'cover',
                            borderRadius: 6,
                            border: '1px solid var(--border)',
                            flexShrink: 0,
                          }}
                        />
                      )}
                      <div style={{ minWidth: 0, flex: 1 }}>
                        <div style={{ fontSize: 13, fontWeight: 600, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                          {c.label}
                        </div>
                        <div style={{ fontSize: 11, color: 'var(--text-muted)' }}>
                          {schemaById.get(c.schemaId)?.name || c.schemaId}
                          {c.expectedItemId ? ` · expected: ${c.expectedItemId}` : ''}
                          {c.imageFilename && !c.imageFile ? ' · (missing image file — drop image above)' : ''}
                        </div>
                      </div>
                    </div>

                    <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexShrink: 0 }}>
                      {c.status === 'pending' && <span className="pill">Queued</span>}
                      {c.status === 'running' && (
                        <span className="pill" style={{ color: '#7dd3fc' }}>
                          <Loader2 size={12} style={{ animation: 'spin 1s linear infinite' }} />
                          Running...
                        </span>
                      )}
                      {c.status === 'parsed' && !stepMismatch && (
                        <span className="pill pill-green">
                          <CheckCircle2 size={12} /> Parsed
                        </span>
                      )}
                      {c.status === 'parsed' && stepMismatch && (
                        <span className="pill pill-amber">Step Mismatch</span>
                      )}
                      {c.status === 'fallback' && (
                        <span className="pill pill-amber">
                          <FileText size={12} /> Fallback
                        </span>
                      )}
                      {c.status === 'error' && (
                        <span className="pill pill-red">
                          <AlertCircle size={12} /> Error
                        </span>
                      )}

                      {typeof c.latencyMs === 'number' && (
                        <span style={{ fontSize: 11, color: 'var(--text-muted)', fontVariantNumeric: 'tabular-nums' }}>
                          {(c.latencyMs / 1000).toFixed(1)}s
                        </span>
                      )}

                      {c.result?.raw_text && (
                        <button
                          type="button"
                          className="btn btn-ghost"
                          style={{ padding: '3px 7px', fontSize: 11 }}
                          onClick={() =>
                            setExpandedRawIds((prev) => ({ ...prev, [c.id]: !prev[c.id] }))
                          }
                        >
                          {isRawOpen ? <ChevronUp size={12} /> : <ChevronDown size={12} />}
                          Raw
                        </button>
                      )}

                      <button
                        type="button"
                        className="btn btn-ghost"
                        style={{ padding: '4px 6px' }}
                        onClick={() => handleRemoveCase(c.id)}
                        disabled={running}
                        title="Remove case"
                      >
                        <Trash2 size={13} />
                      </button>
                    </div>
                  </div>

                  {c.result && (
                    <div style={{ fontSize: 12, color: 'var(--text-muted)', paddingLeft: 34 }}>
                      <strong style={{ color: 'var(--text)' }}>
                        {c.result.checklist_item_id || '(unmatched)'}
                      </strong>
                      {extractedSummary ? ` — ${extractedSummary}` : ` — ${c.result.spoken_feedback}`}
                    </div>
                  )}

                  {c.error && (
                    <div style={{ fontSize: 12, color: '#fca5a5', paddingLeft: 34 }}>{c.error}</div>
                  )}

                  {isRawOpen && c.result?.raw_text && (
                    <pre
                      style={{
                        margin: '0 0 0 34px',
                        padding: '8px 10px',
                        borderRadius: 8,
                        background: 'rgba(6, 10, 18, 0.75)',
                        border: '1px solid var(--border)',
                        color: 'var(--text)',
                        fontSize: 11,
                        lineHeight: 1.45,
                        whiteSpace: 'pre-wrap',
                        wordBreak: 'break-word',
                        maxHeight: 180,
                        overflowY: 'auto',
                      }}
                    >
                      {c.result.raw_text}
                    </pre>
                  )}
                </div>
              );
            })}
          </div>
        </div>
      )}
    </div>
  );
};
