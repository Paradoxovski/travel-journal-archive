import type {
  FlashbackConfig,
  FlashbackMediaItem,
  FlashbackPreset,
} from '../../types/blocks';

export interface FlashbackPresetSpec {
  id: FlashbackPreset;
  label: string;
  startMs: number;
  endMs: number;
}

/**
 * 三档影院级回忆闪回节奏曲线
 * - slow（慢镜）：从容凝视，适合静谧风景与长途记忆
 * - cinema（影院）：由慢渐快再落定，平衡情绪与阅读期待
 * - fast（快闪）：轻快回放，保留清晰辨识下限避免光敏闪烁
 */
export const FLASHBACK_PRESETS: Record<FlashbackPreset, FlashbackPresetSpec> = {
  slow: {
    id: 'slow',
    label: '慢镜',
    startMs: 1850,
    endMs: 1150,
  },
  cinema: {
    id: 'cinema',
    label: '影院',
    startMs: 1350,
    endMs: 680,
  },
  fast: {
    id: 'fast',
    label: '快闪',
    startMs: 780,
    endMs: 420,
  },
};

export const FLASHBACK_PRESET_LIST: readonly FlashbackPresetSpec[] = [
  FLASHBACK_PRESETS.slow,
  FLASHBACK_PRESETS.cinema,
  FLASHBACK_PRESETS.fast,
];

/** 解析有效的闪回预设，未指定或非法值回退至 cinema */
export function resolveFlashbackPreset(
  preset: string | null | undefined
): FlashbackPreset {
  if (preset === 'slow' || preset === 'cinema' || preset === 'fast') {
    return preset;
  }
  return 'cinema';
}

/** 过滤空 URL / 非法闪回帧，确保播放器只处理可尝试加载的条目 */
export function sanitizeFlashbackItems(
  items: readonly FlashbackMediaItem[] | undefined
): FlashbackMediaItem[] {
  if (!Array.isArray(items) || items.length === 0) {
    return [];
  }
  return items.filter(
    (item): item is FlashbackMediaItem =>
      Boolean(item) && typeof item.url === 'string' && item.url.trim().length > 0
  );
}

/** 严格依据 V1.1.1 契约判断是否可启动特殊记忆闪回 */
export function hasPlayableFlashback(
  nodeType: 'normal' | 'special',
  config: FlashbackConfig | null | undefined
): boolean {
  if (nodeType !== 'special' || !config) {
    return false;
  }
  return sanitizeFlashbackItems(config.items).length > 0;
}

/** 按指数渐变曲线计算每一帧停留时长（毫秒） */
export function computeFrameDurations(
  frameCount: number,
  preset: FlashbackPreset
): number[] {
  if (frameCount <= 0) {
    return [];
  }
  const spec = FLASHBACK_PRESETS[resolveFlashbackPreset(preset)];
  if (frameCount === 1) {
    return [spec.startMs];
  }
  const ratio = Math.pow(spec.endMs / spec.startMs, 1 / (frameCount - 1));
  const durations: number[] = [];
  for (let i = 0; i < frameCount; i += 1) {
    durations.push(Math.round(spec.startMs * Math.pow(ratio, i)));
  }
  return durations;
}
