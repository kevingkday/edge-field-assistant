import React, { useEffect, useRef, useState } from 'react';
import {
  AlertCircle,
  AlertTriangle,
  Camera,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Cpu,
  Download,
  FileJson,
  FileText,
  HardDrive,
  ImagePlus,
  Loader2,
  Mic,
  RefreshCw,
  RotateCcw,
  Send,
  Square,
  Trash2,
  Upload,
  Volume2,
  VolumeX,
  X,
} from 'lucide-react';
import {
  downscaleImageToMaxEdge,
  formatBytes,
  type CapturedMediaEntry,
  type ChecklistItemState,
  type CustomModelEntry,
  type DeviceCapability,
  type FieldAppSchema,
  type ModelDownloadProgress,
  type StepEvaluationResult,
} from '@edge-field-assistant/core';
import { createSamplePhotoForSchema } from '../utils/samplePhotos';

interface SpeechRecognitionInstance {
  lang: string;
  continuous: boolean;
  interimResults: boolean;
  onresult: ((ev: { results: ArrayLike<ArrayLike<{ transcript: string }>> }) => void) | null;
  onerror: (() => void) | null;
  onend: (() => void) | null;
  start: () => void;
  stop: () => void;
}

export type CaptureStepPhase = 'idle' | 'resizing' | 'inferring' | 'updating';

export interface EvaluateStepOptions {
  signal?: AbortSignal;
  onPhaseChange?: (phase: 'inferring' | 'updating') => void;
}

interface CaptureErrorState {
  message: string;
  details?: string;
  retryAction?: () => void;
}

interface FieldCaptureUIProps {
  schema: FieldAppSchema;
  checklist: ChecklistItemState[];
  extractedData: Record<string, unknown>;
  flags: string[];
  photos: CapturedMediaEntry[];
  capability: DeviceCapability;
  downloadProgress: ModelDownloadProgress | null;
  downloadingModel: boolean;
  downloadStatusNote?: string | null;
  analyzingStep: boolean;
  lastResult: StepEvaluationResult | null;
  handsFreeVoice: boolean;
  onToggleHandsFreeVoice: () => void;
  availableModels: CustomModelEntry[];
  activeModelId: string;
  onSelectModel: (modelId: string) => void;
  onDownloadModel: () => void;
  onImportModelFile: (file: File) => void;
  onDeleteModel: () => void;
  onEvaluateStep: (
    frameBlob: Blob | null,
    transcript: string,
    options?: EvaluateStepOptions
  ) => Promise<void>;
  onResetSession: () => void;
  onExportSession: () => void;
  hasRemoteEndpoint?: boolean;
}

function isAbortError(err: unknown): boolean {
  return Boolean(err && typeof err === 'object' && (err as { name?: string }).name === 'AbortError');
}

function formatErrorDetails(err: unknown): string {
  if (err instanceof Error) {
    return err.stack ? `${err.name}: ${err.message}\n${err.stack}` : `${err.name}: ${err.message}`;
  }
  return typeof err === 'string' ? err : JSON.stringify(err, null, 2);
}

function formatExtractedValue(value: unknown): string {
  if (value === null || value === undefined) return '';
  if (typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean') {
    return String(value);
  }
  if (Array.isArray(value)) {
    return value
      .map((item) =>
        item && typeof item === 'object' ? JSON.stringify(item) : String(item)
      )
      .join(', ');
  }
  try {
    return JSON.stringify(value);
  } catch {
    return String(value);
  }
}

export const FieldCaptureUI: React.FC<FieldCaptureUIProps> = ({
  schema,
  checklist,
  extractedData,
  flags,
  photos,
  capability,
  downloadProgress,
  downloadingModel,
  downloadStatusNote,
  analyzingStep,
  lastResult,
  handsFreeVoice,
  onToggleHandsFreeVoice,
  availableModels,
  activeModelId,
  onSelectModel,
  onDownloadModel,
  onImportModelFile,
  onDeleteModel,
  onEvaluateStep,
  onResetSession,
  onExportSession,
  hasRemoteEndpoint = false,
}) => {
  const [transcript, setTranscript] = useState('');
  const [pendingBlob, setPendingBlob] = useState<Blob | null>(null);
  const [pendingPreviewUrl, setPendingPreviewUrl] = useState<string | null>(null);
  const [isListening, setIsListening] = useState(false);

  const [capturePhase, setCapturePhase] = useState<CaptureStepPhase>('idle');
  const [elapsedMs, setElapsedMs] = useState(0);
  const [captureError, setCaptureError] = useState<CaptureErrorState | null>(null);
  const [showErrorDetails, setShowErrorDetails] = useState(false);
  const [showRawOutput, setShowRawOutput] = useState(false);

  const recognitionRef = useRef<SpeechRecognitionInstance | null>(null);
  const abortControllerRef = useRef<AbortController | null>(null);
  const userCancelledRef = useRef(false);
  const previewUrlRef = useRef<string | null>(null);
  const resultCardRef = useRef<HTMLDivElement | null>(null);

  const isBusy = analyzingStep || capturePhase !== 'idle';

  // Auto-scroll the AI result card into view on mobile so output is never missed below the fold
  useEffect(() => {
    setShowRawOutput(false);
    if (lastResult && resultCardRef.current) {
      resultCardRef.current.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
    }
  }, [lastResult]);

  // Keep a ref to latest preview URL for safe cleanup on unmount
  useEffect(() => {
    previewUrlRef.current = pendingPreviewUrl;
  }, [pendingPreviewUrl]);

  useEffect(() => {
    return () => {
      abortControllerRef.current?.abort();
      if (recognitionRef.current) {
        try {
          recognitionRef.current.stop();
        } catch {
          // ignore
        }
      }
      if (previewUrlRef.current) {
        URL.revokeObjectURL(previewUrlRef.current);
      }
    };
  }, []);

  // Elapsed timer while capture/inference is active
  useEffect(() => {
    if (!isBusy) {
      setElapsedMs(0);
      return;
    }
    const startedAt = performance.now();
    setElapsedMs(0);
    const id = window.setInterval(() => {
      setElapsedMs(performance.now() - startedAt);
    }, 100);
    return () => window.clearInterval(id);
  }, [isBusy]);

  const setPreviewBlob = (blob: Blob | null): string | null => {
    if (previewUrlRef.current) {
      URL.revokeObjectURL(previewUrlRef.current);
      previewUrlRef.current = null;
    }
    if (!blob) {
      setPendingBlob(null);
      setPendingPreviewUrl(null);
      return null;
    }
    const url = URL.createObjectURL(blob);
    previewUrlRef.current = url;
    setPendingBlob(blob);
    setPendingPreviewUrl(url);
    return url;
  };

  const completedCount = checklist.filter((item) => item.completed).length;
  const progressPct =
    checklist.length > 0 ? Math.round((completedCount / checklist.length) * 100) : 0;

  const showInlineError = (message: string, details?: string, retryAction?: () => void) => {
    setCaptureError({ message, details, retryAction });
    setShowErrorDetails(false);
  };

  const dismissError = () => {
    setCaptureError(null);
    setShowErrorDetails(false);
  };

  const handleCancelCapture = () => {
    userCancelledRef.current = true;
    abortControllerRef.current?.abort();
    abortControllerRef.current = null;
    setCapturePhase('idle');
    dismissError();
  };

  const runEvaluationPipeline = async (
    blob: Blob | null,
    note: string,
    controller: AbortController,
    clearInputsOnSuccess = true
  ) => {
    setCapturePhase('inferring');
    await onEvaluateStep(blob, note, {
      signal: controller.signal,
      onPhaseChange: (nextPhase) => {
        if (!controller.signal.aborted) {
          setCapturePhase(nextPhase);
        }
      },
    });
    if (!controller.signal.aborted && clearInputsOnSuccess) {
      setTranscript('');
      setPreviewBlob(null);
    }
  };

  const toggleSpeechRecognition = () => {
    const win = window as unknown as {
      SpeechRecognition?: new () => SpeechRecognitionInstance;
      webkitSpeechRecognition?: new () => SpeechRecognitionInstance;
    };
    const SpeechRec = win.SpeechRecognition || win.webkitSpeechRecognition;
    if (!SpeechRec) {
      showInlineError(
        'Voice dictation is unavailable in this browser. Type your field note directly.'
      );
      return;
    }

    if (isListening && recognitionRef.current) {
      recognitionRef.current.stop();
      setIsListening(false);
      return;
    }

    dismissError();
    const recognition = new SpeechRec();
    recognition.lang = 'en-US';
    recognition.continuous = true;
    recognition.interimResults = true;
    recognition.onresult = (event) => {
      let full = '';
      for (let i = 0; i < event.results.length; i++) {
        full += event.results[i][0].transcript + ' ';
      }
      setTranscript(full.trim());
    };
    recognition.onerror = () => setIsListening(false);
    recognition.onend = () => setIsListening(false);

    recognitionRef.current = recognition;
    try {
      recognition.start();
      setIsListening(true);
    } catch (err) {
      setIsListening(false);
      showInlineError(
        'Could not start microphone dictation. Check browser microphone permissions.',
        formatErrorDetails(err)
      );
    }
  };

  const processCapturedFile = async (file: File, noteAtCapture: string) => {
    dismissError();
    userCancelledRef.current = false;
    const controller = new AbortController();
    abortControllerRef.current = controller;

    // Clear any previously loaded sample/pending photo so we never analyze a stale frame
    setPreviewBlob(null);
    setCapturePhase('resizing');

    let downscaled: Blob | null = null;
    try {
      downscaled = await downscaleImageToMaxEdge(file, 768);
      if (controller.signal.aborted) return;

      setPreviewBlob(downscaled);
      await runEvaluationPipeline(downscaled, noteAtCapture, controller, true);
    } catch (err) {
      if (userCancelledRef.current && (controller.signal.aborted || isAbortError(err))) {
        return;
      }
      const msg = err instanceof Error ? err.message : 'Photo processing failed';
      const retryBlob = downscaled;
      showInlineError(msg, formatErrorDetails(err), () => {
        if (retryBlob) {
          void retryBlobEvaluation(retryBlob, noteAtCapture);
        } else {
          void processCapturedFile(file, noteAtCapture);
        }
      });
    } finally {
      if (abortControllerRef.current === controller) {
        abortControllerRef.current = null;
      }
      setCapturePhase('idle');
    }
  };

  const retryBlobEvaluation = async (blob: Blob | null, note: string) => {
    dismissError();
    userCancelledRef.current = false;
    const controller = new AbortController();
    abortControllerRef.current = controller;
    try {
      await runEvaluationPipeline(blob, note, controller, true);
    } catch (err) {
      if (userCancelledRef.current && (controller.signal.aborted || isAbortError(err))) {
        return;
      }
      const msg = err instanceof Error ? err.message : 'Step evaluation failed';
      showInlineError(msg, formatErrorDetails(err), () => {
        void retryBlobEvaluation(blob, note);
      });
    } finally {
      if (abortControllerRef.current === controller) {
        abortControllerRef.current = null;
      }
      setCapturePhase('idle');
    }
  };

  const handlePhotoSelected = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    void processCapturedFile(file, transcript);
  };

  const handleSubmitStep = async () => {
    if (!pendingBlob && !transcript.trim()) {
      showInlineError('Snap a photo or enter/speak a field note first.');
      return;
    }
    await retryBlobEvaluation(pendingBlob, transcript);
  };

  const handleTrySamplePhoto = async () => {
    dismissError();
    userCancelledRef.current = false;
    const controller = new AbortController();
    abortControllerRef.current = controller;
    setCapturePhase('resizing');

    let sampleBlob: Blob | null = null;
    let nextTranscript = transcript;

    try {
      const { blob, suggestedTranscript } = await createSamplePhotoForSchema(schema.id);
      if (controller.signal.aborted) return;

      sampleBlob = blob;
      nextTranscript = transcript.trim() ? transcript : suggestedTranscript;
      setPreviewBlob(blob);
      if (!transcript.trim()) {
        setTranscript(suggestedTranscript);
      }

      if (capability.state === 'opfs_cached' || hasRemoteEndpoint) {
        await runEvaluationPipeline(blob, nextTranscript, controller, true);
      }
    } catch (err) {
      if (userCancelledRef.current && (controller.signal.aborted || isAbortError(err))) {
        return;
      }
      const msg = err instanceof Error ? err.message : 'Sample photo evaluation failed';
      const retryBlob = sampleBlob;
      const retryNote = nextTranscript;
      showInlineError(msg, formatErrorDetails(err), () => {
        if (retryBlob) {
          void retryBlobEvaluation(retryBlob, retryNote);
        } else {
          void handleTrySamplePhoto();
        }
      });
    } finally {
      if (abortControllerRef.current === controller) {
        abortControllerRef.current = null;
      }
      setCapturePhase('idle');
    }
  };

  const activePhaseLabel = (() => {
    const effectivePhase: CaptureStepPhase =
      capturePhase !== 'idle' ? capturePhase : analyzingStep ? 'inferring' : 'idle';
    if (effectivePhase === 'resizing') {
      return '1/3 Resizing photo...';
    }
    if (effectivePhase === 'inferring') {
      if (capability.state === 'opfs_cached') {
        return '2/3 Running on-device Gemma 4...';
      }
      if (hasRemoteEndpoint) {
        return '2/3 Running MicroNode fallback...';
      }
      return '2/3 Running inference...';
    }
    if (effectivePhase === 'updating') {
      return '3/3 Updating checklist...';
    }
    return '';
  })();

  const elapsedSecondsLabel = `${(elapsedMs / 1000).toFixed(1)}s`;

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
      {/* 3-State Capability & OPFS Model Bar */}
      <div className="card" style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
        {capability.state === 'ready_to_download' && (
          <div style={{ fontSize: 13, color: 'var(--text-muted)', lineHeight: 1.45 }}>
            Downloads the private AI model once to your device so it works 100% offline in Airplane
            Mode with zero cloud uploads.
          </div>
        )}
        <div
          style={{
            display: 'flex',
            flexWrap: 'wrap',
            alignItems: 'center',
            justifyContent: 'space-between',
            gap: 12,
          }}
        >
          <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
            {capability.state === 'opfs_cached' ? (
              <span className="pill pill-green">
                <HardDrive size={14} /> On-Device WebGPU Ready (
                {formatBytes(capability.cachedSizeBytes)})
              </span>
            ) : capability.state === 'ready_to_download' ? (
              <span className="pill pill-amber">
                <Cpu size={14} /> WebGPU Ready — Model Not Cached
              </span>
            ) : (
              <span className="pill pill-red">
                <Cpu size={14} /> {capability.reason}
              </span>
            )}
          </div>

          <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 8 }}>
            <select
              className="select"
              style={{ width: 'auto', minWidth: 190, padding: '7px 10px', fontSize: 12 }}
              value={activeModelId}
              onChange={(e) => onSelectModel(e.target.value)}
              aria-label="Select OPFS model"
            >
              {availableModels.map((m) => (
                <option key={m.id} value={m.id}>
                  {m.name}
                  {m.size_mb ? ` (${m.size_mb} MB)` : ''}
                </option>
              ))}
            </select>

            {capability.state === 'ready_to_download' && (
              <>
                <button
                  type="button"
                  className="btn btn-primary"
                  onClick={onDownloadModel}
                  disabled={downloadingModel}
                >
                  <Download size={15} />
                  {downloadingModel && downloadProgress
                    ? `Streaming to OPFS (${downloadProgress.percent}%)`
                    : 'Download to OPFS'}
                </button>
                <label
                  className="btn"
                  style={{ cursor: 'pointer' }}
                  title="Import a .litertlm file downloaded via browser"
                >
                  <Upload size={14} /> Import .litertlm
                  <input
                    type="file"
                    accept=".litertlm,application/octet-stream"
                    style={{ display: 'none' }}
                    disabled={downloadingModel}
                    onChange={(e) => {
                      const file = e.target.files?.[0];
                      e.target.value = '';
                      if (file) onImportModelFile(file);
                    }}
                  />
                </label>
                {(() => {
                  const active = availableModels.find((m) => m.id === activeModelId);
                  return active?.url ? (
                    <a
                      href={active.url}
                      target="_blank"
                      rel="noreferrer"
                      className="btn"
                      style={{ textDecoration: 'none' }}
                      title="Download .litertlm using browser download manager"
                    >
                      Direct Link
                    </a>
                  ) : null;
                })()}
              </>
            )}
            {capability.state === 'opfs_cached' && (
              <button
                type="button"
                className="btn btn-danger"
                onClick={onDeleteModel}
                title="Remove cached model from OPFS"
              >
                <Trash2 size={14} /> Clear OPFS Model
              </button>
            )}
          </div>

          {downloadingModel && downloadProgress && (
            <div style={{ width: '100%', display: 'flex', flexDirection: 'column', gap: 6, paddingTop: 4 }}>
              <div
                style={{
                  display: 'flex',
                  justifyContent: 'space-between',
                  alignItems: 'center',
                  flexWrap: 'wrap',
                  gap: 8,
                  fontSize: 12,
                  color: '#e0f2fe',
                  fontVariantNumeric: 'tabular-nums',
                }}
              >
                <span>
                  Downloading to device: <strong>{downloadProgress.percent}%</strong>
                  {downloadProgress.totalBytes > 0
                    ? ` (${formatBytes(downloadProgress.receivedBytes)} / ${formatBytes(downloadProgress.totalBytes)})`
                    : ''}
                </span>
                <span style={{ color: '#7dd3fc' }}>
                  {downloadProgress.bytesPerSec && downloadProgress.bytesPerSec > 0
                    ? `${(downloadProgress.bytesPerSec / (1024 * 1024)).toFixed(1)} MB/s`
                    : 'Connecting...'}
                  {typeof downloadProgress.etaSeconds === 'number' && downloadProgress.etaSeconds > 0
                    ? ` · ~${
                        downloadProgress.etaSeconds >= 60
                          ? `${Math.floor(downloadProgress.etaSeconds / 60)}m ${downloadProgress.etaSeconds % 60}s`
                          : `${downloadProgress.etaSeconds}s`
                      } left`
                    : ''}
                </span>
              </div>
              <div className="progress-bar-track">
                <div
                  className="progress-bar-fill"
                  style={{ width: `${Math.max(2, downloadProgress.percent)}%` }}
                />
              </div>
            </div>
          )}

          {downloadStatusNote && (
            <div style={{ width: '100%', fontSize: 12, color: '#7dd3fc', paddingTop: 2 }}>
              {downloadStatusNote}
            </div>
          )}
        </div>
      </div>

      {/* Main Mobile-First Capture & Checklist Grid */}
      <div className="grid-2">
        {/* Left Column: Camera, Voice, and AI Feedback */}
        <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
          <div className="card" style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
            <div
              style={{
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'space-between',
                gap: 8,
              }}
            >
              <div>
                <div style={{ fontSize: 16, fontWeight: 700 }}>{schema.name}</div>
                <div style={{ fontSize: 12, color: 'var(--text-muted)' }}>
                  {schema.description}
                </div>
              </div>
              <button
                type="button"
                className="btn"
                onClick={onToggleHandsFreeVoice}
                title="Toggle Hands-Free Voice Feedback"
              >
                {handsFreeVoice ? <Volume2 size={15} /> : <VolumeX size={15} />}
                {handsFreeVoice ? 'TTS On' : 'TTS Off'}
              </button>
            </div>

            <div style={{ display: 'grid', gridTemplateColumns: '1fr auto 1fr', gap: 10 }}>
              {/* Direct user-gesture <label> wrapping file input for reliable mobile camera opening on Android Chrome & iOS Safari */}
              <label
                className="btn btn-primary"
                style={{
                  padding: '14px 12px',
                  fontSize: 14,
                  position: 'relative',
                  overflow: 'hidden',
                  opacity: isBusy ? 0.5 : 1,
                  cursor: isBusy ? 'not-allowed' : 'pointer',
                  pointerEvents: isBusy ? 'none' : 'auto',
                }}
                aria-disabled={isBusy}
              >
                <Camera size={18} />
                Snap Field Photo
                <input
                  type="file"
                  accept="image/*"
                  capture="environment"
                  disabled={isBusy}
                  onChange={handlePhotoSelected}
                  style={{
                    position: 'absolute',
                    width: 1,
                    height: 1,
                    padding: 0,
                    margin: -1,
                    overflow: 'hidden',
                    clip: 'rect(0, 0, 0, 0)',
                    whiteSpace: 'nowrap',
                    border: 0,
                  }}
                />
              </label>

              <button
                type="button"
                className="btn"
                style={{ padding: '14px 12px', fontSize: 13 }}
                onClick={() => void handleTrySamplePhoto()}
                disabled={isBusy}
                title="Load a built-in sample photo for desktop testing without a camera"
              >
                <ImagePlus size={16} />
                Try Sample Photo
              </button>

              <button
                type="button"
                className={isListening ? 'btn btn-danger' : 'btn'}
                style={{ padding: '14px 12px', fontSize: 14 }}
                onClick={toggleSpeechRecognition}
                disabled={isBusy}
              >
                {isListening ? <Square size={16} /> : <Mic size={18} />}
                {isListening ? 'Stop Mic' : 'Voice Note'}
              </button>
            </div>

            {/* Inline Dismissible Error Banner */}
            {captureError && (
              <div
                role="alert"
                style={{
                  display: 'flex',
                  flexDirection: 'column',
                  gap: 8,
                  padding: '10px 12px',
                  borderRadius: 10,
                  border: '1px solid rgba(239, 68, 68, 0.45)',
                  background: 'rgba(239, 68, 68, 0.12)',
                  color: '#fecaca',
                  fontSize: 13,
                }}
              >
                <div style={{ display: 'flex', alignItems: 'flex-start', gap: 8 }}>
                  <AlertCircle size={16} style={{ flexShrink: 0, marginTop: 2, color: '#f87171' }} />
                  <div style={{ flex: 1, lineHeight: 1.4 }}>{captureError.message}</div>
                  <button
                    type="button"
                    className="btn btn-ghost"
                    style={{ padding: '2px 4px', border: 'none', color: '#fecaca' }}
                    onClick={dismissError}
                    aria-label="Dismiss error"
                    title="Dismiss"
                  >
                    <X size={14} />
                  </button>
                </div>

                <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 8 }}>
                  {captureError.retryAction && (
                    <button
                      type="button"
                      className="btn"
                      style={{ padding: '5px 10px', fontSize: 12 }}
                      onClick={captureError.retryAction}
                      disabled={isBusy}
                    >
                      <RefreshCw size={12} /> Retry
                    </button>
                  )}
                  {captureError.details && (
                    <button
                      type="button"
                      className="btn btn-ghost"
                      style={{
                        padding: '5px 8px',
                        fontSize: 12,
                        color: '#fecaca',
                        borderColor: 'rgba(248, 113, 113, 0.35)',
                      }}
                      onClick={() => setShowErrorDetails((v) => !v)}
                    >
                      {showErrorDetails ? <ChevronUp size={13} /> : <ChevronDown size={13} />}
                      Details
                    </button>
                  )}
                </div>

                {showErrorDetails && captureError.details && (
                  <pre
                    style={{
                      margin: 0,
                      padding: '8px 10px',
                      borderRadius: 8,
                      background: 'rgba(6, 10, 18, 0.75)',
                      border: '1px solid rgba(248, 113, 113, 0.25)',
                      color: '#fca5a5',
                      fontSize: 11,
                      whiteSpace: 'pre-wrap',
                      wordBreak: 'break-word',
                      maxHeight: 160,
                      overflowY: 'auto',
                    }}
                  >
                    {captureError.details}
                  </pre>
                )}
              </div>
            )}

            {/* Compact Live Progress Bar Directly Above Preview */}
            {isBusy && activePhaseLabel && (
              <div
                role="status"
                aria-live="polite"
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                  gap: 10,
                  padding: '9px 12px',
                  borderRadius: 10,
                  border: '1px solid rgba(14, 165, 233, 0.4)',
                  background: 'rgba(14, 165, 233, 0.1)',
                  fontSize: 13,
                }}
              >
                <div style={{ display: 'flex', alignItems: 'center', gap: 8, minWidth: 0 }}>
                  <Loader2
                    size={15}
                    style={{
                      flexShrink: 0,
                      color: '#38bdf8',
                      animation: 'spin 1s linear infinite',
                    }}
                  />
                  <span style={{ fontWeight: 600, color: '#e0f2fe' }}>{activePhaseLabel}</span>
                  <span style={{ fontSize: 12, color: '#7dd3fc', fontVariantNumeric: 'tabular-nums' }}>
                    ({elapsedSecondsLabel})
                  </span>
                </div>
                <button
                  type="button"
                  className="btn btn-danger"
                  style={{ padding: '4px 10px', fontSize: 12, flexShrink: 0 }}
                  onClick={handleCancelCapture}
                >
                  Cancel
                </button>
              </div>
            )}

            {pendingPreviewUrl && (
              <div
                style={{
                  borderRadius: 10,
                  overflow: 'hidden',
                  border: '1px solid var(--border)',
                }}
              >
                <img
                  src={pendingPreviewUrl}
                  alt="Downscaled capture preview"
                  style={{ width: '100%', maxHeight: 220, objectFit: 'cover', display: 'block' }}
                />
              </div>
            )}

            <textarea
              className="textarea"
              placeholder="Speak or type field observations (e.g., '200A Siemens main panel, clean 36 inch clearance')..."
              value={transcript}
              onChange={(e) => setTranscript(e.target.value)}
            />

            <div
              style={{
                display: 'flex',
                justifyContent: 'space-between',
                alignItems: 'center',
                gap: 10,
              }}
            >
              <span style={{ fontSize: 12, color: 'var(--text-muted)' }}>
                Stateless turn: max 768px frame + checklist JSON
              </span>
              <button
                type="button"
                className="btn btn-success"
                onClick={() => void handleSubmitStep()}
                disabled={isBusy || (!pendingBlob && !transcript.trim())}
              >
                <Send size={15} />
                Evaluate Step
              </button>
            </div>
          </div>

          {/* Live AI Feedback Banner or Raw-Text Fallback Card */}
          {lastResult && (
            <div ref={resultCardRef}>
              {lastResult.parse_fallback ? (
                <div
                  className="card"
                  style={{
                    borderColor: 'rgba(245, 158, 11, 0.45)',
                    background: 'rgba(245, 158, 11, 0.08)',
                    display: 'flex',
                    flexDirection: 'column',
                    gap: 8,
                  }}
                >
                  <div
                    style={{
                      display: 'flex',
                      justifyContent: 'space-between',
                      alignItems: 'center',
                      gap: 8,
                    }}
                  >
                    <strong
                      style={{
                        fontSize: 13,
                        display: 'flex',
                        alignItems: 'center',
                        gap: 6,
                        color: '#fbbf24',
                      }}
                    >
                      <FileText size={14} /> Raw Extracted Text (Unstructured)
                    </strong>
                    <span style={{ fontSize: 11, color: 'var(--text-muted)' }}>
                      {lastResult.engine} · {lastResult.latencyMs} ms
                    </span>
                  </div>
                  <p style={{ margin: 0, fontSize: 12, color: 'var(--text-muted)' }}>
                    Model output could not be mapped directly to checklist JSON fields. The raw
                    extracted text is preserved below:
                  </p>
                  <pre
                    style={{
                      margin: 0,
                      padding: '10px 12px',
                      borderRadius: 8,
                      background: 'rgba(6, 10, 18, 0.7)',
                      border: '1px solid var(--border)',
                      color: 'var(--text)',
                      fontSize: 12,
                      lineHeight: 1.5,
                      whiteSpace: 'pre-wrap',
                      wordBreak: 'break-word',
                      maxHeight: 220,
                      overflowY: 'auto',
                    }}
                  >
                    {lastResult.raw_text || lastResult.spoken_feedback}
                  </pre>
                </div>
              ) : (
                <div
                  className="card"
                  style={{
                    borderColor: lastResult.already_completed
                      ? 'rgba(245, 158, 11, 0.5)'
                      : 'rgba(16, 185, 129, 0.45)',
                    background: lastResult.already_completed
                      ? 'rgba(245, 158, 11, 0.08)'
                      : 'rgba(16, 185, 129, 0.07)',
                  }}
                >
                  <div
                    style={{
                      display: 'flex',
                      justifyContent: 'space-between',
                      alignItems: 'center',
                      marginBottom: 6,
                    }}
                  >
                    <strong style={{ fontSize: 13 }}>
                      {lastResult.already_completed
                        ? 'Already Captured'
                        : `Detected: ${lastResult.detected_item}`}
                    </strong>
                    <span style={{ fontSize: 11, color: 'var(--text-muted)' }}>
                      {lastResult.engine} · {lastResult.latencyMs} ms
                    </span>
                  </div>
                  <p style={{ margin: '0 0 8px 0', fontSize: 13 }}>{lastResult.spoken_feedback}</p>
                  <div
                    style={{
                      display: 'flex',
                      justifyContent: 'space-between',
                      alignItems: 'center',
                      gap: 8,
                      flexWrap: 'wrap',
                    }}
                  >
                    <div style={{ fontSize: 12, color: 'var(--text-muted)' }}>
                      Next recommended: <strong>{lastResult.next_recommended_item}</strong>
                    </div>
                    {lastResult.raw_text && (
                      <button
                        type="button"
                        className="btn btn-ghost"
                        style={{ padding: '3px 8px', fontSize: 11 }}
                        onClick={() => setShowRawOutput((v) => !v)}
                      >
                        {showRawOutput ? <ChevronUp size={12} /> : <ChevronDown size={12} />}
                        Raw Output
                      </button>
                    )}
                  </div>
                  {showRawOutput && lastResult.raw_text && (
                    <pre
                      style={{
                        margin: '8px 0 0 0',
                        padding: '8px 10px',
                        borderRadius: 8,
                        background: 'rgba(6, 10, 18, 0.7)',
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
                      {lastResult.raw_text}
                    </pre>
                  )}
                </div>
              )}
            </div>
          )}

          {/* Extracted Data & Flags */}
          {(Object.keys(extractedData).length > 0 || flags.length > 0) && (
            <div className="card" style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
              {Object.keys(extractedData).length > 0 && (
                <div>
                  <div
                    style={{
                      fontSize: 12,
                      fontWeight: 700,
                      textTransform: 'uppercase',
                      color: 'var(--text-muted)',
                      marginBottom: 8,
                    }}
                  >
                    Extracted Structured Data
                  </div>
                  <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
                    {Object.entries(extractedData).map(([k, v]) => (
                      <span key={k} className="pill">
                        <span style={{ color: 'var(--text-muted)' }}>{k}:</span>{' '}
                        {formatExtractedValue(v)}
                      </span>
                    ))}
                  </div>
                </div>
              )}

              {flags.length > 0 && (
                <div>
                  <div
                    style={{
                      fontSize: 12,
                      fontWeight: 700,
                      textTransform: 'uppercase',
                      color: '#f87171',
                      marginBottom: 8,
                      display: 'flex',
                      alignItems: 'center',
                      gap: 6,
                    }}
                  >
                    <AlertTriangle size={14} /> {schema.flagLabel || 'Red Flags'} ({flags.length})
                  </div>
                  <ul style={{ margin: 0, paddingLeft: 18, fontSize: 13, color: '#fecaca' }}>
                    {flags.map((flag) => (
                      <li key={flag}>{flag}</li>
                    ))}
                  </ul>
                </div>
              )}
            </div>
          )}
        </div>

        {/* Right Column: Live Checklist & Evidence */}
        <div className="card" style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
          <div
            style={{
              display: 'flex',
              justifyContent: 'space-between',
              alignItems: 'center',
              gap: 8,
            }}
          >
            <div>
              <div style={{ fontSize: 15, fontWeight: 700 }}>
                Live Checklist ({completedCount}/{checklist.length})
              </div>
              <div style={{ fontSize: 12, color: 'var(--text-muted)' }}>
                {progressPct}% complete · {photos.length} photo{photos.length === 1 ? '' : 's'}
              </div>
            </div>
            <div style={{ display: 'flex', gap: 8 }}>
              <button type="button" className="btn" onClick={onExportSession}>
                <FileJson size={14} /> Export JSON
              </button>
              <button
                type="button"
                className="btn btn-ghost"
                onClick={onResetSession}
                title="Reset checklist"
              >
                <RotateCcw size={14} />
              </button>
            </div>
          </div>

          <div className="progress-bar-track">
            <div className="progress-bar-fill" style={{ width: `${progressPct}%` }} />
          </div>

          <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
            {checklist.map((item) => (
              <div key={item.id} className={`checklist-item ${item.completed ? 'done' : ''}`}>
                <div
                  style={{
                    paddingTop: 2,
                    color: item.completed ? 'var(--success)' : 'var(--text-muted)',
                  }}
                >
                  <CheckCircle2 size={18} />
                </div>
                <div style={{ flex: 1 }}>
                  <div style={{ display: 'flex', justifyContent: 'space-between', gap: 8 }}>
                    <strong style={{ fontSize: 13 }}>{item.label}</strong>
                    <span style={{ fontSize: 11, color: 'var(--text-muted)' }}>
                      {item.category}
                    </span>
                  </div>
                  <div style={{ fontSize: 12, color: 'var(--text-muted)', marginTop: 3 }}>
                    {item.promptHint}
                  </div>
                  {item.extractedData && Object.keys(item.extractedData).length > 0 && (
                    <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6, marginTop: 8 }}>
                      {Object.entries(item.extractedData).map(([k, v]) => (
                        <span key={k} className="pill pill-green" style={{ fontSize: 11 }}>
                          {k}: {formatExtractedValue(v)}
                        </span>
                      ))}
                    </div>
                  )}
                </div>
              </div>
            ))}
          </div>
        </div>
      </div>
    </div>
  );
};
