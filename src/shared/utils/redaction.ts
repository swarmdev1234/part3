const SENSITIVE_KEY_PATTERN =
  /^(token|access_?token|refresh_?token|auth_?token|service_?token|secret|client_?secret|webhook_?secret|password|passwd|pwd|api_?key|gemini_?api_?key|model_?api_?key|private_?key|authorization|cookie|set-cookie|credential|credentials|github_installation_token)$/i;

const SENSITIVE_KEY_SUBSTRING =
  /(secret|password|passwd|private_?key|api_?key|access_?token|refresh_?token|auth_?token|service_?token|installation_?token|authorization)/i;

const SECRET_VALUE_PATTERNS: Array<{ regex: RegExp; replacement: string }> = [
  {
    regex: /-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*?-----END [A-Z ]*PRIVATE KEY-----/g,
    replacement: '[REDACTED_PRIVATE_KEY]',
  },
  {
    regex: /\b(?:ghs|ghp|gho|ghu|ghr)_[A-Za-z0-9_]{8,}\b/g,
    replacement: '[REDACTED_GITHUB_TOKEN]',
  },
  {
    regex: /\bgithub_pat_[A-Za-z0-9_]{12,}\b/g,
    replacement: '[REDACTED_GITHUB_PAT]',
  },
  {
    regex: /\bmock_ghs_[A-Za-z0-9_-]{8,}\b/g,
    replacement: '[REDACTED_MOCK_TOKEN]',
  },
  {
    regex: /\bAIza[0-9A-Za-z\-_]{20,}\b/g,
    replacement: '[REDACTED_GOOGLE_API_KEY]',
  },
  {
    regex: /\bsk-[A-Za-z0-9\-_]{16,}\b/g,
    replacement: '[REDACTED_API_KEY]',
  },
  {
    regex: /(https?:\/\/[^:\s/@]+:)([^@\s]+)(@)/gi,
    replacement: '$1[REDACTED]$3',
  },
  {
    regex: /\b(Bearer\s+)[A-Za-z0-9\-._~+/]+=*\b/gi,
    replacement: '$1[REDACTED]',
  },
];

export function redactString(input: string): string {
  let output = input;
  for (const { regex, replacement } of SECRET_VALUE_PATTERNS) {
    output = output.replace(regex, replacement);
  }
  return output;
}

export function isSensitiveKey(key: string): boolean {
  return SENSITIVE_KEY_PATTERN.test(key) || SENSITIVE_KEY_SUBSTRING.test(key);
}

export function redactValue(value: unknown, depth = 0): unknown {
  if (depth > 8) {
    return '[TRUNCATED_DEPTH]';
  }
  if (typeof value === 'string') {
    return redactString(value);
  }
  if (Array.isArray(value)) {
    return value.map((item) => redactValue(item, depth + 1));
  }
  if (value !== null && typeof value === 'object') {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      if (isSensitiveKey(k)) {
        out[k] = '[REDACTED]';
      } else {
        out[k] = redactValue(v, depth + 1);
      }
    }
    return out;
  }
  return value;
}

export function redactRecord(record: Record<string, unknown>): Record<string, unknown> {
  return redactValue(record) as Record<string, unknown>;
}
