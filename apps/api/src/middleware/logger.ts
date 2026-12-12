type LogContext = Record<string, string | number | undefined>;

export function logError(event: string, context: LogContext): void {
  console.error(JSON.stringify({
    timestamp: new Date().toISOString(),
    level: "error",
    event,
    ...context,
  }));
}
