import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Activity, Cloud, CloudOff, HelpCircle, Lock, MessageSquare, Monitor, ShieldCheck, Smartphone, X } from 'lucide-react';
import {
  FieldAssistantRouter,
  createChecklistFromSchema,
  detectDeviceCapability,
  downloadModelToOpfs,
  importModelFileToOpfs,
  mergeStepIntoChecklistState,
  removeModelFromOpfs,
  type CapturedMediaEntry,
  type ChecklistItemState,
  type CustomModelEntry,
  type DeviceCapability,
  type FieldAppSchema,
  type ModelDownloadProgress,
  type StepEvaluationResult,
  type TelemetrySnapshot,
} from '@edge-field-assistant/core';
import { DesktopStudio } from './components/DesktopStudio';
import { FeedbackDrawer } from './components/FeedbackDrawer';
import { FieldCaptureUI, type EvaluateStepOptions } from './components/FieldCaptureUI';
import { MicroNodeUpgradeModal } from './components/MicroNodeUpgradeModal';
import { ModeSwitcher } from './components/ModeSwitcher';
import { QuickChecklistWizard } from './components/QuickChecklistWizard';
import { SchemaBuilder } from './components/SchemaBuilder';
import { SovereigntyBanner, type RuntimeModeLabel } from './components/SovereigntyBanner';
import { TelemetryDrawer } from './components/TelemetryDrawer';
import { flushFeedbackQueue, type FeedbackDiagnostics } from './utils/feedbackQueue';
import { attachExistingBackgroundDownload } from './utils/backgroundModelDownload';
import {
  BUILT_IN_SCHEMA_IDS,
  loadAdminToken,
  loadAndSyncSchemas,
  persistLocalSchemaOnly,
  persistSchema,
  removeCustomSchema,
  saveAdminToken,
  type SchemaSyncStatus,
} from './utils/schemaSync';
import {
  BUILTIN_MODEL_ENTRY,
  DEFAULT_BUILTIN_MODEL_ID,
  loadActiveModelId,
  loadAndSyncModels,
  persistCustomModel,
  removeCustomModel,
  saveActiveModelId,
  toModelConfig,
} from './utils/modelSync';

const FALLBACK_DEFAULT_SCHEMA: FieldAppSchema = {
  id: 'twincover-cope',
  version: '1.0.0',
  name: 'TwinCover Commercial COPE',
  description: 'Commercial property underwriting walk-through.',
  domain: 'insurance',
  persona: 'commercial insurance field underwriting copilot',
  flagLabel: 'Underwriting Red Flags',
  items: [
    {
      id: 'electrical_panel',
      label: 'Main Electrical Panel & Amperage',
      category: 'Protection / Systems',
      promptHint: 'Open panel door; capture main breaker amperage and manufacturer.',
      extractKeys: ['electrical_service'],
      required: true,
    },
  ],
};

const MODE_PARAM_TO_SCHEMA_ID: Record<string, string> = {
  inspection: 'twincover-cope',
  ocr: 'twinflow-lead-intake',
  notes: 'general-voice-notes',
};

function getInitialSchemaIdFromUrl(): string {
  if (typeof window === 'undefined') return 'twincover-cope';
  const mode = new URLSearchParams(window.location.search).get('mode')?.toLowerCase() || '';
  return MODE_PARAM_TO_SCHEMA_ID[mode] || 'twincover-cope';
}

function useIsDesktop(): boolean {
  const [isDesktop, setIsDesktop] = useState(() =>
    typeof window !== 'undefined' ? window.matchMedia('(min-width: 768px)').matches : true
  );

  useEffect(() => {
    if (typeof window === 'undefined') return;
    const mq = window.matchMedia('(min-width: 768px)');
    const onChange = () => setIsDesktop(mq.matches);
    mq.addEventListener('change', onChange);
    return () => mq.removeEventListener('change', onChange);
  }, []);

  return isDesktop;
}

const QUICKSTART_DISMISSED_KEY = 'twinrover_quickstart_dismissed_v1';

interface AppProps {
  onNavigateHome?: () => void;
  onNavigate?: (path: string) => void;
}

export default function App({ onNavigateHome, onNavigate }: AppProps = {}) {
  const isDesktop = useIsDesktop();
  const [desktopView, setDesktopView] = useState<'studio' | 'field'>('field');

  const initialSchemaIdRef = useRef<string>(getInitialSchemaIdFromUrl());
  const [schemas, setSchemas] = useState<FieldAppSchema[]>([FALLBACK_DEFAULT_SCHEMA]);
  const [activeSchemaId, setActiveSchemaId] = useState<string>(initialSchemaIdRef.current);

  const activeSchema = useMemo(
    () => schemas.find((s) => s.id === activeSchemaId) || schemas[0] || FALLBACK_DEFAULT_SCHEMA,
    [schemas, activeSchemaId]
  );

  const [checklist, setChecklist] = useState<ChecklistItemState[]>(() =>
    createChecklistFromSchema(FALLBACK_DEFAULT_SCHEMA)
  );
  const [extractedData, setExtractedData] = useState<Record<string, unknown>>({});
  const [flags, setFlags] = useState<string[]>([]);
  const [photos, setPhotos] = useState<CapturedMediaEntry[]>([]);

  const [customModels, setCustomModels] = useState<CustomModelEntry[]>([]);
  const [activeModelId, setActiveModelId] = useState<string>(() => loadActiveModelId());

  const availableModels = useMemo(
    () => [BUILTIN_MODEL_ENTRY, ...customModels],
    [customModels]
  );

  const activeModelConfig = useMemo(() => {
    const selected = availableModels.find((m) => m.id === activeModelId) || BUILTIN_MODEL_ENTRY;
    return toModelConfig(selected);
  }, [availableModels, activeModelId]);

  const [capability, setCapability] = useState<DeviceCapability>({
    state: 'unsupported',
    reason: 'Probing WebGPU & OPFS...',
    cachedSizeBytes: 0,
    hasWebGpu: false,
    hasOpfs: false,
    deviceMemoryGb: null,
  });
  const [downloadProgress, setDownloadProgress] = useState<ModelDownloadProgress | null>(null);
  const [downloadingModel, setDownloadingModel] = useState(false);
  const [downloadStatusNote, setDownloadStatusNote] = useState<string | null>(null);
  const [analyzingStep, setAnalyzingStep] = useState(false);
  const [lastResult, setLastResult] = useState<StepEvaluationResult | null>(null);
  const [handsFreeVoice, setHandsFreeVoice] = useState(true);

  const [remoteEndpointUrl, setRemoteEndpointUrl] = useState('');
  const [adminToken, setAdminToken] = useState(() => loadAdminToken());
  const [syncStatus, setSyncStatus] = useState<SchemaSyncStatus>('idle');
  const [forceLocalWebGpu, setForceLocalWebGpu] = useState(false);
  const [stepCount, setStepCount] = useState(0);
  const [isOnline, setIsOnline] = useState(() =>
    typeof navigator !== 'undefined' ? navigator.onLine : true
  );
  const [schemaModalOpen, setSchemaModalOpen] = useState(false);
  const [quickWizardOpen, setQuickWizardOpen] = useState(false);
  const [quickStartDismissed, setQuickStartDismissed] = useState<boolean>(() => {
    try {
      return localStorage.getItem(QUICKSTART_DISMISSED_KEY) === '1';
    } catch {
      return false;
    }
  });
  const [telemetryOpen, setTelemetryOpen] = useState(false);
  const [upgradeModalOpen, setUpgradeModalOpen] = useState(false);
  const [feedbackOpen, setFeedbackOpen] = useState(false);

  const routerRef = useRef<FieldAssistantRouter | null>(null);
  const bgCleanupRef = useRef<(() => void) | null>(null);
  const autoResumePendingRef = useRef(false);

  if (!routerRef.current) {
    routerRef.current = new FieldAssistantRouter({
      wasmBaseUrl: '/wasm/',
      modelConfig: activeModelConfig,
      createWorker: () =>
        new Worker(
          new URL('@edge-field-assistant/core/worker', import.meta.url),
          { type: 'module' }
        ),
    });
  }

  // Load built-in schemas + D1 custom schemas + D1 custom models
  useEffect(() => {
    loadAndSyncSchemas().then(({ schemas: loaded, syncStatus: status }) => {
      setSyncStatus(status);
      if (loaded.length > 0) {
        setSchemas(loaded);
        const preferred =
          loaded.find((s) => s.id === initialSchemaIdRef.current) || loaded[0];
        setActiveSchemaId(preferred.id);
        setChecklist(createChecklistFromSchema(preferred));
      }
    });

    loadAndSyncModels().then(({ models }) => {
      setCustomModels(models);
    });
  }, []);

  // Re-probe capability & re-attach any active Background Fetch when active model changes
  useEffect(() => {
    routerRef.current?.setModelConfig(activeModelConfig);
    detectDeviceCapability(activeModelConfig, { forceLocalWebGpu }).then(setCapability);

    let cancelled = false;
    attachExistingBackgroundDownload(activeModelConfig.filename, (prog) => {
      if (!cancelled) setDownloadProgress(prog);
    }).then(({ active, cleanup }) => {
      if (cancelled) {
        cleanup();
        return;
      }
      bgCleanupRef.current?.();
      bgCleanupRef.current = cleanup;
      if (active) {
        setDownloadingModel(true);
        setDownloadStatusNote('Background download active — safe to switch apps or lock your screen.');
      }
    });

    const onSwMessage = (event: MessageEvent) => {
      const data = event.data as { type?: string; filename?: string; reason?: string } | null;
      if (!data || data.filename !== activeModelConfig.filename) return;
      if (data.type === 'MODEL_BG_FETCH_COMPLETE') {
        bgCleanupRef.current?.();
        bgCleanupRef.current = null;
        setDownloadingModel(false);
        setDownloadStatusNote(null);
        detectDeviceCapability(activeModelConfig, { forceLocalWebGpu }).then(setCapability);
      } else if (data.type === 'MODEL_BG_FETCH_FAILED') {
        bgCleanupRef.current?.();
        bgCleanupRef.current = null;
        setDownloadingModel(false);
        setDownloadStatusNote(
          'Background download interrupted — tap Download to OPFS to resume.'
        );
      }
    };

    if ('serviceWorker' in navigator) {
      navigator.serviceWorker.addEventListener('message', onSwMessage);
    }

    return () => {
      cancelled = true;
      bgCleanupRef.current?.();
      bgCleanupRef.current = null;
      if ('serviceWorker' in navigator) {
        navigator.serviceWorker.removeEventListener('message', onSwMessage);
      }
    };
  }, [activeModelConfig, forceLocalWebGpu]);

  // Listen to online/offline events and flush queued feedback when online
  useEffect(() => {
    const onOnline = () => {
      setIsOnline(true);
      flushFeedbackQueue().catch(() => {});
    };
    const onOffline = () => setIsOnline(false);
    window.addEventListener('online', onOnline);
    window.addEventListener('offline', onOffline);

    if (typeof navigator === 'undefined' || navigator.onLine) {
      flushFeedbackQueue().catch(() => {});
    }

    return () => {
      window.removeEventListener('online', onOnline);
      window.removeEventListener('offline', onOffline);
      routerRef.current?.dispose();
    };
  }, []);

  const handleSchemaSelect = (schemaId: string) => {
    const next = schemas.find((s) => s.id === schemaId);
    if (!next) return;
    setActiveSchemaId(next.id);
    setChecklist(createChecklistFromSchema(next));
    setExtractedData({});
    setFlags([]);
    setPhotos([]);
    setLastResult(null);
  };

  const handleCreateQuickLocalSchema = (newSchema: FieldAppSchema) => {
    const nextSchemas = persistLocalSchemaOnly(newSchema, schemas);
    setSchemas(nextSchemas);
    setActiveSchemaId(newSchema.id);
    setChecklist(createChecklistFromSchema(newSchema));
    setExtractedData({});
    setFlags([]);
    setPhotos([]);
    setLastResult(null);
  };

  const handleSaveCustomSchema = async (newSchema: FieldAppSchema) => {
    const { schemas: nextSchemas, syncStatus: nextStatus } = await persistSchema(
      newSchema,
      schemas,
      adminToken
    );
    setSchemas(nextSchemas);
    setSyncStatus(nextStatus);
    setActiveSchemaId(newSchema.id);
    setChecklist(createChecklistFromSchema(newSchema));
    setExtractedData({});
    setFlags([]);
    setPhotos([]);
    setLastResult(null);
  };

  const handleDeleteCustomSchema = async (schemaId: string) => {
    const { schemas: nextSchemas, syncStatus: nextStatus } = await removeCustomSchema(
      schemaId,
      schemas,
      adminToken
    );
    setSchemas(nextSchemas);
    setSyncStatus(nextStatus);
    if (activeSchemaId === schemaId && nextSchemas.length > 0) {
      setActiveSchemaId(nextSchemas[0].id);
      setChecklist(createChecklistFromSchema(nextSchemas[0]));
      setExtractedData({});
      setFlags([]);
      setPhotos([]);
      setLastResult(null);
    }
  };

  const handleSelectModel = (modelId: string) => {
    setActiveModelId(modelId);
    saveActiveModelId(modelId);
  };

  const handleSaveModelEntry = async (model: CustomModelEntry) => {
    const { models: nextModels, syncStatus: nextStatus } = await persistCustomModel(
      model,
      customModels,
      adminToken
    );
    setCustomModels(nextModels);
    setSyncStatus(nextStatus);
    handleSelectModel(model.id);
  };

  const handleDeleteModelEntry = async (modelId: string) => {
    const { models: nextModels, syncStatus: nextStatus } = await removeCustomModel(
      modelId,
      customModels,
      adminToken
    );
    setCustomModels(nextModels);
    setSyncStatus(nextStatus);
    if (activeModelId === modelId) {
      handleSelectModel(DEFAULT_BUILTIN_MODEL_ID);
    }
  };

  const speakFeedback = (text: string, force = false) => {
    if (!text || typeof window === 'undefined' || !('speechSynthesis' in window)) return;
    if (!handsFreeVoice && !force) return;
    try {
      window.speechSynthesis.cancel();
      const utter = new SpeechSynthesisUtterance(text);
      utter.rate = 1.03;
      window.speechSynthesis.speak(utter);
    } catch {
      // ignore TTS restriction
    }
  };

  const handleDownloadModel = async () => {
    autoResumePendingRef.current = false;
    setDownloadingModel(true);
    setDownloadProgress((prev) => prev || { percent: 0, receivedBytes: 0, totalBytes: 0 });
    setDownloadStatusNote(
      'Downloading in resumable 16 MB chunks — auto-retries stalls and resumes if you switch apps.'
    );
    try {
      await downloadModelToOpfs((prog) => setDownloadProgress(prog), undefined, activeModelConfig);
      const cap = await detectDeviceCapability(activeModelConfig, { forceLocalWebGpu });
      setCapability(cap);
      setDownloadStatusNote(null);
    } catch (err) {
      const wasBackgrounded =
        (typeof document !== 'undefined' && document.hidden) ||
        (typeof navigator !== 'undefined' && !navigator.onLine);
      if (wasBackgrounded) {
        autoResumePendingRef.current = true;
        setDownloadStatusNote(
          'Paused in background — will auto-resume from saved progress when you return.'
        );
      } else {
        setDownloadStatusNote(
          err instanceof Error ? err.message : 'Model download paused. Tap Download to resume.'
        );
      }
    } finally {
      setDownloadingModel(false);
    }
  };

  // Auto-resume interrupted foreground downloads when the user returns to the tab or reconnects
  useEffect(() => {
    const maybeResume = () => {
      if (
        autoResumePendingRef.current &&
        !downloadingModel &&
        (typeof document === 'undefined' || document.visibilityState === 'visible') &&
        (typeof navigator === 'undefined' || navigator.onLine)
      ) {
        handleDownloadModel();
      }
    };
    document.addEventListener('visibilitychange', maybeResume);
    window.addEventListener('online', maybeResume);
    return () => {
      document.removeEventListener('visibilitychange', maybeResume);
      window.removeEventListener('online', maybeResume);
    };
  });

  const handleImportModelFile = async (file: File) => {
    setDownloadingModel(true);
    setDownloadStatusNote(null);
    setDownloadProgress({ percent: 0, receivedBytes: 0, totalBytes: file.size });
    try {
      await importModelFileToOpfs(file, (prog) => setDownloadProgress(prog), activeModelConfig);
      const cap = await detectDeviceCapability(activeModelConfig, { forceLocalWebGpu });
      setCapability(cap);
      setDownloadStatusNote(null);
    } catch (err) {
      setDownloadStatusNote(err instanceof Error ? err.message : 'Model import failed');
    } finally {
      setDownloadingModel(false);
    }
  };

  const handleDeleteOpfsModel = async () => {
    await removeModelFromOpfs(activeModelConfig.filename);
    routerRef.current?.dispose();
    routerRef.current = new FieldAssistantRouter({
      wasmBaseUrl: '/wasm/',
      modelConfig: activeModelConfig,
      remoteEndpointUrl: remoteEndpointUrl || undefined,
      forceLocalWebGpu,
      createWorker: () =>
        new Worker(
          new URL('@edge-field-assistant/core/worker', import.meta.url),
          { type: 'module' }
        ),
    });
    const cap = await detectDeviceCapability(activeModelConfig, { forceLocalWebGpu });
    setCapability(cap);
  };

  const handleToggleForceLocalWebGpu = async (force: boolean) => {
    setForceLocalWebGpu(force);
    routerRef.current?.setForceLocalWebGpu(force);
    const cap = await detectDeviceCapability(activeModelConfig, { forceLocalWebGpu: force });
    setCapability(cap);
  };

  const handleEvaluateStep = async (
    frameBlob: Blob | null,
    transcript: string,
    overrideSchema?: FieldAppSchema,
    overrideChecklist?: ChecklistItemState[],
    options?: EvaluateStepOptions
  ): Promise<StepEvaluationResult> => {
    if (!routerRef.current) {
      throw new Error('Inference router is not initialized.');
    }
    routerRef.current.setRemoteEndpoint(remoteEndpointUrl.trim() || undefined);
    setAnalyzingStep(true);
    try {
      options?.onPhaseChange?.('inferring');
      const result = await routerRef.current.evaluateStep({
        schema: overrideSchema || activeSchema,
        checklist: overrideChecklist || checklist,
        transcript,
        imageBlob: frameBlob,
        signal: options?.signal,
      });

      if (options?.signal?.aborted) {
        const abortErr = new Error('Step evaluation cancelled.');
        abortErr.name = 'AbortError';
        throw abortErr;
      }

      options?.onPhaseChange?.('updating');
      setLastResult(result);
      setStepCount((c) => c + 1);

      if (!overrideSchema) {
        if (!result.parse_fallback) {
          speakFeedback(result.spoken_feedback, result.already_completed);
          const merged = mergeStepIntoChecklistState(checklist, extractedData, flags, result);
          setChecklist(merged.checklist);
          setExtractedData(merged.extractedData);
          setFlags(merged.flags);
        }

        if (frameBlob) {
          setPhotos((prev) => [
            ...prev,
            {
              id: `photo_${Date.now()}`,
              itemId: result.checklist_item_id || 'general',
              detectedItem: result.detected_item,
              filename: `${result.checklist_item_id || 'field'}_${Date.now()}.jpg`,
              blob: frameBlob,
              capturedAt: new Date().toISOString(),
            },
          ]);
        }
      }

      return result;
    } finally {
      setAnalyzingStep(false);
    }
  };

  const handleExportSession = () => {
    const payload = {
      schemaId: activeSchema.id,
      schemaName: activeSchema.name,
      exportedAt: new Date().toISOString(),
      extractedData,
      flags,
      checklist: checklist.map(({ id, label, completed, capturedAt, extractedData: itemData }) => ({
        id,
        label,
        completed,
        capturedAt,
        extractedData: itemData,
      })),
    };
    const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${activeSchema.id}-session-${Date.now()}.json`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const telemetry: TelemetrySnapshot = {
    lastLatencyMs: lastResult?.latencyMs ?? null,
    activeBackend: lastResult?.backend ?? 'none',
    engineLabel: lastResult?.engine ?? 'Idle',
    opfsCachedBytes: capability.cachedSizeBytes,
    capabilityState: capability.state,
    stepCount,
    isOnline,
    lastUpdatedAt: lastResult ? new Date().toISOString() : null,
  };

  const showDesktopStudio = isDesktop && desktopView === 'studio';

  const runtimeMode: RuntimeModeLabel =
    lastResult?.backend === 'remote_vision' ||
    (capability.state !== 'opfs_cached' && remoteEndpointUrl.trim().length > 0)
      ? 'MicroNode Fallback'
      : capability.state === 'opfs_cached'
        ? 'Gemma 4 WebGPU (Offline Ready)'
        : downloadingModel
          ? 'Downloading Gemma 4 Model...'
          : capability.state === 'ready_to_download'
            ? 'WebGPU Ready (Model Not Cached)'
            : 'WebGPU Unavailable (MicroNode Required)';

  const feedbackDiagnostics: FeedbackDiagnostics = {
    userAgent: typeof navigator !== 'undefined' ? navigator.userAgent : 'unknown',
    hasWebGPU: capability.hasWebGpu,
    deviceMemory: capability.deviceMemoryGb,
    activeSchemaId: activeSchema.id,
    inferenceLatencyMs: lastResult?.latencyMs ?? null,
  };

  return (
    <div className="app-shell">
      <SovereigntyBanner
        runtimeMode={runtimeMode}
        onOpenUpgradeModal={() => setUpgradeModalOpen(true)}
      />

      <header className="topbar">
        <a
          href="/"
          className="brand"
          style={{ textDecoration: 'none', color: 'inherit' }}
          onClick={(e) => {
            if (onNavigateHome) {
              e.preventDefault();
              onNavigateHome();
            }
          }}
          title="Back to TwinRover overview"
        >
          <div className="brand-badge">
            <ShieldCheck size={18} />
          </div>
          <div>
            <div className="brand-title">TwinRover</div>
            <div className="brand-sub">
              {showDesktopStudio
                ? 'Desktop Studio · Schema Authoring & D1 Model Registry'
                : 'Sovereign Edge Field Assistant • Powered by Ocean Falls'}
            </div>
          </div>
        </a>

        <div className="topbar-controls">
          {!showDesktopStudio && (
            <select
              className="select"
              style={{ width: 'auto', minWidth: 200 }}
              value={activeSchema.id}
              onChange={(e) => handleSchemaSelect(e.target.value)}
              aria-label="Select field workflow schema"
            >
              {schemas.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.name} ({s.items.length} steps)
                </option>
              ))}
            </select>
          )}

          {isDesktop && (
            <div style={{ display: 'flex', gap: 6 }}>
              <button
                type="button"
                className={desktopView === 'studio' ? 'btn btn-primary' : 'btn'}
                onClick={() => setDesktopView('studio')}
              >
                <Monitor size={14} /> Studio
              </button>
              <button
                type="button"
                className={desktopView === 'field' ? 'btn btn-primary' : 'btn'}
                onClick={() => setDesktopView('field')}
              >
                <Smartphone size={14} /> Field Mode
              </button>
            </div>
          )}

          {syncStatus === 'synced' && (
            <span className="pill pill-green desktop-only" title="Synced with Cloudflare D1">
              <Cloud size={13} /> Synced
            </span>
          )}
          {syncStatus === 'offline_local' && (
            <span className="pill pill-amber desktop-only" title="Offline or local-only storage">
              <CloudOff size={13} /> Offline Local
            </span>
          )}
          {syncStatus === 'auth_required' && (
            <span className="pill pill-red" title="Set Admin Sync Token in Telemetry">
              <Lock size={13} /> Auth Required
            </span>
          )}

          <a
            href="/faq"
            className="btn"
            style={{ textDecoration: 'none' }}
            onClick={(e) => {
              if (onNavigate && !e.metaKey && !e.ctrlKey && !e.shiftKey && !e.altKey) {
                e.preventDefault();
                onNavigate('/faq');
              }
            }}
            title="How TwinRover works (FAQ)"
          >
            <HelpCircle size={15} /> FAQ
          </a>

          <button type="button" className="btn" onClick={() => setFeedbackOpen(true)}>
            <MessageSquare size={15} /> Feedback
          </button>

          <button type="button" className="btn" onClick={() => setTelemetryOpen(true)}>
            <Activity size={15} /> {isDesktop ? 'Telemetry' : 'Settings'}
          </button>
        </div>
      </header>

      <main className="main-container" style={showDesktopStudio ? { maxWidth: 1320 } : undefined}>
        {!quickStartDismissed && !showDesktopStudio && (
          <div className="quickstart-bar" role="region" aria-label="Quick start steps">
            <div className="quickstart-steps">
              <span className={`quickstart-step ${capability.state === 'opfs_cached' ? 'is-done' : ''}`}>
                <strong>1.</strong> Download model once
              </span>
              <span className="quickstart-arrow" aria-hidden="true">→</span>
              <span className="quickstart-step">
                <strong>2.</strong> Snap a photo or tap Try Sample Photo
              </span>
              <span className="quickstart-arrow" aria-hidden="true">→</span>
              <span className="quickstart-step">
                <strong>3.</strong> Turn on Airplane Mode to test offline
              </span>
            </div>
            <button
              type="button"
              className="quickstart-dismiss"
              aria-label="Dismiss quick start bar"
              title="Dismiss"
              onClick={() => {
                setQuickStartDismissed(true);
                try {
                  localStorage.setItem(QUICKSTART_DISMISSED_KEY, '1');
                } catch {
                  // ignore storage errors
                }
              }}
            >
              <X size={14} />
            </button>
          </div>
        )}
        {showDesktopStudio ? (
          <DesktopStudio
            schemas={schemas}
            activeSchema={activeSchema}
            syncStatus={syncStatus}
            onSelectSchema={handleSchemaSelect}
            onSaveSchema={handleSaveCustomSchema}
            onDeleteSchema={handleDeleteCustomSchema}
            onEvaluateWebGpu={(blob, txt, ovSchema, ovChecklist, signal) =>
              handleEvaluateStep(blob, txt, ovSchema, ovChecklist, signal ? { signal } : undefined)
            }
            customModels={customModels}
            activeModelId={activeModelId}
            onSelectModel={handleSelectModel}
            onSaveModel={handleSaveModelEntry}
            onDeleteModelEntry={handleDeleteModelEntry}
            capability={capability}
            downloadingModel={downloadingModel}
            downloadProgress={downloadProgress}
            onDownloadModel={handleDownloadModel}
            onClearOpfsModel={handleDeleteOpfsModel}
          />
        ) : (
          <>
            <ModeSwitcher
              activeSchema={activeSchema}
              onSelectSchema={handleSchemaSelect}
              onOpenQuickWizard={() => setQuickWizardOpen(true)}
            />
            <FieldCaptureUI
              schema={activeSchema}
              checklist={checklist}
              extractedData={extractedData}
              flags={flags}
              photos={photos}
              capability={capability}
              downloadProgress={downloadProgress}
              downloadingModel={downloadingModel}
              downloadStatusNote={downloadStatusNote}
              analyzingStep={analyzingStep}
              lastResult={lastResult}
              handsFreeVoice={handsFreeVoice}
              onToggleHandsFreeVoice={() => setHandsFreeVoice((v) => !v)}
              availableModels={availableModels}
              activeModelId={activeModelId}
              onSelectModel={handleSelectModel}
              onDownloadModel={handleDownloadModel}
              onImportModelFile={handleImportModelFile}
              onDeleteModel={handleDeleteOpfsModel}
              onEvaluateStep={(blob, txt, opts) =>
                handleEvaluateStep(blob, txt, undefined, undefined, opts).then(() => undefined)
              }
              onResetSession={() => handleSchemaSelect(activeSchema.id)}
              onExportSession={handleExportSession}
              hasRemoteEndpoint={Boolean(remoteEndpointUrl.trim())}
            />
          </>
        )}
      </main>

      <footer className="app-footer">
        <div className="app-footer-inner">
          <span>
            &copy; {new Date().getFullYear()}{' '}
            <a href="https://www.oceanfalls.com" target="_blank" rel="noopener noreferrer">
              <strong>Ocean Falls Technology Corp.</strong>
            </a>{' '}
            • British Columbia, Canada
          </span>
          <div className="app-footer-links">
            <a
              href="/"
              onClick={(e) => {
                if (onNavigateHome && !e.metaKey && !e.ctrlKey && !e.shiftKey && !e.altKey) {
                  e.preventDefault();
                  onNavigateHome();
                }
              }}
            >
              Overview
            </a>
            <a
              href="/faq"
              onClick={(e) => {
                if (onNavigate && !e.metaKey && !e.ctrlKey && !e.shiftKey && !e.altKey) {
                  e.preventDefault();
                  onNavigate('/faq');
                }
              }}
            >
              FAQ
            </a>
            <a
              href="/privacy"
              onClick={(e) => {
                if (onNavigate && !e.metaKey && !e.ctrlKey && !e.shiftKey && !e.altKey) {
                  e.preventDefault();
                  onNavigate('/privacy');
                }
              }}
            >
              Privacy
            </a>
            <a
              href="/terms"
              onClick={(e) => {
                if (onNavigate && !e.metaKey && !e.ctrlKey && !e.shiftKey && !e.altKey) {
                  e.preventDefault();
                  onNavigate('/terms');
                }
              }}
            >
              Terms
            </a>
          </div>
        </div>
      </footer>

      <SchemaBuilder
        isOpen={schemaModalOpen}
        activeSchema={activeSchema}
        allSchemas={schemas}
        syncStatus={syncStatus}
        onClose={() => setSchemaModalOpen(false)}
        onSaveSchema={handleSaveCustomSchema}
        onDeleteSchema={handleDeleteCustomSchema}
      />

      <TelemetryDrawer
        isOpen={telemetryOpen}
        telemetry={telemetry}
        remoteEndpointUrl={remoteEndpointUrl}
        onRemoteEndpointChange={(url) => {
          setRemoteEndpointUrl(url);
          routerRef.current?.setRemoteEndpoint(url.trim() || undefined);
        }}
        adminToken={adminToken}
        onAdminTokenChange={(token) => {
          setAdminToken(token);
          saveAdminToken(token);
        }}
        forceLocalWebGpu={forceLocalWebGpu}
        onToggleForceLocalWebGpu={handleToggleForceLocalWebGpu}
        onDeleteModel={handleDeleteOpfsModel}
        onOpenSchemaBuilder={() => setSchemaModalOpen(true)}
        availableModels={availableModels}
        activeModelId={activeModelId}
        onSelectModel={handleSelectModel}
        onSaveCustomModel={handleSaveModelEntry}
        onDeleteCustomModel={handleDeleteModelEntry}
        jsonState={{ schemaId: activeSchema.id, extractedData, flags, checklist }}
        onClose={() => setTelemetryOpen(false)}
      />

      <QuickChecklistWizard
        isOpen={quickWizardOpen}
        onClose={() => setQuickWizardOpen(false)}
        onCreateAndTest={handleCreateQuickLocalSchema}
        onRequestMicroNodeWithSchema={() => setUpgradeModalOpen(true)}
      />

      <MicroNodeUpgradeModal
        isOpen={upgradeModalOpen}
        onClose={() => setUpgradeModalOpen(false)}
        customSchema={!BUILT_IN_SCHEMA_IDS.has(activeSchema.id) ? activeSchema : null}
      />

      <FeedbackDrawer
        isOpen={feedbackOpen}
        diagnostics={feedbackDiagnostics}
        onClose={() => setFeedbackOpen(false)}
      />
    </div>
  );
}
