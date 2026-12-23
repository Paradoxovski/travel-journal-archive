export const OPEN_PUBLIC_ACCOUNT_EVENT = 'tja:open-public-account';

export interface PublicAccountOpenDetail {
  mode?: 'login' | 'register';
  message?: string;
}

/** 评论 / 点赞等公开互动需要登录时，统一唤起右上角账号面板。 */
export function requestPublicAuth(detail: PublicAccountOpenDetail = {}): void {
  if (typeof window === 'undefined') return;
  window.dispatchEvent(
    new CustomEvent<PublicAccountOpenDetail>(OPEN_PUBLIC_ACCOUNT_EVENT, { detail })
  );
}
