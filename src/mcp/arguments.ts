export class McpToolError extends Error {
  constructor(message: string, public readonly details?: Record<string, unknown>) {
    super(message);
    this.name = 'McpToolError';
  }
}

export function boundedInteger(
  value: unknown,
  name: string,
  minimum: number,
  maximum = Number.MAX_SAFE_INTEGER,
): number {
  if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < minimum || value > maximum) {
    throw new McpToolError(`${name} must be an integer from ${minimum} to ${maximum}.`);
  }
  return value;
}

export function assertArgumentKeys(args: Record<string, unknown>, allowed: readonly string[]): void {
  const unknown = Object.keys(args).filter((key) => !allowed.includes(key));
  if (unknown.length > 0) {
    throw new McpToolError('Unsupported arguments.', { arguments: unknown, allowed });
  }
}

export function optionalString(value: unknown, name: string): string | undefined {
  if (value === undefined || typeof value === 'string') return value;
  throw new McpToolError(`${name} must be a string.`);
}

export function optionalInteger(value: unknown, name: string): number | undefined {
  if (value === undefined) return undefined;
  if (typeof value !== 'number' || !Number.isSafeInteger(value)) {
    throw new McpToolError(`${name} must be an integer.`);
  }
  return value;
}

export function objectField(value: unknown, field: string): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new McpToolError(`${field} must be an object.`);
  return value as Record<string, unknown>;
}

// A retry produces the same legal ID without storing a second request log.
export async function creationId(requestId: unknown, prefix: 'custom' | 'material' | 'tabdoc' | 'folder' | 'seq') {
  if (typeof requestId !== 'string' || !/^[A-Za-z0-9][A-Za-z0-9_.:-]{0,127}$/.test(requestId)) {
    throw new McpToolError('Use a unique requestId of 1–128 letters, digits, dots, colons, underscores or hyphens.');
  }
  const hash = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(requestId));
  const hex = Array.from(new Uint8Array(hash), (n) => n.toString(16).padStart(2, '0')).join('');
  return `${prefix}-${hex}`;
}
