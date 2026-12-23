export const DEFAULT_FLASHBACK_ZOOM = 1;
export const MIN_FLASHBACK_ZOOM = 1;
export const MAX_FLASHBACK_ZOOM = 3;
export const DEFAULT_FLASHBACK_FOCUS = 50;

export interface FlashbackFraming {
  zoom: number;
  focusX: number;
  focusY: number;
}

function finiteNumber(value: unknown): number | null {
  if (typeof value === 'number' && Number.isFinite(value)) return value;
  return null;
}

export function clampFlashbackZoom(value: unknown): number {
  const n = finiteNumber(value);
  if (n === null) return DEFAULT_FLASHBACK_ZOOM;
  return Math.round(Math.min(MAX_FLASHBACK_ZOOM, Math.max(MIN_FLASHBACK_ZOOM, n)) * 100) / 100;
}

export function clampFlashbackFocus(value: unknown): number {
  const n = finiteNumber(value);
  if (n === null) return DEFAULT_FLASHBACK_FOCUS;
  return Math.round(Math.min(100, Math.max(0, n)));
}

export function normalizeFlashbackFraming(raw: {
  zoom?: unknown;
  focusX?: unknown;
  focusY?: unknown;
}): FlashbackFraming {
  return {
    zoom: clampFlashbackZoom(raw.zoom),
    focusX: clampFlashbackFocus(raw.focusX),
    focusY: clampFlashbackFocus(raw.focusY),
  };
}

export function hasCustomFlashbackFraming(framing: FlashbackFraming): boolean {
  return (
    framing.zoom !== DEFAULT_FLASHBACK_ZOOM ||
    framing.focusX !== DEFAULT_FLASHBACK_FOCUS ||
    framing.focusY !== DEFAULT_FLASHBACK_FOCUS
  );
}
