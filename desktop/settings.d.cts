export const NAME: string;
export function readSettings(file: string): Record<string, string | undefined>;
export function saveBaseUrl(file: string, value: unknown): string;
