import type { AppLocale } from "@/interface";

export const DIFF_READY = "ageha-diff-ready";
export const DIFF_UPDATE = "ageha-diff-update";

export type DiffMode = "saved" | "file" | "text";

export interface DiffUpdate {
  revision: number;
  mode: DiffMode;
  original: string;
  current: string;
  originalPath: string;
  currentPath: string;
  locale: AppLocale;
}
