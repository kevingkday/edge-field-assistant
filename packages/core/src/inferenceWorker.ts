/**
 * Off-main-thread Web Worker running `@litert-lm/core` with a LiteRT-LM model
 * loaded from OPFS. Executes single-turn multimodal inference (downscaled
 * <=768px image + transcript + current checklist JSON) without retaining
 * historical raw images in the LLM context window.
 */
import {
  ActivationDataType,
  Backend,
  Engine,
  SamplerType,
  loadLiteRtLm,
  type ContentPart,
} from '@litert-lm/core';
import {
  buildStatelessTurnPrompt,
  parseAndNormalizeStepResponse,
} from './checklistEngine.js';
import { DEFAULT_MODEL_CONFIG } from './modelManager.js';
import type { ChecklistItemState, FieldAppSchema } from './types.js';

function isMobileBrowser(): boolean {
  return typeof navigator !== 'undefined' && /Android|iPhone|iPad|iPod/i.test(navigator.userAgent);
}

interface WorkerRequest {
  requestId: number;
  type: 'warmup' | 'evaluate_step';
  payload?: {
    wasmBaseUrl?: string;
    modelFilename?: string;
    maxNumTokens?: number;
    schema?: FieldAppSchema;
    checklist?: ChecklistItemState[];
    transcript?: string;
    imageBuffer?: ArrayBuffer | null;
  };
}

let wasmLoaded = false;
let enginePromise: Promise<Engine> | null = null;
let engineInstance: Engine | null = null;
let activeEngineProfile = 'WebGPU';

async function ensureWasmLoaded(wasmBaseUrl = '/wasm/'): Promise<void> {
  if (wasmLoaded) return;

  const normalizedBase = wasmBaseUrl.endsWith('/') ? wasmBaseUrl : `${wasmBaseUrl}/`;
  const scope = self as unknown as {
    importScripts?: (...urls: string[]) => void;
    Module?: { locateFile?: (file: string) => string };
    ModuleFactory?: unknown;
  };

  // Module Web Workers forbid native importScripts(); shim it via synchronous XHR
  // + indirect eval so Emscripten's ModuleFactory attaches to globalThis, and set
  // Module.locateFile so the .wasm binary resolves from wasmBaseUrl instead of /assets/.
  const origImportScripts = scope.importScripts;
  scope.Module = {
    locateFile: (file: string) =>
      new URL(file, new URL(normalizedBase, self.location.href)).href,
  };
  scope.importScripts = (...urls: string[]) => {
    for (const rawUrl of urls) {
      const resolved = new URL(rawUrl, self.location.href).href;
      const xhr = new XMLHttpRequest();
      xhr.open('GET', resolved, false);
      xhr.send(null);
      if (xhr.status < 200 || xhr.status >= 300) {
        throw new Error(`Failed to load WASM loader script ${resolved} (HTTP ${xhr.status})`);
      }
      (0, eval)(
        `${xhr.responseText}\n;if(typeof ModuleFactory!=="undefined")globalThis.ModuleFactory=ModuleFactory;`
      );
    }
  };

  try {
    await loadLiteRtLm(normalizedBase);
    wasmLoaded = true;
  } finally {
    if (origImportScripts) {
      scope.importScripts = origImportScripts;
    }
  }
}

async function getOrCreateEngine(
  wasmBaseUrl = '/wasm/',
  modelFilename = DEFAULT_MODEL_CONFIG.filename,
  maxNumTokens = 2048
): Promise<Engine> {
  if (engineInstance) return engineInstance;
  if (enginePromise) return enginePromise;

  enginePromise = (async () => {
    await ensureWasmLoaded(wasmBaseUrl);
    const root = await navigator.storage.getDirectory();
    const fileHandle = await root.getFileHandle(modelFilename, { create: false });
    const modelFile = await fileHandle.getFile();

    // On mobile WebGPU (Adreno/Mali/Tensor), FP16 GPU activations can overflow
    // and corrupt tokens (e.g. `-10332035...` digit scrambling). Force FLOAT32
    // activations on mobile via @litert-lm/core 0.20.1, with automatic fallback
    // if the device rejects FP32 or a given vision backend.
    const mobile = isMobileBrowser();
    const candidates: Array<{
      visionBackend: Backend;
      activationDataType?: ActivationDataType;
      visionActivationDataType?: ActivationDataType;
    }> = mobile
      ? [
          {
            visionBackend: Backend.GPU,
            activationDataType: ActivationDataType.FLOAT32,
            visionActivationDataType: ActivationDataType.FLOAT32,
          },
          {
            visionBackend: Backend.CPU,
            activationDataType: ActivationDataType.FLOAT32,
          },
          {
            visionBackend: Backend.GPU,
          },
        ]
      : [
          { visionBackend: Backend.GPU },
          { visionBackend: Backend.CPU },
        ];

    let lastErr: unknown = null;
    for (const candidate of candidates) {
      const baseSettings = {
        model: modelFile,
        backend: Backend.GPU,
        visionBackend: candidate.visionBackend,
        ...(candidate.activationDataType !== undefined
          ? { activationDataType: candidate.activationDataType }
          : {}),
        ...(candidate.visionActivationDataType !== undefined
          ? { visionActivationDataType: candidate.visionActivationDataType }
          : {}),
        mainExecutorSettings: {
          maxNumTokens,
          maxNumImages: 1,
          backendConfig: {
            max_top_k: 40,
          },
        },
      };

      try {
        try {
          engineInstance = await Engine.create({
            ...baseSettings,
            // 140 vision tokens balances crisp document/panel OCR with fast mobile prefill.
            maxVisionTokensPerImage: 140,
          });
        } catch (visionBudgetErr) {
          const budgetMsg =
            visionBudgetErr instanceof Error ? visionBudgetErr.message : String(visionBudgetErr);
          if (/vision.*token|signature/i.test(budgetMsg)) {
            engineInstance = await Engine.create(baseSettings);
          } else {
            throw visionBudgetErr;
          }
        }
        activeEngineProfile = `${candidate.activationDataType === ActivationDataType.FLOAT32 ? 'FP32' : 'FP16'}/${candidate.visionBackend === Backend.CPU ? 'CPU-Vis' : 'GPU-Vis'}`;
        break;
      } catch (err) {
        lastErr = err;
      }
    }

    if (!engineInstance) {
      const msg = lastErr instanceof Error ? lastErr.message : String(lastErr);
      if (/vision|image|modality|signature|encoder/i.test(msg)) {
        throw new Error(
          `Loaded model "${modelFilename}" lacks vision support (${msg}). Clear the OPFS cache and download gemma-4-E2B-it-gpu.litertlm.`
        );
      }
      throw lastErr instanceof Error ? lastErr : new Error(msg);
    }
    return engineInstance;
  })();

  try {
    return await enginePromise;
  } catch (err) {
    enginePromise = null;
    throw err;
  }
}

const workerScope = self as unknown as DedicatedWorkerGlobalScope;

workerScope.onmessage = async (event: MessageEvent<WorkerRequest>) => {
  const { requestId, type, payload = {} } = event.data || {};

  if (type === 'warmup') {
    try {
      await getOrCreateEngine(
        payload.wasmBaseUrl,
        payload.modelFilename,
        payload.maxNumTokens
      );
      workerScope.postMessage({ requestId, ok: true, result: { ready: true } });
    } catch (err) {
      const message = err instanceof Error ? err.message : 'OPFS engine init failed';
      workerScope.postMessage({ requestId, ok: false, error: message });
    }
    return;
  }

  if (type === 'evaluate_step') {
    const startedAt = performance.now();
    let conversation: Awaited<ReturnType<Engine['createConversation']>> | null = null;

    try {
      if (!payload.schema || !payload.checklist) {
        throw new Error('Missing schema or checklist in evaluate_step payload.');
      }

      const engine = await getOrCreateEngine(
        payload.wasmBaseUrl,
        payload.modelFilename,
        payload.maxNumTokens
      );

      // Single-turn fresh conversation with low-temperature TOP_P sampling (avoiding
      // both pure greedy temperature=0 repetition loops and temperature=1.0 drift),
      // thinking disabled, and a 320-token output cap.
      const preface = {
        messages: [
          {
            role: 'system',
            content:
              'You are a precise field inspection and OCR JSON extraction engine. Always respond in English with ONLY a single valid JSON object matching the requested schema. Do not output markdown fences, commentary, or bounding-box tags.',
          },
        ],
        extra_context: {
          enable_thinking: false,
        },
      };

      try {
        conversation = await engine.createConversation({
          filterChannelContentFromKvCache: true,
          preface,
          sessionConfig: {
            visionModalityEnabled: true,
            maxOutputTokens: 320,
            samplerParams: {
              type: SamplerType.TOP_P,
              temperature: 0.2,
              k: 40,
              p: 0.9,
            },
          },
        });
      } catch {
        conversation = await engine.createConversation({
          filterChannelContentFromKvCache: true,
          preface,
          sessionConfig: {
            visionModalityEnabled: true,
            maxOutputTokens: 320,
          },
        });
      }
      const contentParts: ContentPart[] = [];
      if (payload.imageBuffer) {
        contentParts.push({ type: 'image', data: new Uint8Array(payload.imageBuffer) });
      }
      contentParts.push({
        type: 'text',
        text: buildStatelessTurnPrompt(
          payload.schema,
          payload.checklist,
          payload.transcript || '',
          Boolean(payload.imageBuffer)
        ),
      });

      const responseMsg = await conversation.sendMessage({
        role: 'user',
        content: contentParts,
      });

      const rawContent = responseMsg?.content;
      const responseText = (
        typeof rawContent === 'string'
          ? rawContent
          : Array.isArray(rawContent)
            ? rawContent.map((part) => (part.type === 'text' ? part.text : '')).join('')
            : ''
      ).trim();

      const latencyMs = performance.now() - startedAt;
      const result = parseAndNormalizeStepResponse(
        responseText,
        payload.checklist,
        `On-Device WebGPU (Gemma 4 E2B · ${activeEngineProfile})`,
        'local_webgpu',
        latencyMs
      );

      workerScope.postMessage({ requestId, ok: true, result });
    } catch (err) {
      const rawMessage = err instanceof Error ? err.message : 'On-device WebGPU inference failed';
      const message =
        payload.imageBuffer && /vision|image|modality|unsupported/i.test(rawMessage)
          ? `Vision inference failed (${rawMessage}). Ensure the vision-capable gemma-4-E2B-it-gpu.litertlm bundle is cached in OPFS.`
          : rawMessage;
      workerScope.postMessage({ requestId, ok: false, error: message });
    } finally {
      if (conversation && typeof conversation.delete === 'function') {
        conversation.delete().catch(() => {});
      }
    }
  }
};
