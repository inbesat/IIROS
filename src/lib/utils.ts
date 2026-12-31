/** Joins class names, dropping falsy values. Keeps the UI components free of extra runtime dependencies. */
export function cn(...inputs: (string | false | null | undefined)[]): string {
  return inputs.filter(Boolean).join(" ");
}
