import type { CSSProperties } from 'react';
import styles from './UserAvatar.module.css';

function avatarHue(name: string): number {
  let hash = 0;
  for (let index = 0; index < name.length; index += 1) {
    hash = (hash * 31 + name.charCodeAt(index)) >>> 0;
  }
  return hash % 360;
}

function avatarInitial(name: string): string {
  const clean = name.trim();
  if (!clean) return '旅';
  return Array.from(clean)[0]?.toUpperCase() ?? '旅';
}

export interface UserAvatarProps {
  name: string;
  size?: number;
  className?: string;
}

/** 公开账号与评论使用的轻量圆形头像；由显示名生成稳定暖色渐变与首字。 */
export function UserAvatar({ name, size = 34, className = '' }: UserAvatarProps) {
  const hue = avatarHue(name);
  const style = {
    '--avatar-size': `${size}px`,
    background: `linear-gradient(145deg, hsl(${hue} 48% 57%), hsl(${(hue + 28) % 360} 44% 36%))`,
  } as CSSProperties;
  return (
    <span
      className={`${styles.avatar} ${className}`}
      style={style}
      aria-hidden="true"
      data-testid="user-avatar"
    >
      {avatarInitial(name)}
    </span>
  );
}
