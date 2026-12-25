// The types of scripts/ci-plan.mjs, which is plain JavaScript so that CI can run it before anything is installed.
export const PARTS: Record<"static" | "scenarios" | "fuzz", RegExp[]>;
export function inputs(part: keyof typeof PARTS, files: string[]): string[];
export function fingerprint(part: keyof typeof PARTS, files: string[]): string;
export function fuzzCallers(text: string | undefined): string[];
