import { useState } from 'react';
import type { JournalBlock } from '../../types/blocks';
import styles from './BlockRenderer.module.css';

const FALLBACK_IMAGE_URL = '/fallback-cover.svg';

interface SafeBlockImageProps {
  src: string;
  alt: string;
  aspectRatio?: string;
}

/**
 * 带加载失败自动降级的正文图片组件
 * 图片失效时不展示浏览器破图图标，保持版式稳定并提示降级状态
 */
function SafeBlockImage({ src, alt, aspectRatio }: SafeBlockImageProps) {
  const [failed, setFailed] = useState(false);
  const resolvedSrc = failed || !src.trim() ? FALLBACK_IMAGE_URL : src;
  const aspectStyle =
    aspectRatio && /^\d+(\.\d+)?\s*\/\s*\d+(\.\d+)?$/.test(aspectRatio.trim())
      ? { aspectRatio: aspectRatio.trim() }
      : undefined;

  return (
    <div className={styles.imgFrame} style={aspectStyle}>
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
      {failed ? <span className={styles.fallbackBadge}>图片暂时无法加载</span> : null}
    </div>
  );
}

export interface BlockRendererProps {
  /** 按 sortOrder ASC 排列的手记正文块列表 */
  blocks: readonly JournalBlock[];
  /** 手记标题（用于缺少图注时的无障碍 alt 回退） */
  journalTitle: string;
}

/**
 * 跨阶段复用的只读正文块渲染器（阶段 1 公开阅读与阶段 3 编辑器实时预览共用）
 * - 严格按 sortOrder 升序渲染 4 类正式契约块：heading / text / image / dual_image
 * - 对空内容与运行时未知块类型做安全容错，绝不抛出未捕获异常崩溃阅读页
 */
export function BlockRenderer({ blocks, journalTitle }: BlockRendererProps) {
  if (!blocks || blocks.length === 0) {
    return <p className={styles.emptyNotice}>这篇手记暂未录入正文内容。</p>;
  }

  const orderedBlocks = blocks.slice().sort((a, b) => a.sortOrder - b.sortOrder);

  return (
    <div className={styles.blocks}>
      {orderedBlocks.map((block) => {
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
              <h2 key={block.id} className={styles.heading2}>
                {text}
              </h2>
            ) : (
              <h3 key={block.id} className={styles.heading3}>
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
              <p key={block.id} className={styles.paragraph}>
                {content}
              </p>
            );
          }
          case 'image': {
            const caption = block.payload.caption?.trim();
            return (
              <figure key={block.id} className={styles.figure}>
                <SafeBlockImage
                  src={block.payload.url}
                  alt={caption || journalTitle}
                  aspectRatio={block.payload.aspectRatio}
                />
                {caption ? <figcaption className={styles.caption}>{caption}</figcaption> : null}
              </figure>
            );
          }
          case 'dual_image': {
            const items = Array.isArray(block.payload.items) ? block.payload.items : [];
            if (items.length === 0) {
              return null;
            }
            return (
              <div key={block.id} className={styles.dualGrid}>
                {items.map((item, idx) => {
                  const caption = item.caption?.trim();
                  return (
                    <figure key={`${block.id}-${item.mediaId || idx}`} className={styles.figure}>
                      <SafeBlockImage src={item.url} alt={caption || journalTitle} />
                      {caption ? <figcaption className={styles.caption}>{caption}</figcaption> : null}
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
              <div key={unknownBlock.id ?? Math.random()} className={styles.unsupportedNotice}>
                暂不支持显示此内容块（{unknownBlock.blockType ?? 'unknown'}）
              </div>
            );
          }
        }
      })}
    </div>
  );
}
