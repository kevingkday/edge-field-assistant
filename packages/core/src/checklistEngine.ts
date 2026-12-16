import { parseModelJson } from './parseModelJson.js';
import type {
  ChecklistItemState,
  FieldAppSchema,
  InferenceBackend,
  StepEvaluationResult,
} from './types.js';

/**
 * Initializes a fresh checklist state array from any FieldAppSchema.
 */
export function createChecklistFromSchema(schema: FieldAppSchema): ChecklistItemState[] {
  return (schema.items || []).map((item) => ({
    ...item,
    completed: false,
  }));
}

/**
 * Builds a stateless, single-turn prompt containing only the schema persona,
 * compact checklist state, and current spoken/typed note.
 * Historical raw images are never retained in context.
 */
export function buildStatelessTurnPrompt(
  schema: FieldAppSchema,
  checklist: ChecklistItemState[],
  transcript: string,
  hasImage = true
): string {
  const items = checklist || [];
  const nextUncompleted =
    items.find((c) => !c.completed)?.label || 'All items complete';
  const flagLabel = schema.flagLabel || 'Red Flags';
  const noteText = transcript.trim();

  // Render checklist as compact plain-text lines (not a raw JSON array) so small 2B
  // models do not echo schema metadata (`fieldSpecs`, `extractKeys`, `category`)
  // and mobile WebGPU prefill stays fast.
  const checklistLines = items
    .map((item) => {
      const fields =
        item.fieldSpecs && item.fieldSpecs.length > 0
          ? item.fieldSpecs
              .map((spec) =>
                spec.enumValues && spec.enumValues.length > 0
                  ? `${spec.key}(${spec.enumValues.join('|')})`
                  : spec.type === 'integer'
                    ? `${spec.key}(int)`
                    : spec.key
              )
              .join(', ')
          : (item.extractKeys || []).join(', ');
      const status = item.completed ? 'done' : 'todo';
      return `- ${item.id}: ${item.label}${fields ? ` [fields: ${fields}]` : ''} (${status})`;
    })
    .join('\n');

  const inputGuidance = hasImage
    ? 'Analyze the attached photo and operator note against the Checklist Steps.'
    : 'No photo is attached. Extract structured fields directly from the Operator Note against the Checklist Steps.';

  return `Role: ${schema.persona} for "${schema.name}".
${inputGuidance}

Checklist Steps:
${checklistLines}

Operator Note:
"${noteText || 'No spoken note — analyze the attached photo.'}"

Return ONLY one raw JSON object (no markdown, no explanation).
Match checklist_item_id to one id from Checklist Steps (or null if none matches). If that step is already (done), set already_completed=true.
Put extracted key-value pairs in extracted_data using the matched step's fields. Put any ${flagLabel.toLowerCase()} in red_flags.

JSON format:
{"detected_item":"short title","checklist_item_id":"id_or_null","already_completed":false,"extracted_data":{},"red_flags":[],"spoken_feedback":"one short sentence","next_recommended_item":"${nextUncompleted}"}`;
}

/**
 * Parses a JSON object from raw LLM text output, stripping optional markdown fences
 * and repairing common small-model JSON formatting quirks.
 */
export function extractJsonObject(rawText: string): Record<string, unknown> {
  const parsed = parseModelJson(rawText);
  if (!parsed.ok) {
    throw new Error(parsed.error);
  }
  return parsed.data;
}

/**
 * Builds a non-crashing fallback StepEvaluationResult when model output cannot be parsed
 * into structured checklist JSON, preserving the raw extracted text for display.
 */
export function createRawTextFallbackResult(
  rawText: string,
  checklist: ChecklistItemState[],
  engineLabel: string,
  backend: InferenceBackend,
  latencyMs: number
): StepEvaluationResult {
  const remaining = checklist.filter((c) => !c.completed);
  const fallbackNext = remaining[0]?.label || 'All checklist items complete — ready to export!';
  const cleanedRaw = String(rawText || '').trim();

  return {
    detected_item: 'Unstructured Text Output',
    checklist_item_id: null,
    already_completed: false,
    extracted_data: {},
    red_flags: [],
    spoken_feedback:
      'Extracted raw text output, but structured checklist fields could not be parsed. Review the raw text below.',
    next_recommended_item: fallbackNext,
    engine: engineLabel,
    backend,
    latencyMs: Math.max(0, Math.round(latencyMs)),
    raw_text: cleanedRaw || '(Model returned empty text)',
    parse_fallback: true,
  };
}

const STRUCTURED_STEP_KEYS = [
  'detected_item',
  'checklist_item_id',
  'extracted_data',
  'red_flags',
  'spoken_feedback',
  'next_recommended_item',
];

const TEXT_WRAPPER_KEYS = ['text', 'response', 'output', 'content', 'raw', 'message'];

/**
 * Parses and normalizes either raw model text or a remote response payload into a
 * StepEvaluationResult. Never throws on malformed JSON — falls back cleanly to a
 * raw-text result card when parsing fails.
 */
export function parseAndNormalizeStepResponse(
  rawResponse: string | Record<string, unknown>,
  checklist: ChecklistItemState[],
  engineLabel: string,
  backend: InferenceBackend,
  latencyMs: number
): StepEvaluationResult {
  if (typeof rawResponse === 'string') {
    const parsed = parseModelJson(rawResponse);
    if (parsed.ok && Object.keys(parsed.data).length > 0) {
      const normalized = normalizeStepResult(
        parsed.data,
        checklist,
        engineLabel,
        backend,
        latencyMs
      );
      const hasMeaningfulContent =
        Boolean(normalized.checklist_item_id) ||
        Object.keys(normalized.extracted_data).length > 0 ||
        normalized.red_flags.length > 0 ||
        (typeof parsed.data.detected_item === 'string' && parsed.data.detected_item.trim().length > 0) ||
        (typeof parsed.data.spoken_feedback === 'string' && parsed.data.spoken_feedback.trim().length > 0);

      if (hasMeaningfulContent) {
        return {
          ...normalized,
          raw_text: parsed.rawText,
        };
      }
    }
    return createRawTextFallbackResult(parsed.rawText, checklist, engineLabel, backend, latencyMs);
  }

  const hasStructuredKey = STRUCTURED_STEP_KEYS.some((key) => key in rawResponse);
  if (hasStructuredKey) {
    return normalizeStepResult(rawResponse, checklist, engineLabel, backend, latencyMs);
  }

  for (const key of TEXT_WRAPPER_KEYS) {
    const inner = rawResponse[key];
    if (typeof inner === 'string' && inner.trim()) {
      const parsedInner = parseModelJson(inner);
      if (parsedInner.ok) {
        return normalizeStepResult(parsedInner.data, checklist, engineLabel, backend, latencyMs);
      }
      return createRawTextFallbackResult(
        parsedInner.rawText,
        checklist,
        engineLabel,
        backend,
        latencyMs
      );
    }
  }

  if (Object.keys(rawResponse).length > 0) {
    return normalizeStepResult(rawResponse, checklist, engineLabel, backend, latencyMs);
  }

  return createRawTextFallbackResult(
    JSON.stringify(rawResponse, null, 2),
    checklist,
    engineLabel,
    backend,
    latencyMs
  );
}

const RESERVED_STEP_KEYS = new Set([
  'detected_item',
  'checklist_item_id',
  'already_completed',
  'extracted_data',
  'red_flags',
  'spoken_feedback',
  'next_recommended_item',
  'engine',
]);

/**
 * Normalizes a raw parsed model object into a strictly typed StepEvaluationResult.
 */
export function normalizeStepResult(
  rawParsed: Record<string, unknown>,
  checklist: ChecklistItemState[],
  engineLabel: string,
  backend: InferenceBackend,
  latencyMs: number
): StepEvaluationResult {
  // Unwrap single-key wrapper objects (e.g. `{"-1033203535": {"name": "John", ...}}`
  // or `{"result": {...}}`) when the outer object has no recognized step keys.
  let parsed: Record<string, unknown> = rawParsed;
  const outerKeys = Object.keys(parsed);
  if (
    outerKeys.length === 1 &&
    !RESERVED_STEP_KEYS.has(outerKeys[0].trim()) &&
    parsed[outerKeys[0]] &&
    typeof parsed[outerKeys[0]] === 'object' &&
    !Array.isArray(parsed[outerKeys[0]])
  ) {
    parsed = parsed[outerKeys[0]] as Record<string, unknown>;
  }

  const isMeaningfulValue = (v: unknown): boolean => {
    if (v === null || v === undefined) return false;
    if (typeof v === 'string') {
      const t = v.trim();
      return t.length > 0 && !/^(n\/a|none|null|unknown)$/i.test(t);
    }
    return true;
  };

  const normalizeKeyMap = (obj: Record<string, unknown>): Record<string, unknown> => {
    const cleaned: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(obj)) {
      const trimmedKey = k.trim();
      if (trimmedKey && isMeaningfulValue(v)) {
        cleaned[trimmedKey] = v;
      }
    }
    return cleaned;
  };

  const scoreAgainstChecklist = (
    data: Record<string, unknown>
  ): { itemId: string | null; score: number } => {
    const keys = new Set(Object.keys(data).map((k) => k.toLowerCase()));
    if (keys.size === 0) return { itemId: null, score: 0 };
    let bestId: string | null = null;
    let bestScore = 0;
    for (const item of checklist) {
      const itemKeys = (item.extractKeys || []).map((k) => k.toLowerCase());
      const score = itemKeys.filter((k) => keys.has(k)).length;
      if (score > bestScore) {
        bestScore = score;
        bestId = item.id;
      }
    }
    return { itemId: bestId, score: bestScore };
  };

  let extractedData: Record<string, unknown> =
    parsed.extracted_data &&
    typeof parsed.extracted_data === 'object' &&
    !Array.isArray(parsed.extracted_data)
      ? normalizeKeyMap(parsed.extracted_data as Record<string, unknown>)
      : {};

  // If the model returned flat fields (e.g. {"name":"John","company":"Acme"})
  // without wrapping them in extracted_data, hoist those non-reserved keys.
  if (Object.keys(extractedData).length === 0) {
    for (const [k, v] of Object.entries(parsed)) {
      const trimmedKey = k.trim();
      if (trimmedKey && !RESERVED_STEP_KEYS.has(trimmedKey) && isMeaningfulValue(v)) {
        extractedData[trimmedKey] = v;
      }
    }
  }

  let matchedId =
    typeof parsed.checklist_item_id === 'string' && parsed.checklist_item_id.trim()
      ? parsed.checklist_item_id.trim()
      : null;

  // If top-level keys didn't match any checklist extractKeys, scan nested objects
  // (e.g. mobile WebGPU outputs like `{"1.1.1.1": {"name": "John", ...}, "2.2.2.2": ...}`)
  // and hoist the nested object with the strongest extractKeys match.
  const topMatch = scoreAgainstChecklist(extractedData);
  if (topMatch.score === 0) {
    let bestNestedData: Record<string, unknown> | null = null;
    let bestNestedId: string | null = null;
    let bestNestedScore = 0;

    const inspectNested = (obj: Record<string, unknown>, depth: number) => {
      if (depth > 2) return;
      for (const val of Object.values(obj)) {
        if (val && typeof val === 'object' && !Array.isArray(val)) {
          const cleanedNested = normalizeKeyMap(val as Record<string, unknown>);
          const match = scoreAgainstChecklist(cleanedNested);
          if (match.score > bestNestedScore) {
            bestNestedScore = match.score;
            bestNestedId = match.itemId;
            bestNestedData = cleanedNested;
          }
          inspectNested(val as Record<string, unknown>, depth + 1);
        }
      }
    };

    inspectNested(parsed, 1);
    if (bestNestedData && bestNestedScore > 0) {
      extractedData = bestNestedData;
      if (!matchedId || !checklist.some((c) => c.id === matchedId)) {
        matchedId = bestNestedId;
      }
    }
  }

  // If checklist_item_id is missing or didn't match an item ID, infer it from extractKeys overlap
  if (!matchedId || !checklist.some((c) => c.id === matchedId)) {
    const inferred = scoreAgainstChecklist(extractedData);
    if (inferred.itemId) {
      matchedId = inferred.itemId;
    }
  }

  const matchedItem = checklist.find((c) => c.id === matchedId);
  const alreadyDone = Boolean(parsed.already_completed || matchedItem?.completed);
  const remaining = checklist.filter((c) => !c.completed && c.id !== matchedId);
  const fallbackNext = remaining[0]?.label || 'All checklist items complete — ready to export!';

  const detectedItem =
    typeof parsed.detected_item === 'string' && parsed.detected_item.trim()
      ? parsed.detected_item.trim()
      : matchedItem?.label || 'Field Observation';

  const redFlags = Array.isArray(parsed.red_flags)
    ? parsed.red_flags.map((f) => String(f)).filter(Boolean)
    : [];

  const spokenFeedback =
    typeof parsed.spoken_feedback === 'string' && parsed.spoken_feedback.trim()
      ? parsed.spoken_feedback.trim()
      : alreadyDone
        ? `You already captured ${detectedItem} — next up is ${fallbackNext}.`
        : `Captured ${detectedItem}. Next up: ${fallbackNext}.`;

  const nextRecommended =
    typeof parsed.next_recommended_item === 'string' && parsed.next_recommended_item.trim()
      ? parsed.next_recommended_item.trim()
      : fallbackNext;

  return {
    detected_item: detectedItem,
    checklist_item_id: matchedId,
    already_completed: alreadyDone,
    extracted_data: extractedData,
    red_flags: redFlags,
    spoken_feedback: spokenFeedback,
    next_recommended_item: nextRecommended,
    engine: engineLabel,
    backend,
    latencyMs: Math.max(0, Math.round(latencyMs)),
  };
}

/**
 * Pure state reducer that merges a StepEvaluationResult into the current
 * checklist, extracted key-value dictionary, and deduplicated flags list.
 */
export function mergeStepIntoChecklistState(
  prevChecklist: ChecklistItemState[],
  prevExtracted: Record<string, unknown>,
  prevFlags: string[],
  result: StepEvaluationResult,
  timestampIso = new Date().toISOString()
): {
  checklist: ChecklistItemState[];
  extractedData: Record<string, unknown>;
  flags: string[];
} {
  const checklist = prevChecklist.map((item) => {
    if (result.checklist_item_id && item.id === result.checklist_item_id) {
      return {
        ...item,
        completed: true,
        capturedAt: item.capturedAt || timestampIso,
        extractedData: {
          ...(item.extractedData || {}),
          ...(result.extracted_data || {}),
        },
      };
    }
    return item;
  });

  const extractedData = {
    ...prevExtracted,
    ...(result.extracted_data || {}),
  };

  const flags = Array.from(new Set([...prevFlags, ...(result.red_flags || [])]));

  return { checklist, extractedData, flags };
}

/**
 * Downscales a captured photo File/Blob to at most `maxEdge` pixels (default 768px)
 * on its longest edge via HTML5 Canvas so mobile RAM stays bounded and inference is fast.
 */
export async function downscaleImageToMaxEdge(
  fileOrBlob: Blob,
  maxEdge = 768
): Promise<Blob> {
  if (typeof document === 'undefined' || typeof Image === 'undefined') {
    throw new Error('Image downscaling requires a browser DOM environment.');
  }

  return new Promise((resolve, reject) => {
    const img = new Image();
    const objUrl = URL.createObjectURL(fileOrBlob);

    img.onload = () => {
      try {
        let { width, height } = img;
        if (width > maxEdge || height > maxEdge) {
          if (width >= height) {
            height = Math.round((height * maxEdge) / width);
            width = maxEdge;
          } else {
            width = Math.round((width * maxEdge) / height);
            height = maxEdge;
          }
        }
        const canvas = document.createElement('canvas');
        canvas.width = width;
        canvas.height = height;
        const ctx = canvas.getContext('2d');
        if (!ctx) {
          URL.revokeObjectURL(objUrl);
          reject(new Error('Failed to acquire 2D canvas context.'));
          return;
        }
        ctx.drawImage(img, 0, 0, width, height);
        canvas.toBlob(
          (blob) => {
            URL.revokeObjectURL(objUrl);
            if (blob) {
              resolve(blob);
            } else {
              reject(new Error('Canvas image downscaling failed.'));
            }
          },
          'image/jpeg',
          0.82
        );
      } catch (err) {
        URL.revokeObjectURL(objUrl);
        reject(err);
      }
    };

    img.onerror = () => {
      URL.revokeObjectURL(objUrl);
      reject(new Error('Failed to decode captured image.'));
    };

    img.src = objUrl;
  });
}
