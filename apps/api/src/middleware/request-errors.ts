export function isMalformedJsonError(error: unknown): boolean {
  if (!(error instanceof SyntaxError)) return false;
  return Reflect.get(error, "status") === 400 && Reflect.get(error, "type") === "entity.parse.failed";
}
