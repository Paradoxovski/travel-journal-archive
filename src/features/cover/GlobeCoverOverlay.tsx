import { useEffect, useMemo, useState } from 'react';
import { BrandMark } from '../../components/BrandMark';
import { useReducedMotion } from '../../hooks/useReducedMotion';
import type { PublicJournalQuote, TripWithStops } from '../../types/domain';
import styles from './GlobeCoverOverlay.module.css';

export interface GlobeCoverOverlayProps {
  visible: boolean;
  introActive?: boolean;
  isMobile?: boolean;
  trips: readonly TripWithStops[];
  locationCount: number;
  journalCount: number;
  /** 已发布手记正文的真实纯文本片段；与馆藏诗句交替轮播 */
  journalQuotes?: readonly PublicJournalQuote[];
  /** 开场预加载仍覆盖在封面上时暂不启动标语入场，避免在遮罩后面空播 */
  introPending?: boolean;
  projectScreenToLngLat?: (x: number, y: number) => [number, number] | null;
  onEnterArchive: (targetTripId?: string | null) => void;
}

const COVER_POETIC_LINES: readonly string[] = [
  '每一段旅程都有它的经纬度与光影，这个世界正在等待着你。',
  '山海之间皆有坐标，每一次停驻都值得被妥善收藏。',
  '转动这颗蓝色星球，在云层与地平线之间重逢旧日风景。',
  '把走过的经度与纬度折进相纸，让远方始终触手可及。',
  '从京都秋枫到冰岛极光，每一束光影都留在它的坐标里。',
];

interface CoverWhisper {
  key: string;
  kind: 'poetic' | 'journal';
  text: string;
  sourceTitle?: string;
}

const MAX_JOURNAL_WHISPERS = 6;
const MAX_WHISPER_CHARS = 52;

function toWhisperSnippet(text: string, maxChars: number): string {
  const normalized = text.replace(/\s+/g, ' ').trim();
  const chars = Array.from(normalized);
  if (chars.length <= maxChars) {
    return normalized;
  }
  return `${chars
    .slice(0, maxChars)
    .join('')
    .replace(/[，,。.；;、\s]+$/u, '')}…`;
}

function buildCoverWhispers(
  journalQuotes: readonly PublicJournalQuote[]
): CoverWhisper[] {
  const poeticWhispers: CoverWhisper[] = COVER_POETIC_LINES.map((text, index) => ({
    key: `poetic-${index}`,
    kind: 'poetic',
    text,
  }));
  const seen = new Set<string>();
  const journalWhispers: CoverWhisper[] = [];
  for (const quote of journalQuotes) {
    const snippet = toWhisperSnippet(quote.text, MAX_WHISPER_CHARS);
    if (!snippet || seen.has(snippet)) {
      continue;
    }
    seen.add(snippet);
    journalWhispers.push({
      key: `journal-${quote.journalId}-${journalWhispers.length}`,
      kind: 'journal',
      text: snippet,
      sourceTitle: quote.journalTitle.trim() || undefined,
    });
    if (journalWhispers.length >= MAX_JOURNAL_WHISPERS) {
      break;
    }
  }

  const result: CoverWhisper[] = [];
  const maxLength = Math.max(poeticWhispers.length, journalWhispers.length);
  for (let index = 0; index < maxLength; index += 1) {
    if (index < poeticWhispers.length) {
      result.push(poeticWhispers[index]);
    }
    if (index < journalWhispers.length) {
      result.push(journalWhispers[index]);
    }
  }
  return result;
}

function formatCursorCoords(lng: number, lat: number): string {
  const latStr = `${Math.abs(lat).toFixed(2)}° ${lat >= 0 ? 'N' : 'S'}`;
  const lngStr = `${Math.abs(lng).toFixed(2)}° ${lng >= 0 ? 'E' : 'W'}`;
  return `${latStr} · ${lngStr} · 点击飞入`;
}

/**
 * 共享单实例 3D 地球的极简居中封面叠加层（严格对齐 v3_2_4.html 封面 UI）
 * - 完整保留底层星空背景、实时 3D 地球渲染与球面悬停坐标提示
 * - 主容器 pointer-events: none（仅导航与关于浮层开启），下方地球仅在球面区域响应拖拽与点击
 * - 右上角仅保留「探索地球」与「关于」，无调试栏与快捷旅程按钮
 */
export function GlobeCoverOverlay({
  visible,
  introActive = false,
  isMobile = false,
  trips,
  locationCount,
  journalCount,
  journalQuotes = [],
  introPending = false,
  projectScreenToLngLat,
  onEnterArchive,
}: GlobeCoverOverlayProps) {
  const reducedMotion = useReducedMotion();
  const whispers = useMemo(
    () => buildCoverWhispers(journalQuotes),
    [journalQuotes]
  );
  const heroVisible = visible && !introActive;
  const [aboutOpen, setAboutOpen] = useState(false);
  const [poeticIndex, setPoeticIndex] = useState(0);
  const [poeticFading, setPoeticFading] = useState(false);
  const [cursorInfo, setCursorInfo] = useState<{
    x: number;
    y: number;
    label: string;
  } | null>(null);

  // 底部柔淡文字轮播：馆藏诗句与真实公开手记文字交替（仅在标语进入可见阶段后启动，6400ms 淡出 620ms 后切换）
  useEffect(() => {
    if (!heroVisible || reducedMotion) {
      setPoeticFading(false);
      return;
    }

    let swapTimer: ReturnType<typeof setTimeout> | null = null;
    const intervalId = setInterval(() => {
      if (document.hidden) {
        return;
      }
      setPoeticFading(true);
      if (swapTimer !== null) {
        clearTimeout(swapTimer);
      }
      swapTimer = setTimeout(() => {
        swapTimer = null;
        setPoeticIndex((prev) => (prev + 1) % whispers.length);
        setPoeticFading(false);
      }, 620);
    }, 6400);

    return () => {
      clearInterval(intervalId);
      if (swapTimer !== null) {
        clearTimeout(swapTimer);
      }
    };
  }, [heroVisible, reducedMotion, whispers.length]);

  useEffect(() => {
    if (visible) {
      setPoeticIndex(0);
      setPoeticFading(false);
    }
  }, [visible]);

  // 桌面端鼠标悬停地球表面时显示实时经纬度瞄准镜；移出地球模型至星空区域立即隐藏
  useEffect(() => {
    if (!visible || isMobile || !projectScreenToLngLat) {
      setCursorInfo(null);
      return;
    }
    const handleMove = (event: MouseEvent) => {
      const target = event.target as HTMLElement | null;
      if (target && target.closest('button, a, [role="dialog"]')) {
        setCursorInfo(null);
        return;
      }
      const coords = projectScreenToLngLat(event.clientX, event.clientY);
      if (!coords) {
        setCursorInfo(null);
        return;
      }
      setCursorInfo({
        x: event.clientX,
        y: event.clientY,
        label: formatCursorCoords(coords[0], coords[1]),
      });
    };
    const handleLeave = () => setCursorInfo(null);
    window.addEventListener('mousemove', handleMove, { passive: true });
    window.addEventListener('mouseleave', handleLeave, { passive: true });
    return () => {
      window.removeEventListener('mousemove', handleMove);
      window.removeEventListener('mouseleave', handleLeave);
    };
  }, [visible, isMobile, projectScreenToLngLat]);

  useEffect(() => {
    if (!visible) {
      setAboutOpen(false);
    }
  }, [visible]);

  useEffect(() => {
    if (!aboutOpen) {
      return;
    }
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        setAboutOpen(false);
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => {
      window.removeEventListener('keydown', handleKeyDown);
    };
  }, [aboutOpen]);

  return (
    <section
      className={`${styles.overlay} ${heroVisible ? styles.heroVisible : ''} ${visible ? '' : styles.overlayHidden}`}
      aria-label="旅行手账档案馆封面"
      aria-hidden={!visible}
      data-testid="globe-cover-overlay"
    >
      <div className={styles.topScrim} aria-hidden="true" />
      <div className={styles.bottomScrim} aria-hidden="true" />

      {/* 极简顶部导航栏：左侧白圆山峰徽标 + 文字，右侧仅「探索地球」与「关于」 */}
      <nav className={styles.nav} aria-label="封面快捷导航">
        <div className={styles.brand}>
          <BrandMark size={24} />
          <span>旅行手账档案馆</span>
        </div>

        <div className={styles.navLinks}>
          <button
            type="button"
            className={styles.navBtn}
            onClick={() => onEnterArchive(null)}
            data-testid="enter-archive-btn"
          >
            探索地球
          </button>
          <button
            type="button"
            className={styles.navBtn}
            onClick={() => setAboutOpen((prev) => !prev)}
          >
            关于
          </button>
        </div>
      </nav>

      {/* 深空居中主视觉区（对齐 v3_2_4.html .cover-hero） */}
      <div
        className={`${styles.coverHero} ${
          visible && !introPending ? styles.coverHeroEnter : ''
        } ${visible && introPending ? styles.coverHeroPending : ''}`}
        data-testid="cover-hero"
        data-entrance={visible && !introPending ? 'active' : 'idle'}
        aria-hidden={!visible || introPending}
      >
        <h1 className={styles.headline}>
          <span className={styles.revealMask}>
            <span className={styles.headlineLead}>Wherever you are off to</span>
          </span>
          <span className={styles.revealMask}>
            <span className={styles.headlineMain}>The world awaits you</span>
          </span>
        </h1>
        <div className={styles.coreDescMask}>
          <p className={styles.coreDesc}>
            每一段旅程都有它的经纬度与光影。旋转这颗实时卫星地球，展开每一处地点档案、相纸挂卡与旅行手记。
          </p>
        </div>
        <div className={styles.poeticWrap} aria-live="polite">
          <div className={styles.poeticReveal}>
            <p
              className={`${styles.poeticLine} ${
                poeticFading ? styles.poeticFading : ''
              }`}
              data-testid="cover-whisper"
              data-whisper-kind={whispers[poeticIndex % whispers.length]?.kind}
            >
              {whispers[poeticIndex % whispers.length]?.kind === 'journal' ? (
                <>
                  <span className={styles.poeticQuote}>
                    「{whispers[poeticIndex % whispers.length].text}」
                  </span>
                  {whispers[poeticIndex % whispers.length].sourceTitle ? (
                    <span className={styles.poeticSource}>
                      ——《{whispers[poeticIndex % whispers.length].sourceTitle}》
                    </span>
                  ) : null}
                </>
              ) : (
                whispers[poeticIndex % whispers.length]?.text
              )}
            </p>
          </div>
        </div>
      </div>

      {/* 底部居中毛玻璃提示胶囊 */}
      <div className={styles.bottomHintMask}>
        <div className={styles.bottomHint}>
          <span className={styles.interactDot} aria-hidden="true" />
          <span>在地球表面拖拽旋转 · 点击球面任意坐标进入手账</span>
        </div>
      </div>

      {visible && cursorInfo ? (
        <div
          className={styles.cursorReticle}
          style={{
            transform: `translate3d(${cursorInfo.x}px, ${cursorInfo.y}px, 0)`,
          }}
          aria-hidden="true"
        >
          <span className={styles.cursorRing} />
          <span className={styles.cursorCoordTag}>{cursorInfo.label}</span>
        </div>
      ) : null}

      {aboutOpen && visible ? (
        <div
          className={styles.aboutModal}
          role="dialog"
          aria-label="关于本档案馆"
        >
          <div className={styles.aboutHeader}>
            <span className={styles.aboutTitle}>关于本档案馆</span>
            <button
              type="button"
              className={styles.aboutClose}
              aria-label="关闭关于"
              onClick={() => setAboutOpen(false)}
            >
              ×
            </button>
          </div>
          <p className={styles.aboutBody}>
            以单实例 MapLibre GL JS 3D 卫星地球作为空间索引，收纳旅途中真实拍下的相纸挂卡与暖纸手记。封面即可自由旋转地球，点击进入后可按关键词、年份与特殊记忆探索全部馆藏。
          </p>
          <div className={styles.aboutFooter}>
            <span>
              {trips.length} 条旅程 · {locationCount} 处地点 · {journalCount} 篇手记
            </span>
            <button
              type="button"
              className={styles.aboutEnterLink}
              onClick={() => onEnterArchive(null)}
            >
              立即进入 →
            </button>
          </div>
        </div>
      ) : null}
    </section>
  );
}
