export class McpToolError extends Error {
  constructor(message: string, public readonly details?: Record<string, unknown>) {
    super(message);
    this.name = 'McpToolError';
  }
}

export function boundedInteger(
  value: number,
  name: string,
  minimum: number,
  maximum = Number.MAX_SAFE_INTEGER,
): number {
  if (!Number.isSafeInteger(value) || value < minimum || value > maximum) {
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
