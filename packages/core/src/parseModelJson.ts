/**
 * Resilient JSON extraction and repair for small on-device & remote VLM outputs.
 *
 * Handles common model formatting quirks:
 * - Markdown code fences (```json ... ```) and leading/trailing prose
 * - Accidental double braces ({{ ... }}) that trigger "Expected property name or '}' at position 1"
 * - Single-quoted keys and string values ({'a': 'b'})
 * - Unquoted object keys ({name: 'Sarah'})
 * - Trailing commas before } or ]
 * - Truncated JSON objects (unclosed strings, dangling keys/colons, missing closing braces)
 */

export type ParseModelJsonResult =
  | {
      ok: true;
      data: Record<string, unknown>;
      repaired: boolean;
      rawText: string;
    }
  | {
      ok: false;
      data: null;
      repaired: false;
      rawText: string;
      error: string;
    };

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

/**
 * Extracts the most likely JSON object substring from raw model text,
 * stripping markdown code fences and surrounding prose.
 */
function extractCandidate(rawText: string): string | null {
  const trimmed = rawText.trim();
  if (!trimmed) return null;

  // Prefer content inside a fenced markdown block if it contains an opening brace
  const closedFenceMatch = trimmed.match(/```(?:json|jsonc|javascript|js)?\s*([\s\S]*?)```/i);
  let source = trimmed;
  if (closedFenceMatch && closedFenceMatch[1].includes('{')) {
    source = closedFenceMatch[1].trim();
  } else {
    // Handle unclosed opening fence (e.g., truncated model output)
    source = trimmed
      .replace(/^[\s\S]*?```(?:json|jsonc|javascript|js)?\s*/i, (match) =>
        match.includes('{') ? match : ''
      )
      .replace(/```\s*$/i, '')
      .trim();
  }

  const firstBrace = source.indexOf('{');
  if (firstBrace === -1) return null;

  const fromBrace = source.slice(firstBrace);

  // If the object is balanced, slice exactly to its matching closing brace
  // so trailing prose (even containing stray braces) is discarded.
  let depth = 0;
  let inString: '"' | "'" | null = null;
  let escaped = false;
  let balancedEnd = -1;

  for (let i = 0; i < fromBrace.length; i++) {
    const ch = fromBrace[i];
    if (inString) {
      if (escaped) {
        escaped = false;
      } else if (ch === '\\') {
        escaped = true;
      } else if (ch === inString) {
        inString = null;
      }
      continue;
    }

    if (ch === '"' || ch === "'") {
      inString = ch;
    } else if (ch === '{') {
      depth++;
    } else if (ch === '}') {
      depth--;
      if (depth === 0) {
        balancedEnd = i;
        break;
      }
    }
  }

  if (balancedEnd !== -1) {
    return fromBrace.slice(0, balancedEnd + 1);
  }

  // Unbalanced (likely truncated or extra outer brace); keep through the end
  // so repair/truncation salvage can inspect everything.
  return fromBrace.trim();
}

/**
 * Unwraps accidental double/nested outer braces like `{{ "field": "val" }}`.
 */
function unwrapDoubleBraces(input: string): string {
  let text = input.trim();
  while (/^\{\s*\{/.test(text)) {
    // Strip one leading `{`
    text = text.slice(1).trimStart();
    // Strip one matching trailing `}` if present
    if (text.endsWith('}')) {
      text = text.slice(0, -1).trimEnd();
    }
  }
  return text;
}

/**
 * Repairs common non-strict JSON syntax in a single stateful pass:
 * - Converts single-quoted strings to double-quoted strings
 * - Escapes raw newlines inside strings
 * - Quotes unquoted object keys
 * - Normalizes Python literals (True/False/None) and undefined
 * - Strips line/block comments outside strings
 * - Removes trailing commas before } or ]
 */
function repairJsonSyntax(input: string): string {
  const unwrapped = unwrapDoubleBraces(input);
  let out = '';
  const stack: Array<'{' | '['> = [];
  let expectKey = false;
  let i = 0;
  const n = unwrapped.length;

  const skipWhitespaceAndComments = () => {
    while (i < n) {
      const ch = unwrapped[i];
      if (/\s/.test(ch)) {
        out += ch;
        i++;
      } else if (ch === '/' && unwrapped[i + 1] === '/') {
        i += 2;
        while (i < n && unwrapped[i] !== '\n') i++;
      } else if (ch === '/' && unwrapped[i + 1] === '*') {
        i += 2;
        while (i < n && !(unwrapped[i] === '*' && unwrapped[i + 1] === '/')) i++;
        if (i < n) i += 2;
      } else {
        break;
      }
    }
  };

  while (i < n) {
    skipWhitespaceAndComments();
    if (i >= n) break;

    const ch = unwrapped[i];

    // Double-quoted string
    if (ch === '"') {
      out += '"';
      i++;
      while (i < n) {
        const c = unwrapped[i];
        if (c === '\\') {
          if (i + 1 < n) {
            out += c + unwrapped[i + 1];
            i += 2;
          } else {
            out += '\\\\';
            i++;
          }
        } else if (c === '"') {
          out += '"';
          i++;
          break;
        } else if (c === '\n') {
          out += '\\n';
          i++;
        } else if (c === '\r') {
          out += '\\r';
          i++;
        } else {
          out += c;
          i++;
        }
      }
      expectKey = false;
      continue;
    }

    // Single-quoted string -> double-quoted string
    if (ch === "'") {
      out += '"';
      i++;
      while (i < n) {
        const c = unwrapped[i];
        if (c === '\\') {
          if (i + 1 < n) {
            const next = unwrapped[i + 1];
            if (next === "'") {
              out += "'";
            } else {
              out += '\\' + next;
            }
            i += 2;
          } else {
            out += '\\\\';
            i++;
          }
        } else if (c === "'") {
          out += '"';
          i++;
          break;
        } else if (c === '"') {
          out += '\\"';
          i++;
        } else if (c === '\n') {
          out += '\\n';
          i++;
        } else if (c === '\r') {
          out += '\\r';
          i++;
        } else {
          out += c;
          i++;
        }
      }
      expectKey = false;
      continue;
    }

    if (ch === '{') {
      stack.push('{');
      out += '{';
      i++;
      expectKey = true;
      continue;
    }

    if (ch === '[') {
      stack.push('[');
      out += '[';
      i++;
      expectKey = false;
      continue;
    }

    if (ch === '}' || ch === ']') {
      // Remove trailing comma before closing delimiter
      out = out.replace(/,\s*$/, '');
      if (stack.length > 0) stack.pop();
      out += ch;
      i++;
      expectKey = false;
      continue;
    }

    if (ch === ',') {
      out += ',';
      i++;
      expectKey = stack[stack.length - 1] === '{';
      continue;
    }

    if (ch === ':') {
      out += ':';
      i++;
      expectKey = false;
      continue;
    }

    // Unquoted object key (e.g. `{name: "Sarah"}`)
    if (expectKey && /[A-Za-z_$]/.test(ch)) {
      const start = i;
      while (i < n && /[A-Za-z0-9_$-]/.test(unwrapped[i])) i++;
      const ident = unwrapped.slice(start, i);
      // Peek ahead past whitespace to confirm this is followed by `:`
      let peek = i;
      while (peek < n && /\s/.test(unwrapped[peek])) peek++;
      if (unwrapped[peek] === ':') {
        out += `"${ident}"`;
      } else {
        out += ident;
      }
      expectKey = false;
      continue;
    }

    // Bare literals (Python True/False/None, JS undefined)
    if (!expectKey && /[A-Za-z]/.test(ch)) {
      const start = i;
      while (i < n && /[A-Za-z0-9_]/.test(unwrapped[i])) i++;
      const word = unwrapped.slice(start, i);
      if (word === 'True') out += 'true';
      else if (word === 'False') out += 'false';
      else if (word === 'None' || word === 'undefined') out += 'null';
      else out += word;
      continue;
    }

    out += ch;
    i++;
  }

  // Final trailing comma cleanup before any closing bracket/brace
  return out.replace(/,(\s*[}\]])/g, '$1').trim();
}

/**
 * Attempts to close a truncated JSON object so already-generated fields are salvaged.
 */
function closeTruncatedJson(repaired: string): string {
  const stack: Array<'{' | '['> = [];
  let inString = false;
  let escaped = false;

  for (let i = 0; i < repaired.length; i++) {
    const ch = repaired[i];
    if (inString) {
      if (escaped) {
        escaped = false;
      } else if (ch === '\\') {
        escaped = true;
      } else if (ch === '"') {
        inString = false;
      }
      continue;
    }

    if (ch === '"') {
      inString = true;
    } else if (ch === '{' || ch === '[') {
      stack.push(ch);
    } else if (ch === '}' && stack[stack.length - 1] === '{') {
      stack.pop();
    } else if (ch === ']' && stack[stack.length - 1] === '[') {
      stack.pop();
    }
  }

  let closed = repaired;
  if (inString) {
    if (escaped) {
      closed = closed.slice(0, -1);
    }
    closed += '"';
  }

  // Strip trailing incomplete object properties (dangling key or `key:` with no value)
  closed = closed.trimEnd();
  // Remove trailing comma
  closed = closed.replace(/,\s*$/, '');
  // Remove trailing `"key":` with no value
  closed = closed.replace(/,\s*"(?:\\.|[^"\\])*"\s*:\s*$/, '');
  closed = closed.replace(/\{\s*"(?:\\.|[^"\\])*"\s*:\s*$/, '{');
  // Remove trailing dangling `"key"` with no colon inside an object
  if (stack[stack.length - 1] === '{') {
    closed = closed.replace(/,\s*"(?:\\.|[^"\\])*"\s*$/, '');
    closed = closed.replace(/\{\s*"(?:\\.|[^"\\])*"\s*$/, '{');
  }
  // Remove trailing comma again after stripping incomplete member
  closed = closed.replace(/,\s*$/, '');

  // Close all open containers in reverse order
  for (let j = stack.length - 1; j >= 0; j--) {
    closed += stack[j] === '{' ? '}' : ']';
  }

  return closed;
}

/**
 * Last-resort generic salvage for severely malformed JSON objects where the model
 * dropped colons or emitted stray bare strings (e.g. `{"-1": "Panel", "false", {"electrical_service": "200A", " "}}`).
 * Scans for well-formed `"key": value` pairs with alphabetic keys.
 */
function salvageKeyValuePairs(repaired: string): Record<string, unknown> | null {
  const result: Record<string, unknown> = {};
  const pairRegex =
    /"((?:\\.|[^"\\])+)"\s*:\s*("(?:\\.|[^"\\])*"|-?\d+(?:\.\d+)?(?:[eE][+-]?\d+)?|true|false|null|\[[^[\]]*\])/g;

  let match: RegExpExecArray | null;
  while ((match = pairRegex.exec(repaired)) !== null) {
    const rawKey = match[1].trim();
    // Skip empty, whitespace-only, or purely numeric/punctuation keys (e.g. "-1", "1")
    if (!rawKey || !/[A-Za-z]/.test(rawKey)) continue;
    try {
      const val = JSON.parse(match[2]);
      if (val !== null && val !== undefined && val !== '') {
        result[rawKey] = val;
      }
    } catch {
      // ignore unparseable value fragment
    }
  }

  return Object.keys(result).length > 0 ? result : null;
}

/**
 * Extracts and repairs a JSON object from raw model text output.
 * Never throws; returns `{ ok: false, rawText, error }` when the text cannot be parsed.
 */
export function parseModelJson(rawInput: unknown): ParseModelJsonResult {
  const rawText = typeof rawInput === 'string' ? rawInput.trim() : '';
  if (!rawText) {
    return {
      ok: false,
      data: null,
      repaired: false,
      rawText: '',
      error: 'Model returned empty output.',
    };
  }

  const candidate = extractCandidate(rawText);
  if (!candidate) {
    return {
      ok: false,
      data: null,
      repaired: false,
      rawText,
      error: 'Model output did not contain a JSON object.',
    };
  }

  // 1. Direct parse fast path
  try {
    const direct = JSON.parse(candidate);
    if (isPlainObject(direct)) {
      return {
        ok: true,
        data: direct,
        repaired: candidate !== rawText,
        rawText,
      };
    }
  } catch {
    // Proceed to repair pass
  }

  // 2. Syntax repair pass
  const repaired = repairJsonSyntax(candidate);
  let lastError = 'Failed to parse model JSON output.';
  try {
    const parsed = JSON.parse(repaired);
    if (isPlainObject(parsed)) {
      return {
        ok: true,
        data: parsed,
        repaired: true,
        rawText,
      };
    }
    lastError = 'Model returned JSON that is not an object.';
  } catch (err) {
    lastError = err instanceof Error ? err.message : lastError;
  }

  // 3. Truncated JSON salvage pass
  const closed = closeTruncatedJson(repaired);
  try {
    const salvaged = JSON.parse(closed);
    if (isPlainObject(salvaged) && Object.keys(salvaged).length > 0) {
      return {
        ok: true,
        data: salvaged,
        repaired: true,
        rawText,
      };
    }
  } catch (err) {
    lastError = err instanceof Error ? err.message : lastError;
  }

  // 4. Generic key-value pair salvage for tuple-like malformed objects
  const kvSalvaged = salvageKeyValuePairs(repaired);
  if (kvSalvaged) {
    return {
      ok: true,
      data: kvSalvaged,
      repaired: true,
      rawText,
    };
  }

  return {
    ok: false,
    data: null,
    repaired: false,
    rawText,
    error: lastError,
  };
}
