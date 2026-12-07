import React, { useMemo, useState } from 'react';
import { ArrowRight, Download, Server, Sparkles, X } from 'lucide-react';
import type { FieldAppSchema, FieldSchemaItem } from '@edge-field-assistant/core';

interface QuickChecklistWizardProps {
  isOpen: boolean;
  onClose: () => void;
  onCreateAndTest: (schema: FieldAppSchema) => Promise<void> | void;
  onRequestMicroNodeWithSchema?: (schema: FieldAppSchema) => void;
}

interface PresetExample {
  label: string;
  workflowName: string;
  itemsText: string;
  redFlags: string;
}

const PRESET_EXAMPLES: PresetExample[] = [
  {
    label: 'House Painting Estimate',
    workflowName: 'Exterior House Painting Estimate',
    itemsText: [
      'Siding condition & material (wood, stucco, fiber cement)',
      'Trim, fascia, soffits & exterior doors',
      'Surface prep needed (scraping, caulking, priming)',
      'Ladder, steep pitch, or scaffolding access',
      'Estimated coat count & color changes',
    ].join('\n'),
    redFlags: 'Wood rot, pre-1978 lead paint risk, active water intrusion, wasp nests or power lines',
  },
  {
    label: 'First Nation Housing Inspection',
    workflowName: 'Community Housing & Asset Inspection',
    itemsText: [
      'Exterior envelope, roof & drainage condition',
      'Heating, ventilation & mechanical systems',
      'Plumbing, hot water tank & moisture checks',
      'Electrical panel, smoke & CO detectors',
      'Interior walls, windows, doors & accessibility',
    ].join('\n'),
    redFlags: 'Mold or moisture damage, missing smoke/CO alarms, electrical hazard, urgent winterization repair',
  },
  {
    label: 'Lands & Stewardship Patrol',
    workflowName: 'Guardian Field & Stewardship Log',
    itemsText: [
      'Site location, access & weather conditions',
      'Waterway, culvert, or habitat observations',
      'Wildlife, fish, or forestry notes',
      'Infrastructure, signage, or trail condition',
    ].join('\n'),
    redFlags: 'Culvert washout, erosion or landslide risk, unauthorized activity, environmental spill',
  },
];

function slugify(input: string, fallback: string): string {
  const cleaned = input
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 48);
  return cleaned || fallback;
}

function buildSchemaFromPlainEnglish(
  workflowName: string,
  itemsText: string,
  redFlagsText: string
): FieldAppSchema | null {
  const name = workflowName.trim();
  const lines = itemsText
    .split(/\r?\n/)
    .map((line) => line.replace(/^[-*•\d.)\s]+/, '').trim())
    .filter(Boolean);

  if (!name || lines.length === 0) return null;

  const redFlags = redFlagsText.trim();
  const id = `custom-${slugify(name, 'checklist')}`;

  const items: FieldSchemaItem[] = lines.map((label, idx) => {
    const keyBase = slugify(label, `item_${idx + 1}`).replace(/-/g, '_').slice(0, 32);
    return {
      id: `${keyBase}_${idx + 1}`,
      label,
      category: 'Field Check',
      promptHint: redFlags
        ? `Inspect "${label}". Extract key observations and note any red flags (${redFlags}).`
        : `Inspect "${label}" from the photo and voice note and extract key observations.`,
      extractKeys: [keyBase],
      required: true,
    };
  });

  return {
    id,
    version: '1.0.0',
    name,
    description: redFlags
      ? `Custom checklist for ${name}. Watch for: ${redFlags}.`
      : `Custom plain-English field checklist for ${name}.`,
    domain: 'custom',
    persona: `${name} field assistant`,
    flagLabel: 'Red Flags',
    items,
  };
}

export function downloadSchemaJsonFile(schema: FieldAppSchema): void {
  const blob = new Blob([JSON.stringify(schema, null, 2)], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `${schema.id}.json`;
  a.click();
  URL.revokeObjectURL(url);
}

export const QuickChecklistWizard: React.FC<QuickChecklistWizardProps> = ({
  isOpen,
  onClose,
  onCreateAndTest,
  onRequestMicroNodeWithSchema,
}) => {
  const [workflowName, setWorkflowName] = useState('');
  const [itemsText, setItemsText] = useState('');
  const [redFlags, setRedFlags] = useState('');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const generatedSchema = useMemo(
    () => buildSchemaFromPlainEnglish(workflowName, itemsText, redFlags),
    [workflowName, itemsText, redFlags]
  );

  if (!isOpen) return null;

  const applyPreset = (preset: PresetExample) => {
    setWorkflowName(preset.workflowName);
    setItemsText(preset.itemsText);
    setRedFlags(preset.redFlags);
    setError(null);
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    if (!generatedSchema) {
      setError('Enter a workflow name and at least one checklist item (one per line).');
      return;
    }
    setSaving(true);
    try {
      await onCreateAndTest(generatedSchema);
      onClose();
    } finally {
      setSaving(false);
    }
  };

  const handleDownload = () => {
    setError(null);
    if (!generatedSchema) {
      setError('Enter a workflow name and at least one checklist item first.');
      return;
    }
    downloadSchemaJsonFile(generatedSchema);
  };

  const handleRequestDemo = async () => {
    setError(null);
    if (!generatedSchema) {
      setError('Enter a workflow name and at least one checklist item first.');
      return;
    }
    await onCreateAndTest(generatedSchema);
    onClose();
    onRequestMicroNodeWithSchema?.(generatedSchema);
  };

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="modal-panel" onClick={(e) => e.stopPropagation()} style={{ maxWidth: 620 }}>
        <div
          style={{
            display: 'flex',
            justifyContent: 'space-between',
            alignItems: 'flex-start',
            gap: 12,
            marginBottom: 14,
          }}
        >
          <div>
            <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 4 }}>
              <Sparkles size={18} style={{ color: '#38bdf8' }} />
              <h2 style={{ margin: 0, fontSize: 18 }}>Create Your Own Checklist</h2>
            </div>
            <p style={{ margin: 0, fontSize: 13, color: 'var(--text-muted)' }}>
              Type your job steps in plain English—no JSON needed. TwinRover builds the template
              automatically and saves it privately in your browser so you can test it right now.
            </p>
          </div>
          <button type="button" className="btn btn-ghost" onClick={onClose} aria-label="Close">
            <X size={16} />
          </button>
        </div>

        {/* Quick-fill starter presets */}
        <div style={{ marginBottom: 14 }}>
          <div style={{ fontSize: 11.5, color: 'var(--text-muted)', marginBottom: 6, fontWeight: 600 }}>
            TRY AN EXAMPLE (1-CLICK FILL):
          </div>
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
            {PRESET_EXAMPLES.map((preset) => (
              <button
                key={preset.label}
                type="button"
                className="mode-sub-pill"
                onClick={() => applyPreset(preset)}
              >
                {preset.label}
              </button>
            ))}
          </div>
        </div>

        <form onSubmit={handleSubmit} style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
          <div>
            <label className="field-label" htmlFor="quick-wf-name">
              1. Workflow or Job Name *
            </label>
            <input
              id="quick-wf-name"
              className="input"
              type="text"
              placeholder="e.g., Exterior House Painting Estimate"
              value={workflowName}
              onChange={(e) => setWorkflowName(e.target.value)}
              required
            />
          </div>

          <div>
            <label className="field-label" htmlFor="quick-wf-items">
              2. Checklist Items (one per line — 3 to 6 items works best) *
            </label>
            <textarea
              id="quick-wf-items"
              className="textarea"
              rows={5}
              placeholder={
                'Siding condition & material\nTrim, fascia & exterior doors\nPrep work, scraping & repairs\nLadder or scaffolding access'
              }
              value={itemsText}
              onChange={(e) => setItemsText(e.target.value)}
              required
            />
          </div>

          <div>
            <label className="field-label" htmlFor="quick-wf-flags">
              3. Red Flags to Watch For (optional)
            </label>
            <input
              id="quick-wf-flags"
              className="input"
              type="text"
              placeholder="e.g., Wood rot, pre-1978 lead paint risk, water damage"
              value={redFlags}
              onChange={(e) => setRedFlags(e.target.value)}
            />
          </div>

          {generatedSchema && (
            <div
              style={{
                fontSize: 12,
                color: '#34d399',
                background: 'rgba(16, 185, 129, 0.08)',
                border: '1px solid rgba(16, 185, 129, 0.3)',
                borderRadius: 10,
                padding: '8px 12px',
              }}
            >
              Ready: <strong>{generatedSchema.name}</strong> ({generatedSchema.items.length} checklist{' '}
              {generatedSchema.items.length === 1 ? 'item' : 'items'}) • Saved locally to this
              device
            </div>
          )}

          {error && <div style={{ fontSize: 12, color: '#f87171' }}>{error}</div>}

          <div
            style={{
              display: 'flex',
              flexWrap: 'wrap',
              justifyContent: 'space-between',
              alignItems: 'center',
              gap: 8,
              marginTop: 4,
            }}
          >
            <button
              type="button"
              className="btn"
              onClick={handleDownload}
              disabled={!generatedSchema}
            >
              <Download size={14} /> Download JSON
            </button>

            <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
              {onRequestMicroNodeWithSchema && generatedSchema && (
                <button
                  type="button"
                  className="btn"
                  onClick={handleRequestDemo}
                  title="Send this checklist to Ocean Falls for a tailored MicroNode team demo"
                >
                  <Server size={14} /> Send for Team Demo
                </button>
              )}
              <button
                type="submit"
                className="btn btn-primary"
                disabled={saving || !generatedSchema}
              >
                {saving ? 'Loading...' : 'Create & Test Now'} <ArrowRight size={14} />
              </button>
            </div>
          </div>
        </form>
      </div>
    </div>
  );
};
