export interface BrandMarkProps {
  /** 圆形徽章直径（px），封面默认 24，探索页胶囊适配 20–22 */
  size?: number;
  className?: string;
}

/**
 * 统一品牌徽标：纯白圆形底（#f5f5f7）+ 黑色折线山峰 SVG（对齐 v3_2_4.html）
 * 封面左上导航与探索地球左上返回胶囊共用，保证两处视觉完全一致
 */
export function BrandMark({ size = 24, className }: BrandMarkProps) {
  const iconSize = Math.round(size * 0.625);
  return (
    <span
      className={className}
      aria-hidden="true"
      style={{
        width: size,
        height: size,
        borderRadius: 9999,
        background: '#f5f5f7',
        color: '#000000',
        display: 'inline-flex',
        alignItems: 'center',
        justifyContent: 'center',
        flexShrink: 0,
      }}
    >
      <svg
        width={iconSize}
        height={iconSize}
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        strokeWidth="2"
        strokeLinecap="round"
        strokeLinejoin="round"
      >
        <path d="M3 17l5-9 4 6 3-4 6 7" />
      </svg>
    </span>
  );
}
