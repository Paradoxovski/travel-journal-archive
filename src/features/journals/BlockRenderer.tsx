import { useEffect, useState } from 'react';
import type { JournalBlock } from '../../types/blocks';
import { ImageLikeButton } from '../engagement/ImageLikeButton';
import type { MediaLikeState } from '../../lib/supabase/engagementApi';
import styles from './BlockRenderer.module.css';

const FALLBACK_IMAGE_URL = '/fallback-cover.svg';

interface LightboxImage {
  src: string;
  alt: string;
  caption?: string;
}

interface SafeBlockImageProps {
  src: string;
  alt: string;
  aspectRatio?: string;
  caption?: string;
  onZoom?: (image: LightboxImage) => void;
}

/**
 * 带加载失败自动降级的正文图片组件
 * 图片失效时不展示浏览器破图图标，保持版式稳定并提示降级状态
 */
function SafeBlockImage({
  src,
  alt,
  aspectRatio,
  caption,
  onZoom,
}: SafeBlockImageProps) {
  const [failed, setFailed] = useState(false);
  const resolvedSrc = failed || !src.trim() ? FALLBACK_IMAGE_URL : src;
  const aspectStyle =
    aspectRatio && /^\d+(\.\d+)?\s*\/\s*\d+(\.\d+)?$/.test(aspectRatio.trim())
      ? { aspectRatio: aspectRatio.trim() }
      : undefined;
  const canZoom = Boolean(onZoom && !failed && src.trim());

  const imgEl = (
    <img
      className={styles.figureImg}
      src={resolvedSrc}
      alt={alt}
      loading="lazy"
      decoding="async"
      onError={() => {
        if (!failed) {
          setFailed(true);
        }
      }}
    />
  );

  return (
    <div className={styles.imgFrame} style={aspectStyle}>
      {canZoom ? (
        <button
          type="button"
          className={styles.imgZoomBtn}
          aria-label={`放大查看图片：${alt}`}
          onClick={() => onZoom?.({ src: resolvedSrc, alt, caption })}
        >
          {imgEl}
        </button>
      ) : (
        imgEl
      )}
      {failed ? (
        <span className={styles.fallbackBadge}>图片暂时无法加载</span>
      ) : null}
    </div>
  );
}

export interface BlockRendererProps {
  /** 按 sortOrder ASC 排列的手记正文块列表 */
  blocks: readonly JournalBlock[];
  /** 手记标题（用于缺少图注时的无障碍 alt 回退） */
  journalTitle: string;
  /** 是否启用点击图片放大灯箱（公开阅读页开启，编辑器实时预览默认关闭） */
  enableLightbox?: boolean;
  /** 公开阅读页的真实图片点赞状态；编辑器预览不传时不显示点赞入口。 */
  likeStates?: Readonly<Record<string, MediaLikeState>>;
  likePendingIds?: ReadonlySet<string>;
  onToggleLike?: (mediaId: string) => void;
}

/**
 * 跨阶段复用的只读正文块渲染器（阶段 1 公开阅读与阶段 3 编辑器实时预览共用）
 * - 严格按 sortOrder 升序渲染 4 类正式契约块：heading / text / image / dual_image
 * - 对空内容与运行时未知块类型做安全容错，绝不抛出未捕获异常崩溃阅读页
 */
export function BlockRenderer({
  blocks,
  journalTitle,
  enableLightbox = false,
  likeStates,
  likePendingIds,
  onToggleLike,
}: BlockRendererProps) {
  const [lightboxImage, setLightboxImage] = useState<LightboxImage | null>(null);

  useEffect(() => {
    if (!lightboxImage) {
      return;
    }
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        setLightboxImage(null);
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => {
      window.removeEventListener('keydown', handleKeyDown);
    };
  }, [lightboxImage]);

  if (!blocks || blocks.length === 0) {
    return <p className={styles.emptyNotice}>这篇手记暂未录入正文内容。</p>;
  }

  const orderedBlocks = blocks.slice().sort((a, b) => a.sortOrder - b.sortOrder);
  const handleZoom = enableLightbox ? setLightboxImage : undefined;
  const renderLikeButton = (mediaId: string | undefined) => {
    if (!onToggleLike || !mediaId) return null;
    const state = likeStates?.[mediaId] ?? { count: 0, likedByMe: false };
    return (
      <div className={styles.likeRow}>
        <ImageLikeButton
          count={state.count}
          liked={state.likedByMe}
          pending={Boolean(likePendingIds?.has(mediaId))}
          onToggle={() => onToggleLike(mediaId)}
        />
      </div>
    );
  };

  return (
    <div className={styles.blocks}>
      {orderedBlocks.map((block, index) => {
        if (!block || !block.payload) {
          return null;
        }

        switch (block.blockType) {
          case 'heading': {
            const text = block.payload.text?.trim();
            if (!text) {
              return null;
            }
            return block.payload.level === 2 ? (
              <h2
                key={block.id}
                className={styles.heading2}
                data-preview-block={index}
                data-preview-block-type={block.blockType}
              >
                {text}
              </h2>
            ) : (
              <h3
                key={block.id}
                className={styles.heading3}
                data-preview-block={index}
                data-preview-block-type={block.blockType}
              >
                {text}
              </h3>
            );
          }
          case 'text': {
            const content = block.payload.content?.trim();
            if (!content) {
              return null;
            }
            return (
              <p
                key={block.id}
                className={styles.paragraph}
                data-preview-block={index}
                data-preview-block-type={block.blockType}
              >
                {content}
              </p>
            );
          }
          case 'image': {
            const caption = block.payload.caption?.trim();
            return (
              <figure
                key={block.id}
                className={styles.figure}
                data-preview-block={index}
                data-preview-block-type={block.blockType}
              >
                <SafeBlockImage
                  src={block.payload.url}
                  alt={caption || journalTitle}
                  aspectRatio={block.payload.aspectRatio}
                  caption={caption}
                  onZoom={handleZoom}
                />
                {caption ? (
                  <figcaption className={styles.caption}>{caption}</figcaption>
                ) : null}
                {renderLikeButton(block.payload.mediaId)}
              </figure>
            );
          }
          case 'dual_image': {
            const items = Array.isArray(block.payload.items)
              ? block.payload.items
              : [];
            if (items.length === 0) {
              return null;
            }
            return (
              <div
                key={block.id}
                className={styles.dualGrid}
                data-preview-block={index}
                data-preview-block-type={block.blockType}
              >
                {items.map((item, idx) => {
                  const caption = item.caption?.trim();
                  return (
                    <figure
                      key={`${block.id}-${item.mediaId || idx}`}
                      className={styles.figure}
                    >
                      <SafeBlockImage
                        src={item.url}
                        alt={caption || journalTitle}
                        caption={caption}
                        onZoom={handleZoom}
                      />
                      {caption ? (
                        <figcaption className={styles.caption}>
                          {caption}
                        </figcaption>
                      ) : null}
                      {renderLikeButton(item.mediaId)}
                    </figure>
                  );
                })}
              </div>
            );
          }
          default: {
            // 运行时容错：遇到未知历史/未来扩展块类型时安全降级提示，不中断整页渲染
            const unknownBlock = block as { id?: string; blockType?: string };
            return (
              <div
                key={unknownBlock.id ?? Math.random()}
                className={styles.unsupportedNotice}
                data-preview-block={index}
                data-preview-block-type={unknownBlock.blockType ?? 'unknown'}
              >
                暂不支持显示此内容块（{unknownBlock.blockType ?? 'unknown'}）
              </div>
            );
          }
        }
      })}

      {lightboxImage ? (
        <div
          className={styles.lightboxBackdrop}
          role="dialog"
          aria-modal="true"
          aria-label="放大图片预览"
          onClick={() => setLightboxImage(null)}
        >
          <button
            type="button"
            className={styles.lightboxClose}
            aria-label="关闭大图预览"
            onClick={() => setLightboxImage(null)}
          >
            ×
          </button>
          <figure
            className={styles.lightboxFigure}
            onClick={(event) => event.stopPropagation()}
          >
            <img
              className={styles.lightboxImg}
              src={lightboxImage.src}
              alt={lightboxImage.alt}
            />
            {lightboxImage.caption ? (
              <figcaption className={styles.lightboxCaption}>
                {lightboxImage.caption}
              </figcaption>
            ) : null}
          </figure>
        </div>
      ) : null}
    </div>
  );
}
