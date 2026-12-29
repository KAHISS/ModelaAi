export const NAME: string;
export function bringOldData(from: string, to: string): boolean;
export function readSettings(file: string): Record<string, string | undefined>;
export function saveBaseUrl(file: string, value: unknown): string;
