import type { DocumentMode } from "@/interface";

export const VIEWER_READY = "ageha-viewer-ready";
export const VIEWER_UPDATE = "ageha-viewer-update";

export interface ViewerRender {
  mode: DocumentMode;
  html: string;
  documentKey: string;
}

export interface ViewerUpdate extends ViewerRender {
  revision: number;
}
