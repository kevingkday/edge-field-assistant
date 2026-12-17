import { describe, expect, it } from 'vitest';
import {
  createChecklistFromSchema,
  parseAndNormalizeStepResponse,
  parseModelJson,
  type FieldAppSchema,
} from '../index.js';

describe('parseModelJson', () => {
  it('parses clean valid JSON without flagging repair', () => {
    const raw = '{"detected_item":"Main Panel","checklist_item_id":"electrical_panel"}';
    const result = parseModelJson(raw);
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.repaired).toBe(false);
      expect(result.data).toEqual({
        detected_item: 'Main Panel',
        checklist_item_id: 'electrical_panel',
      });
    }
  });

  it('repairs accidental double braces ({{ "field": "val" }})', () => {
    const raw = '{{ "field": "val" }}';
    const result = parseModelJson(raw);
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.repaired).toBe(true);
      expect(result.data).toEqual({ field: 'val' });
    }
  });

  it('repairs nested double braces with inner objects', () => {
    const raw = '{{ "detected_item": "Panel", "extracted_data": { "amps": "200A" } }}';
    const result = parseModelJson(raw);
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.data).toEqual({
        detected_item: 'Panel',
        extracted_data: { amps: '200A' },
      });
    }
  });

  it('repairs unquoted keys and single-quoted values ({name: \'Sarah\'})', () => {
    const raw = "{name: 'Sarah', role: 'Inspector', active: True, notes: 'Sarah\\'s badge'}";
    const result = parseModelJson(raw);
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.repaired).toBe(true);
      expect(result.data).toEqual({
        name: 'Sarah',
        role: 'Inspector',
        active: true,
        notes: "Sarah's badge",
      });
    }
  });

  it('strips markdown fences, leading/trailing prose, and trailing commas', () => {
    const raw = [
      'Here is the extracted inspection data:',
      '```json',
      '{',
      '  "detected_item": "Fire Sprinkler Riser",',
      '  "checklist_item_id": "fire_protection",',
      '  "red_flags": ["Expired tag",],',
      '}',
      '```',
      'Let me know if you need anything else.',
    ].join('\n');

    const result = parseModelJson(raw);
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.data).toEqual({
        detected_item: 'Fire Sprinkler Riser',
        checklist_item_id: 'fire_protection',
        red_flags: ['Expired tag'],
      });
    }
  });

  it('salvages truncated JSON with missing closing braces', () => {
    const raw =
      '```json\n{"detected_item": "Main Electrical Panel", "checklist_item_id": "electrical_panel", "extracted_data": {"electrical_service": "200A Siemens"';
    const result = parseModelJson(raw);
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.repaired).toBe(true);
      expect(result.data).toEqual({
        detected_item: 'Main Electrical Panel',
        checklist_item_id: 'electrical_panel',
        extracted_data: { electrical_service: '200A Siemens' },
      });
    }
  });

  it('salvages truncated JSON cut off mid-string or at dangling key/colon', () => {
    const midString = '{"detected_item": "Panel", "spoken_feedback": "Captured 200A';
    const res1 = parseModelJson(midString);
    expect(res1.ok).toBe(true);
    if (res1.ok) {
      expect(res1.data.detected_item).toBe('Panel');
      expect(res1.data.spoken_feedback).toBe('Captured 200A');
    }

    const danglingColon = '{"detected_item": "Panel", "extracted_data":';
    const res2 = parseModelJson(danglingColon);
    expect(res2.ok).toBe(true);
    if (res2.ok) {
      expect(res2.data).toEqual({ detected_item: 'Panel' });
    }

    const danglingKey = '{"detected_item": "Panel", "next_rec';
    const res3 = parseModelJson(danglingKey);
    expect(res3.ok).toBe(true);
    if (res3.ok) {
      expect(res3.data).toEqual({ detected_item: 'Panel' });
    }
  });

  it('returns ok: false with rawText without throwing on plain OCR text', () => {
    const raw = 'SIEMENS 200A MAIN BREAKER\nCAT NO. P2040B1200\nSERIAL #88412';
    const result = parseModelJson(raw);
    expect(result.ok).toBe(false);
    expect(result.rawText).toBe(raw);
    if (!result.ok) {
      expect(result.error).toBeTruthy();
    }
  });

  it('produces a non-crashing raw-text fallback StepEvaluationResult when output is unparseable', () => {
    const schema: FieldAppSchema = {
      id: 'test-schema',
      version: '1.0.0',
      name: 'Test',
      description: 'Test',
      domain: 'test',
      persona: 'inspector',
      items: [
        {
          id: 'panel',
          label: 'Electrical Panel',
          category: 'Systems',
          promptHint: 'Snap panel',
        },
      ],
    };
    const checklist = createChecklistFromSchema(schema);
    const rawOcr = 'SIEMENS 200A MAIN BREAKER\nMODEL P2040B1200';
    const result = parseAndNormalizeStepResponse(
      rawOcr,
      checklist,
      'On-Device WebGPU',
      'local_webgpu',
      1234
    );

    expect(result.parse_fallback).toBe(true);
    expect(result.raw_text).toBe(rawOcr);
    expect(result.checklist_item_id).toBeNull();
    expect(result.extracted_data).toEqual({});
    expect(result.next_recommended_item).toBe('Electrical Panel');
  });

  it('repairs malformed JSON inside remote wrapper payloads', () => {
    const checklist = [
      {
        id: 'panel',
        label: 'Electrical Panel',
        category: 'Systems',
        promptHint: 'Snap panel',
        completed: false,
      },
    ];
    const result = parseAndNormalizeStepResponse(
      { response: "```json\n{{ detected_item: '200A Panel', checklist_item_id: 'panel', extracted_data: { amps: '200A' } }}\n```" },
      checklist,
      'MicroNode',
      'remote_vision',
      500
    );

    expect(result.parse_fallback).toBeUndefined();
    expect(result.detected_item).toBe('200A Panel');
    expect(result.checklist_item_id).toBe('panel');
    expect(result.extracted_data).toEqual({ amps: '200A' });
  });

  it('falls back to raw text card when model returns an empty JSON object {}', () => {
    const checklist = [
      {
        id: 'panel',
        label: 'Electrical Panel',
        category: 'Systems',
        promptHint: 'Snap panel',
        completed: false,
      },
    ];
    const result = parseAndNormalizeStepResponse(
      '{}',
      checklist,
      'On-Device WebGPU',
      'local_webgpu',
      900
    );

    expect(result.parse_fallback).toBe(true);
    expect(result.raw_text).toBe('{}');
  });

  it('hoists flat extracted JSON fields and auto-matches checklist_item_id via extractKeys', () => {
    const checklist = [
      {
        id: 'business_card_ocr',
        label: 'Business Card OCR & Spoken Lead Notes',
        category: 'Contact Capture',
        promptHint: 'Capture contact info',
        extractKeys: ['name', 'company', 'email', 'phone'],
        completed: false,
      },
    ];
    const result = parseAndNormalizeStepResponse(
      '{"name":"John Smith","company":"Acme Solar","email":"john@acme.com","phone":"555-555-5555"}',
      checklist,
      'On-Device WebGPU',
      'local_webgpu',
      1500
    );

    expect(result.parse_fallback).toBeUndefined();
    expect(result.checklist_item_id).toBe('business_card_ocr');
    expect(result.detected_item).toBe('Business Card OCR & Spoken Lead Notes');
    expect(result.extracted_data).toEqual({
      name: 'John Smith',
      company: 'Acme Solar',
      email: 'john@acme.com',
      phone: '555-555-5555',
    });
  });

  it('unwraps arbitrary single-key wrapper objects and trims whitespace in extracted keys', () => {
    const checklist = [
      {
        id: 'business_card_ocr',
        label: 'Business Card OCR & Spoken Lead Notes',
        category: 'Contact Capture',
        promptHint: 'Capture contact info',
        extractKeys: ['name', 'company', 'email', 'phone'],
        completed: false,
      },
    ];
    const result = parseAndNormalizeStepResponse(
      '{"-1033203535": {"type": "contact", "name": "John Smith", " company": "Acme Solar", "email": "john@acme.com", "phone": "555-555-5555"}}',
      checklist,
      'On-Device WebGPU',
      'local_webgpu',
      21588
    );

    expect(result.parse_fallback).toBeUndefined();
    expect(result.checklist_item_id).toBe('business_card_ocr');
    expect(result.extracted_data).toEqual({
      type: 'contact',
      name: 'John Smith',
      company: 'Acme Solar',
      email: 'john@acme.com',
      phone: '555-555-5555',
    });
  });

  it('hoists nested checklist-matching object from noisy multi-key mobile WebGPU output', () => {
    const checklist = [
      {
        id: 'business_card_ocr',
        label: 'Business Card OCR & Spoken Lead Notes',
        category: 'Contact Capture',
        promptHint: 'Capture contact info',
        extractKeys: ['name', 'company', 'email', 'phone', 'notes'],
        completed: false,
      },
    ];
    const noisyRaw = JSON.stringify({
      '-1': '1.1.1.1',
      '1.1.1.1': {
        name: 'John Smith',
        company: 'Acme Solar',
        email: 'john@acme.com',
        phone: '555-555-5555',
        notes: '',
      },
      '2.2.2.2': { point_of_contact: 'N/A' },
      '3.3.3.3': { '-3.3.3.3': { '-3.3.3.3': 'N/A' }, '3.3.3.3': 'N/A' },
    });

    const result = parseAndNormalizeStepResponse(
      noisyRaw,
      checklist,
      'On-Device WebGPU',
      'local_webgpu',
      47592
    );

    expect(result.parse_fallback).toBeUndefined();
    expect(result.checklist_item_id).toBe('business_card_ocr');
    expect(result.detected_item).toBe('Business Card OCR & Spoken Lead Notes');
    expect(result.extracted_data).toEqual({
      name: 'John Smith',
      company: 'Acme Solar',
      email: 'john@acme.com',
      phone: '555-555-5555',
    });
  });

  it('salvages valid key-value pairs from malformed tuple-like JSON objects', () => {
    const checklist = [
      {
        id: 'electrical_panel',
        label: 'Main Electrical Panel & Amperage',
        category: 'Protection / Systems',
        promptHint: 'Capture main breaker amperage and manufacturer.',
        extractKeys: ['electrical_service'],
        completed: false,
      },
    ];
    const malformed =
      '{"-1": "Electrical Panel", "1": "30113525012522", "false", {" electrical_service": "Multi-line, 10-100A", "  "  "  "  ", "  ", "  "}, [], "no significant details", "1", "1"}';

    const result = parseAndNormalizeStepResponse(
      malformed,
      checklist,
      'On-Device WebGPU',
      'local_webgpu',
      34804
    );

    expect(result.parse_fallback).toBeUndefined();
    expect(result.checklist_item_id).toBe('electrical_panel');
    expect(result.detected_item).toBe('Main Electrical Panel & Amperage');
    expect(result.extracted_data).toEqual({
      electrical_service: 'Multi-line, 10-100A',
    });
  });
});
