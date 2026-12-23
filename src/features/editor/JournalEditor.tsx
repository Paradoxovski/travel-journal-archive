import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import type {
  JournalNodeType,
  JournalStatus,
  LocationRow,
  MediaRow,
  PermissionStatus,
} from '../../lib/db/database.types';
import { FALLBACK_COVER_URL, resolveMediaUrl } from '../../lib/storage/mediaStorage';
import {
  getAdminJournalEditorData,
  saveJournalBlocksOrdered,
  syncJournalLocations,
  updateJournal,
  type AdminTripWithStops,
} from '../../lib/supabase/adminApi';
import { useReducedMotion } from '../../hooks/useReducedMotion';
import type { AuthorDisplayMode, PublicJournalDetail } from '../../types/domain';
import { formatDbError } from '../../utils/errorFormat';
import { isValidSlug, normalizeSlug } from '../../utils/slug';
import adminStyles from '../admin/admin.module.css';
import { JournalLocationsPicker } from '../admin/JournalLocationsPicker';
import { BlockRenderer } from '../journals/BlockRenderer';
import { JournalMetaHeader } from '../journals/JournalMetaHeader';
import { MediaPickerModal } from '../media/MediaPickerModal';
import {
  fromDbBlocks,
  fromDbFlashbackConfig,
  toDbBlockInputs,
  toDbFlashbackConfig,
  toPreviewBlocks,
  validateEditableBlocks,
  type BlockValidationError,
  type EditableBlock,
} from './blockAdapters';
import { BlockListEditor, type ImagePickRequest } from './BlockListEditor';
import {
  compareSnapshotWithCloud,
  hasMeaningfulSnapshotDiff,
  indexedDbCrashRecoveryStore,
  type JournalCrashSnapshot,
  type JournalEditorFormDraft,
  type SnapshotComparisonResult,
} from './crashRecoveryIdb';
import styles from './editor.module.css';
import { FlashbackConfigPanel } from './FlashbackConfigPanel';

interface JournalEditorProps {
  journalId: string;
}

type SaveIndicator =
  | 'clean'
  | 'dirty'
  | 'local_saved'
  | 'idb_error'
  | 'saving'
  | 'cloud_saved'
  | 'error';

/** 找到当前真正负责纵向滚动编辑页的容器（桌面是 main，手机是外层 shell）。 */
function findEditorScrollHost(start: HTMLElement): HTMLElement | null {
  let node = start.parentElement;
  while (node && node !== document.documentElement) {
    const overflowY = window.getComputedStyle(node).overflowY;
    if (
      (overflowY === 'auto' || overflowY === 'scroll') &&
      node.scrollHeight > node.clientHeight + 1
    ) {
      return node;
    }
    if (node === document.body) break;
    node = node.parentElement;
  }
  return document.scrollingElement as HTMLElement | null;
}

/**
 * 旅行手账 4 块编辑器主容器（Task 3.1–3.4）：
 * - 实时预览 100% 复用公开阅读页的 <JournalMetaHeader /> 与 <BlockRenderer />
 * - 编辑过程自动防抖写入 IndexedDB 崩溃恢复快照（按 journalId 隔离）
 * - 加载时对比云端 updated_at，绝不静默以旧快照覆盖云端较新内容
 * - 云端保存成功后清理本地快照；失败时保留快照并高亮定位错误模块
 */
export function JournalEditor({ journalId }: JournalEditorProps) {
  const [loading, setLoading] = useState(true);
  const [notFound, setNotFound] = useState(false);
  const [saving, setSaving] = useState(false);
  const [saveState, setSaveState] = useState<SaveIndicator>('clean');
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [okMsg, setOkMsg] = useState<string | null>(null);
  const [blockErrors, setBlockErrors] = useState<BlockValidationError[]>([]);
  const [mobilePane, setMobilePane] = useState<'edit' | 'preview'>('edit');

  const [trips, setTrips] = useState<AdminTripWithStops[]>([]);
  const [locations, setLocations] = useState<LocationRow[]>([]);
  const [mediaList, setMediaList] = useState<MediaRow[]>([]);
  const [cloudUpdatedAt, setCloudUpdatedAt] = useState('');
  const [existingPublishedAt, setExistingPublishedAt] = useState<string | null>(null);

  const [form, setForm] = useState<JournalEditorFormDraft | null>(null);
  const [blocks, setBlocks] = useState<EditableBlock[]>([]);
  const [hasUnsavedChanges, setHasUnsavedChanges] = useState(false);
  const [activeEditBlockKey, setActiveEditBlockKey] = useState<string | null>(null);
  const [previewFollowEnabled, setPreviewFollowEnabled] = useState(true);
  const editorRootRef = useRef<HTMLDivElement | null>(null);
  const editPaneRef = useRef<HTMLDivElement | null>(null);
  const previewPaperRef = useRef<HTMLDivElement | null>(null);
  const previewArticleRef = useRef<HTMLElement | null>(null);
  const lastPreviewScrollKeyRef = useRef<string | null | undefined>(undefined);
  const reducedMotion = useReducedMotion();

  // 崩溃恢复提示状态
  const [pendingSnapshot, setPendingSnapshot] = useState<JournalCrashSnapshot | null>(null);
  const [snapshotRelation, setSnapshotRelation] = useState<SnapshotComparisonResult | null>(null);

  // 共用选图/上传弹窗
  const [pickRequest, setPickRequest] = useState<ImagePickRequest | null>(null);

  // 标记首轮加载完成、云端基线与最新编辑态引用（用于 pagehide/visibilitychange 紧急落盘）
  const hydratedRef = useRef(false);
  const debounceRef = useRef<number | null>(null);
  const cloudBaselineRef = useRef<{
    form: JournalEditorFormDraft;
    blocks: EditableBlock[];
  } | null>(null);
  const latestStateRef = useRef<{
    journalId: string;
    form: JournalEditorFormDraft | null;
    blocks: EditableBlock[];
    cloudUpdatedAt: string;
    hasUnsavedChanges: boolean;
    pendingSnapshot: JournalCrashSnapshot | null;
  }>({
    journalId,
    form: null,
    blocks: [],
    cloudUpdatedAt: '',
    hasUnsavedChanges: false,
    pendingSnapshot: null,
  });

  latestStateRef.current = {
    journalId,
    form,
    blocks,
    cloudUpdatedAt,
    hasUnsavedChanges,
    pendingSnapshot,
  };

  const mediaMap = useMemo(() => {
    const m = new Map<string, MediaRow>();
    for (const row of mediaList) {
      m.set(row.id, row);
    }
    return m;
  }, [mediaList]);

  useEffect(() => {
    let cancelled = false;
    hydratedRef.current = false;
    setLoading(true);
    setNotFound(false);
    setErrorMsg(null);
    setOkMsg(null);
    setBlockErrors([]);
    setPendingSnapshot(null);
    setSnapshotRelation(null);
    setHasUnsavedChanges(false);
    setSaveState('clean');

    Promise.all([
      getAdminJournalEditorData(journalId),
      indexedDbCrashRecoveryStore.get(journalId),
    ])
      .then(([data, localSnap]) => {
        if (cancelled) return;
        if (!data) {
          setNotFound(true);
          setLoading(false);
          return;
        }

        const j = data.journal;
        setTrips(data.trips);
        setLocations(data.locations);
        setMediaList(data.media);
        setCloudUpdatedAt(j.updated_at);
        setExistingPublishedAt(j.published_at);

        const nextForm: JournalEditorFormDraft = {
          title: j.title,
          slug: j.slug,
          subtitle: j.subtitle ?? '',
          excerpt: j.excerpt ?? '',
          travelDate: j.travel_date,
          tripId: j.trip_id ?? '',
          nodeType: j.node_type,
          status: j.status,
          permissionStatus: j.permission_status,
          permissionNote: j.permission_note ?? '',
          authorName: j.author_name ?? '',
          authorNickname: j.author_nickname ?? '',
          authorDisplayMode: j.author_display_mode,
          contributorNote: j.contributor_note ?? '',
          coverMediaId: j.cover_media_id,
          locationLinks: data.locationLinks.map((l) => ({
            location_id: l.location_id,
            is_primary: l.is_primary,
            sort_order: l.sort_order,
          })),
          flashbackConfig: fromDbFlashbackConfig(j.flashback_config),
        };
        const nextBlocks = fromDbBlocks(data.blocks);

        cloudBaselineRef.current = { form: nextForm, blocks: nextBlocks };
        setForm(nextForm);
        setBlocks(nextBlocks);

        if (localSnap && localSnap.journalId === journalId) {
          const hasDiff = hasMeaningfulSnapshotDiff(
            localSnap.form,
            localSnap.blocks,
            nextForm,
            nextBlocks
          );
          if (hasDiff) {
            setPendingSnapshot(localSnap);
            setSnapshotRelation(compareSnapshotWithCloud(localSnap, j.updated_at));
          } else {
            // 本地快照与云端当前内容完全一致，静默清理无意义残留快照
            void indexedDbCrashRecoveryStore.remove(journalId);
          }
        }

        // 消除原先 50ms setTimeout 竞态，首轮装载结束即同步启用自动暂存
        hydratedRef.current = true;
        setLoading(false);
      })
      .catch((err: unknown) => {
        if (!cancelled) {
          setErrorMsg(formatDbError(err, '加载手记编辑器数据失败'));
          setLoading(false);
        }
      });

    return () => {
      cancelled = true;
      if (debounceRef.current !== null) {
        window.clearTimeout(debounceRef.current);
      }
    };
  }, [journalId]);

  // 变更防抖自动写入 IndexedDB 本地崩溃快照；若内容改回与云端一致则自动清理无效快照
  useEffect(() => {
    if (!hydratedRef.current || !hasUnsavedChanges || !form || pendingSnapshot) {
      return;
    }

    if (debounceRef.current !== null) {
      window.clearTimeout(debounceRef.current);
    }

    const baseline = cloudBaselineRef.current;
    if (baseline && !hasMeaningfulSnapshotDiff(form, blocks, baseline.form, baseline.blocks)) {
      void indexedDbCrashRecoveryStore.remove(journalId);
      setSaveState('clean');
      setHasUnsavedChanges(false);
      return;
    }

    setSaveState('dirty');
    debounceRef.current = window.setTimeout(() => {
      debounceRef.current = null;
      const snapshot: JournalCrashSnapshot = {
        journalId,
        savedAt: new Date().toISOString(),
        baseCloudUpdatedAt: cloudUpdatedAt,
        form,
        blocks,
      };
      indexedDbCrashRecoveryStore
        .put(snapshot)
        .then(() => {
          setSaveState('local_saved');
        })
        .catch(() => {
          // 写入失败时明确提示用户，但绝不阻塞正常云端保存
          setSaveState('idb_error');
        });
    }, 350);

    return () => {
      if (debounceRef.current !== null) {
        window.clearTimeout(debounceRef.current);
      }
    };
  }, [form, blocks, hasUnsavedChanges, journalId, cloudUpdatedAt, pendingSnapshot]);

  // 防抖窗口内用户直接刷新 / 关页 / 切后台时，立即紧急落盘未保存修改
  useEffect(() => {
    const flushNow = () => {
      const s = latestStateRef.current;
      const baseline = cloudBaselineRef.current;
      if (!hydratedRef.current || !s.hasUnsavedChanges || !s.form || s.pendingSnapshot) {
        return;
      }
      if (baseline && !hasMeaningfulSnapshotDiff(s.form, s.blocks, baseline.form, baseline.blocks)) {
        return;
      }
      if (debounceRef.current !== null) {
        window.clearTimeout(debounceRef.current);
        debounceRef.current = null;
      }
      const snap: JournalCrashSnapshot = {
        journalId: s.journalId,
        savedAt: new Date().toISOString(),
        baseCloudUpdatedAt: s.cloudUpdatedAt,
        form: s.form,
        blocks: s.blocks,
      };
      if (indexedDbCrashRecoveryStore.putImmediate) {
        indexedDbCrashRecoveryStore.putImmediate(snap);
      } else {
        void indexedDbCrashRecoveryStore.put(snap).catch(() => {});
      }
    };

    const handleVisibility = () => {
      if (document.visibilityState === 'hidden') {
        flushNow();
      }
    };

    window.addEventListener('beforeunload', flushNow);
    window.addEventListener('pagehide', flushNow);
    document.addEventListener('visibilitychange', handleVisibility);
    return () => {
      window.removeEventListener('beforeunload', flushNow);
      window.removeEventListener('pagehide', flushNow);
      document.removeEventListener('visibilitychange', handleVisibility);
    };
  }, []);

  const patchForm = useCallback((partial: Partial<JournalEditorFormDraft>) => {
    setForm((prev) => (prev ? { ...prev, ...partial } : prev));
    // 用户在未决恢复横幅存在时主动继续编辑，解除横幅阻塞让新编辑正常触发本地暂存
    setPendingSnapshot(null);
    setSnapshotRelation(null);
    setHasUnsavedChanges(true);
    setOkMsg(null);
  }, []);

  const handleBlocksChange = useCallback((next: EditableBlock[]) => {
    setBlocks(next);
    setBlockErrors([]);
    setPendingSnapshot(null);
    setSnapshotRelation(null);
    setHasUnsavedChanges(true);
    setOkMsg(null);
  }, []);

  const handleRestoreSnapshot = () => {
    if (!pendingSnapshot) return;
    setForm(pendingSnapshot.form);
    setBlocks(pendingSnapshot.blocks);
    setPendingSnapshot(null);
    setSnapshotRelation(null);
    setHasUnsavedChanges(true);
    setSaveState('local_saved');
    setOkMsg('已恢复本地未保存的草稿快照，请核对后点击保存至云端。');
  };

  const handleDiscardSnapshot = async () => {
    await indexedDbCrashRecoveryStore.remove(journalId);
    setPendingSnapshot(null);
    setSnapshotRelation(null);
    setOkMsg('已丢弃本地旧快照，当前显示云端最新版本。');
  };

  const handleSave = async (targetStatus?: JournalStatus) => {
    if (!form) return;
    setErrorMsg(null);
    setOkMsg(null);
    setBlockErrors([]);

    const finalStatus = targetStatus ?? form.status;
    const cleanSlug = normalizeSlug(form.slug || form.title);

    if (!form.title.trim()) {
      setErrorMsg('请输入手记标题。');
      return;
    }
    if (!isValidSlug(cleanSlug)) {
      setErrorMsg('slug 仅允许小写字母、数字与短横线。');
      return;
    }
    if (!form.travelDate) {
      setErrorMsg('请选择旅行日期。');
      return;
    }
    if (finalStatus === 'published' && form.permissionStatus === 'pending') {
      setErrorMsg(
        '授权状态仍为「待确认（pending）」，必须选择「本人创作（self）」或「已获授权（authorized）」后才能发布手记。'
      );
      return;
    }

    const validationErrs = validateEditableBlocks(blocks);
    if (validationErrs.length > 0) {
      setBlockErrors(validationErrs);
      setErrorMsg(validationErrs[0].message);
      setSaveState('error');
      setMobilePane('edit');
      return;
    }

    const fbResult = toDbFlashbackConfig(form.flashbackConfig);
    if (fbResult.error) {
      setErrorMsg(fbResult.error);
      setSaveState('error');
      return;
    }

    // 取消挂起防抖，先确保当前最新状态写入 IndexedDB（若云端保存失败绝不丢数据）
    if (debounceRef.current !== null) {
      window.clearTimeout(debounceRef.current);
      debounceRef.current = null;
    }
    await indexedDbCrashRecoveryStore
      .put({
        journalId,
        savedAt: new Date().toISOString(),
        baseCloudUpdatedAt: cloudUpdatedAt,
        form: { ...form, slug: cleanSlug, status: finalStatus },
        blocks,
      })
      .catch(() => {});

    setSaving(true);
    setSaveState('saving');
    try {
      const updatedJournal = await updateJournal(
        journalId,
        {
          trip_id: form.tripId || null,
          title: form.title.trim(),
          slug: cleanSlug,
          subtitle: form.subtitle.trim() || null,
          excerpt: form.excerpt.trim() || null,
          travel_date: form.travelDate,
          node_type: form.nodeType,
          status: finalStatus,
          cover_media_id: form.coverMediaId,
          author_name: form.authorName.trim() || null,
          author_nickname: form.authorNickname.trim() || null,
          author_display_mode: form.authorDisplayMode,
          contributor_note: form.contributorNote.trim() || null,
          permission_status: form.permissionStatus,
          permission_note: form.permissionNote.trim() || null,
          flashback_config: fbResult.json,
        },
        existingPublishedAt
      );

      await syncJournalLocations(journalId, form.locationLinks);
      const refreshedBlocks = await saveJournalBlocksOrdered(journalId, toDbBlockInputs(blocks));

      // 云端保存全部成功后才清理本地崩溃恢复快照
      await indexedDbCrashRecoveryStore.remove(journalId);

      const nextSavedForm: JournalEditorFormDraft = {
        ...form,
        slug: cleanSlug,
        status: updatedJournal.status,
      };
      const nextSavedBlocks = fromDbBlocks(refreshedBlocks);
      cloudBaselineRef.current = { form: nextSavedForm, blocks: nextSavedBlocks };

      setPendingSnapshot(null);
      setSnapshotRelation(null);
      setCloudUpdatedAt(updatedJournal.updated_at);
      setExistingPublishedAt(updatedJournal.published_at);
      setForm(nextSavedForm);
      setBlocks(nextSavedBlocks);
      setHasUnsavedChanges(false);
      setSaveState('cloud_saved');
      setOkMsg(
        updatedJournal.status === 'published'
          ? '手记与正文模块已发布并保存至云端，本地临时快照已清理。'
          : '草稿与正文模块已保存至云端，本地临时快照已清理。'
      );
    } catch (err) {
      // 云端保存失败时绝不清理本地快照，保留可恢复现场
      setSaveState('error');
      setErrorMsg(`${formatDbError(err, '保存至云端失败')}（本地恢复快照已保留，请勿担心数据丢失）`);
    } finally {
      setSaving(false);
    }
  };

  // 构建喂给共用 <JournalMetaHeader /> 与 <BlockRenderer /> 的实时预览模型
  const previewModel = useMemo((): { detail: PublicJournalDetail; previewBlocks: ReturnType<typeof toPreviewBlocks> } | null => {
    if (!form) return null;
    const locMap = new Map(locations.map((l) => [l.id, l]));
    const orderedLinks = form.locationLinks
      .slice()
      .sort((a, b) => {
        if (a.is_primary !== b.is_primary) return a.is_primary ? -1 : 1;
        return a.sort_order - b.sort_order;
      })
      .map((link) => {
        const loc = locMap.get(link.location_id);
        return loc
          ? {
              locationId: loc.id,
              slug: loc.slug,
              name: loc.name,
              country: loc.country,
              stampCode: loc.stamp_code,
              isPrimary: link.is_primary,
              sortOrder: link.sort_order,
            }
          : null;
      })
      .filter((x): x is NonNullable<typeof x> => x !== null);

    const coverMedia = form.coverMediaId ? mediaMap.get(form.coverMediaId) : undefined;
    const tripTitle = form.tripId ? trips.find((t) => t.id === form.tripId)?.title ?? null : null;
    const displayAuthorLabel =
      form.authorDisplayMode === 'name'
        ? form.authorName.trim() || null
        : form.authorDisplayMode === 'nickname'
          ? form.authorNickname.trim() || null
          : form.authorDisplayMode === 'anonymous'
            ? '匿名旅人'
            : null;

    const previewBlocks = toPreviewBlocks(blocks, mediaMap);
    const detail: PublicJournalDetail = {
      id: journalId,
      publicTripId: form.tripId || null,
      slug: form.slug || 'preview',
      title: form.title || '未命名手记',
      subtitle: form.subtitle || null,
      excerpt: form.excerpt || null,
      travelDate: form.travelDate,
      publishedAt: existingPublishedAt,
      nodeType: form.nodeType,
      coverThumbUrl: coverMedia ? resolveMediaUrl(coverMedia.thumb_path) : FALLBACK_COVER_URL,
      coverStorageUrl: coverMedia ? resolveMediaUrl(coverMedia.storage_path) : FALLBACK_COVER_URL,
      authorDisplayMode: form.authorDisplayMode,
      displayAuthorLabel,
      tripTitle,
      flashbackConfig: {},
      locations: orderedLinks,
      blocks: previewBlocks,
    };

    return { detail, previewBlocks };
  }, [form, blocks, locations, mediaMap, trips, journalId, existingPublishedAt]);

  // 监听后台实际滚动容器（AdminLayout 的 <main>）：把左侧视口位置映射为当前编辑块，
  // 让右侧粘性预览在滚动长手记时自动翻到对应段落/图片，而不是一直停在文章顶部。
  useEffect(() => {
    const root = editorRootRef.current;
    if (loading || !root) {
      return;
    }
    const scrollContainer = findEditorScrollHost(root);
    const editPane = editPaneRef.current;
    if (!scrollContainer || !editPane) {
      return;
    }

    let rafId: number | null = null;
    const updateActiveBlock = () => {
      rafId = null;
      if (editPane.offsetParent === null) {
        return;
      }
      const containerRect = scrollContainer.getBoundingClientRect();
      const anchorY = containerRect.top + Math.min(containerRect.height * 0.36, 360);
      const blockCards = editPane.querySelectorAll<HTMLElement>('[data-block-key]');
      let nextKey: string | null = null;
      for (const card of blockCards) {
        if (card.getBoundingClientRect().top <= anchorY) {
          nextKey = card.dataset.blockKey ?? null;
        } else {
          break;
        }
      }
      setActiveEditBlockKey((prev) => (prev === nextKey ? prev : nextKey));
    };
    const handleScroll = () => {
      if (rafId === null) {
        rafId = window.requestAnimationFrame(updateActiveBlock);
      }
    };

    scrollContainer.addEventListener('scroll', handleScroll, { passive: true });
    updateActiveBlock();
    return () => {
      scrollContainer.removeEventListener('scroll', handleScroll);
      if (rafId !== null) {
        window.cancelAnimationFrame(rafId);
      }
    };
  }, [loading, journalId]);

  // 预览跟随：保持当前编辑块（或左上角基础档案）在预览窗视口上方。
  // 首次切换块时平滑滚动；同一块内编辑/输入只做像素级保持，不重复重启动画。
  useEffect(() => {
    const previewPaper = previewPaperRef.current;
    const previewArticle = previewArticleRef.current;
    if (!previewPaper || !previewArticle || !previewFollowEnabled) {
      lastPreviewScrollKeyRef.current = undefined;
      return;
    }
    // 移动端通过标签切到预览时，编辑栏为 display:none；不可见时不要计算或记账。
    if (previewPaper.offsetParent === null) {
      return;
    }

    let targetTop = 0;
    let hostAnchor: HTMLElement = previewPaper;
    if (activeEditBlockKey !== null) {
      const blockIndex = blocks.findIndex(
        (block) => block._clientKey === activeEditBlockKey
      );
      if (blockIndex < 0) {
        return;
      }
      const target = previewArticle.querySelector<HTMLElement>(
        `[data-preview-block="${blockIndex}"]`
      );
      if (!target) {
        // 空标题/空正文等尚未进入渲染的块：待用户输入出现可预览节点后本 effect 会随 blocks 重新执行。
        return;
      }
      hostAnchor = target;
      targetTop =
        target.getBoundingClientRect().top -
        previewPaper.getBoundingClientRect().top +
        previewPaper.scrollTop -
        14;
      targetTop = Math.max(0, targetTop);
    }

    // 桌面端 previewPaper 自身可滚动，直接滚动纸面。移动端 / 窄屏下它是静态布局，
    // 真正滚动的是 AdminLayout 的 main：把当前预览块滚到可见区并避开吸顶工具栏。
    const previewScrollsInternally =
      previewPaper.scrollHeight > previewPaper.clientHeight + 1;
    if (!previewScrollsInternally) {
      const host = findEditorScrollHost(previewPaper);
      if (!host) return;
      // 切到手机预览标签时编辑栏刚隐藏，浏览器要到下一帧才把旧 scrollTop 夹紧到
      // 新的可滚动范围。延后一帧再测量，否则会按旧滚动位置算出页面最底端。
      const frameId = window.requestAnimationFrame(() => {
        const hostMaxScroll = Math.max(0, host.scrollHeight - host.clientHeight);
        const currentHostScroll = Math.min(host.scrollTop, hostMaxScroll);
        const hostTop =
          hostAnchor.getBoundingClientRect().top -
          host.getBoundingClientRect().top +
          currentHostScroll -
          148;
        const nextHostTop = Math.min(hostMaxScroll, Math.max(0, hostTop));
        if (Math.abs(currentHostScroll - nextHostTop) <= 2) {
          lastPreviewScrollKeyRef.current = activeEditBlockKey;
          return;
        }
        const sameTarget = lastPreviewScrollKeyRef.current === activeEditBlockKey;
        lastPreviewScrollKeyRef.current = activeEditBlockKey;
        host.scrollTo({
          top: nextHostTop,
          behavior: reducedMotion || sameTarget ? 'auto' : 'smooth',
        });
      });
      return () => window.cancelAnimationFrame(frameId);
    }

    if (Math.abs(previewPaper.scrollTop - targetTop) <= 2) {
      lastPreviewScrollKeyRef.current = activeEditBlockKey;
      return;
    }
    const sameBlock = lastPreviewScrollKeyRef.current === activeEditBlockKey;
    lastPreviewScrollKeyRef.current = activeEditBlockKey;
    previewPaper.scrollTo({
      top: targetTop,
      behavior: reducedMotion || sameBlock ? 'auto' : 'smooth',
    });
  }, [
    activeEditBlockKey,
    blocks,
    mobilePane,
    previewFollowEnabled,
    reducedMotion,
  ]);

  if (loading) {
    return <div className={adminStyles.emptyText}>正在加载手记编辑器…</div>;
  }

  if (notFound || !form || !previewModel) {
    return (
      <div className={adminStyles.panel}>
        <h1 className={adminStyles.panelTitle}>未找到该手记</h1>
        <p className={adminStyles.emptyText}>{errorMsg ?? '目标手记不存在或已被删除。'}</p>
        <Link to="/admin/journals" className={adminStyles.btnPrimary}>
          返回手记列表
        </Link>
      </div>
    );
  }

  const statusLabel =
    saveState === 'saving'
      ? '正在保存至云端…'
      : saveState === 'cloud_saved'
        ? '已保存至云端'
        : saveState === 'local_saved'
          ? '本地已自动暂存'
          : saveState === 'idb_error'
            ? '本地暂存不可用（请及时保存至云端）'
            : saveState === 'dirty'
              ? '有未保存修改'
              : saveState === 'error'
                ? '保存未成功（快照已保留）'
                : '与云端同步';

  const statusClass =
    saveState === 'saving'
      ? styles.statusSaving
      : saveState === 'cloud_saved'
        ? styles.statusSaved
        : saveState === 'dirty' ||
            saveState === 'local_saved' ||
            saveState === 'idb_error' ||
            saveState === 'error'
          ? styles.statusDirty
          : '';

  return (
    <div
      ref={editorRootRef}
      className={styles.editorRoot}
      onFocusCapture={(event) => {
        const target = event.target as HTMLElement | null;
        const editPane = editPaneRef.current;
        if (!target || !editPane?.contains(target)) {
          return;
        }
        const blockCard = target?.closest<HTMLElement>('[data-block-key]');
        setActiveEditBlockKey(blockCard?.dataset.blockKey ?? null);
      }}
    >
      {/* 吸顶头部容器：确保滚动编辑长手记时保存按钮与恢复提示横幅始终清晰可见 */}
      <div className={styles.stickyHeader}>
        {/* 顶部工具栏 */}
        <div className={styles.toolbar}>
        <div className={styles.toolbarLeft}>
          <Link to="/admin/journals" className={`${adminStyles.btn} ${adminStyles.btnSmall}`}>
            ← 手记列表
          </Link>
          <span className={`${styles.statusPill} ${statusClass}`}>{statusLabel}</span>
          {form.status === 'published' ? (
            <Link
              to={`/journals/${form.slug}`}
              className={`${adminStyles.btnGhost} ${adminStyles.btnSmall}`}
            >
              查看公开页 ↗
            </Link>
          ) : null}
        </div>

        <div className={adminStyles.btnRow}>
          <div className={styles.mobileTabs}>
            <button
              type="button"
              className={`${mobilePane === 'edit' ? adminStyles.btnPrimary : adminStyles.btn} ${adminStyles.btnSmall}`}
              onClick={() => setMobilePane('edit')}
            >
              编辑
            </button>
            <button
              type="button"
              className={`${mobilePane === 'preview' ? adminStyles.btnPrimary : adminStyles.btn} ${adminStyles.btnSmall}`}
              onClick={() => setMobilePane('preview')}
            >
              预览
            </button>
          </div>
          <button
            type="button"
            className={adminStyles.btn}
            disabled={saving}
            onClick={() => void handleSave('draft')}
          >
            保存草稿
          </button>
          <button
            type="button"
            className={adminStyles.btnPrimary}
            disabled={saving}
            onClick={() => void handleSave(form.status === 'published' ? 'published' : 'published')}
          >
            {form.status === 'published' ? '保存并更新发布' : '发布手记'}
          </button>
        </div>
      </div>

      {/* 本地崩溃恢复横幅（区分 local_newer 与 cloud_newer，绝不静默覆盖云端新内容） */}
      {pendingSnapshot ? (
        <div
          className={`${styles.recoveryBanner} ${
            snapshotRelation === 'cloud_newer' ? styles.recoveryBannerDanger : ''
          }`}
          role="alert"
        >
          <div>
            <strong>
              {snapshotRelation === 'cloud_newer'
                ? '⚠ 检测到较旧的本地快照（云端内容比本地快照更新）'
                : '检测到未保存到云端的本地恢复快照'}
            </strong>
            <div>
              {snapshotRelation === 'cloud_newer'
                ? `本地快照保存于 ${new Date(pendingSnapshot.savedAt).toLocaleString()}，但云端手记已于 ${new Date(cloudUpdatedAt).toLocaleString()} 更新。系统不会自动覆盖云端内容，建议丢弃旧快照。`
                : `本地快照保存于 ${new Date(pendingSnapshot.savedAt).toLocaleString()}，包含 ${pendingSnapshot.blocks.length} 个正文模块。是否恢复继续编辑？`}
            </div>
          </div>
          <div className={adminStyles.btnRow}>
            <button
              type="button"
              className={`${adminStyles.btn} ${adminStyles.btnSmall}`}
              onClick={() => void handleDiscardSnapshot()}
            >
              丢弃本地快照
            </button>
            <button
              type="button"
              className={`${snapshotRelation === 'cloud_newer' ? adminStyles.btnDanger : adminStyles.btnPrimary} ${adminStyles.btnSmall}`}
              onClick={handleRestoreSnapshot}
            >
              {snapshotRelation === 'cloud_newer' ? '仍要强制恢复' : '恢复本地草稿'}
            </button>
          </div>
        </div>
      ) : null}
      </div>

      {errorMsg ? (
        <div className={adminStyles.noticeError} role="alert">
          {errorMsg}
        </div>
      ) : null}
      {okMsg ? <div className={adminStyles.noticeOk}>{okMsg}</div> : null}

      {/* 左右分栏工作区：左侧编辑表单 + 4 块编辑，右侧复用共用 BlockRenderer 实时预览 */}
      <div className={styles.workbench}>
        <div
          ref={editPaneRef}
          className={`${styles.pane} ${mobilePane !== 'edit' ? styles.hiddenPaneMobile : ''}`}
        >
          <section className={adminStyles.panel}>
            <h2 className={adminStyles.panelTitle}>手记基本档案</h2>
            <div className={adminStyles.form}>
              <div className={adminStyles.field}>
                <label className={adminStyles.label} htmlFor="ed-title">
                  标题
                </label>
                <input
                  id="ed-title"
                  className={adminStyles.input}
                  value={form.title}
                  disabled={saving}
                  onChange={(e) => patchForm({ title: e.target.value })}
                />
              </div>

              <div className={adminStyles.formRow2}>
                <div className={adminStyles.field}>
                  <label className={adminStyles.label} htmlFor="ed-slug">
                    Slug
                  </label>
                  <input
                    id="ed-slug"
                    className={adminStyles.input}
                    value={form.slug}
                    disabled={saving}
                    onChange={(e) => patchForm({ slug: e.target.value })}
                  />
                </div>
                <div className={adminStyles.field}>
                  <label className={adminStyles.label} htmlFor="ed-date">
                    旅行日期
                  </label>
                  <input
                    id="ed-date"
                    type="date"
                    className={adminStyles.input}
                    value={form.travelDate}
                    disabled={saving}
                    onChange={(e) => patchForm({ travelDate: e.target.value })}
                  />
                </div>
              </div>

              <div className={adminStyles.formRow2}>
                <div className={adminStyles.field}>
                  <label className={adminStyles.label} htmlFor="ed-trip">
                    归属旅程
                  </label>
                  <select
                    id="ed-trip"
                    className={adminStyles.select}
                    value={form.tripId}
                    disabled={saving}
                    onChange={(e) => patchForm({ tripId: e.target.value })}
                  >
                    <option value="">不归属旅程</option>
                    {trips.map((t) => (
                      <option key={t.id} value={t.id}>
                        {t.title}（{t.status}）
                      </option>
                    ))}
                  </select>
                </div>
                <div className={adminStyles.field}>
                  <label className={adminStyles.label} htmlFor="ed-node">
                    节点类型
                  </label>
                  <select
                    id="ed-node"
                    className={adminStyles.select}
                    value={form.nodeType}
                    disabled={saving}
                    onChange={(e) =>
                      patchForm({ nodeType: e.target.value as JournalNodeType })
                    }
                  >
                    <option value="normal">普通手记</option>
                    <option value="special">★ 特殊记忆</option>
                  </select>
                </div>
              </div>

              <div className={adminStyles.formRow2}>
                <div className={adminStyles.field}>
                  <label className={adminStyles.label} htmlFor="ed-perm">
                    授权状态（发布前必选）
                  </label>
                  <select
                    id="ed-perm"
                    className={adminStyles.select}
                    value={form.permissionStatus}
                    disabled={saving}
                    onChange={(e) =>
                      patchForm({ permissionStatus: e.target.value as PermissionStatus })
                    }
                  >
                    <option value="pending">待确认（pending）</option>
                    <option value="self">本人创作（self）</option>
                    <option value="authorized">已获授权（authorized）</option>
                  </select>
                </div>
                <div className={adminStyles.field}>
                  <label className={adminStyles.label} htmlFor="ed-author-mode">
                    署名模式
                  </label>
                  <select
                    id="ed-author-mode"
                    className={adminStyles.select}
                    value={form.authorDisplayMode}
                    disabled={saving}
                    onChange={(e) =>
                      patchForm({ authorDisplayMode: e.target.value as AuthorDisplayMode })
                    }
                  >
                    <option value="name">姓名</option>
                    <option value="nickname">昵称</option>
                    <option value="anonymous">匿名旅人</option>
                    <option value="hidden">隐藏</option>
                  </select>
                </div>
              </div>

              <div className={adminStyles.formRow2}>
                <div className={adminStyles.field}>
                  <label className={adminStyles.label} htmlFor="ed-author-name">
                    作者姓名
                  </label>
                  <input
                    id="ed-author-name"
                    className={adminStyles.input}
                    value={form.authorName}
                    disabled={saving}
                    onChange={(e) => patchForm({ authorName: e.target.value })}
                  />
                </div>
                <div className={adminStyles.field}>
                  <label className={adminStyles.label} htmlFor="ed-subtitle">
                    副标题（可选）
                  </label>
                  <input
                    id="ed-subtitle"
                    className={adminStyles.input}
                    value={form.subtitle}
                    disabled={saving}
                    onChange={(e) => patchForm({ subtitle: e.target.value })}
                  />
                </div>
              </div>

              <div className={adminStyles.field}>
                <label className={adminStyles.label}>手记封面（可选）</label>
                <div className={adminStyles.btnRow}>
                  <button
                    type="button"
                    className={`${adminStyles.btn} ${adminStyles.btnSmall}`}
                    disabled={saving}
                    onClick={() =>
                      setPickRequest({
                        label: '选择或上传手记封面图',
                        currentMediaId: form.coverMediaId ?? '',
                        onPicked: (m) => patchForm({ coverMediaId: m?.id ?? null }),
                      })
                    }
                  >
                    {form.coverMediaId ? '更换封面图' : '选择 / 上传封面图'}
                  </button>
                  {form.coverMediaId ? (
                    <button
                      type="button"
                      className={`${adminStyles.btnGhost} ${adminStyles.btnSmall}`}
                      disabled={saving}
                      onClick={() => patchForm({ coverMediaId: null })}
                    >
                      清除封面
                    </button>
                  ) : null}
                </div>
              </div>

              <JournalLocationsPicker
                locations={locations}
                value={form.locationLinks}
                disabled={saving}
                onChange={(next) => patchForm({ locationLinks: next })}
              />
            </div>
          </section>

          {/* 4 类正文模块编辑器 */}
          <BlockListEditor
            blocks={blocks}
            mediaMap={mediaMap}
            errors={blockErrors}
            disabled={saving}
            onChange={handleBlocksChange}
            onRequestPickImage={setPickRequest}
          />

          {/* 仅特殊记忆手记显示独立 flashback_config 元数据面板 */}
          {form.nodeType === 'special' ? (
            <FlashbackConfigPanel
              value={form.flashbackConfig}
              mediaMap={mediaMap}
              journalTitle={previewModel.detail.title}
              travelDate={previewModel.detail.travelDate}
              locationLabel={
                previewModel.detail.locations[0]
                  ? [
                      previewModel.detail.locations[0].country,
                      previewModel.detail.locations[0].name,
                    ]
                      .filter(Boolean)
                      .join(' · ')
                  : null
              }
              disabled={saving}
              onChange={(next) => patchForm({ flashbackConfig: next })}
              onRequestPickImage={setPickRequest}
            />
          ) : null}
        </div>

        {/* 实时预览：100% 复用公开阅读页的 JournalMetaHeader + BlockRenderer */}
        <aside
          className={`${styles.pane} ${mobilePane !== 'preview' ? styles.hiddenPaneMobile : ''}`}
          aria-label="手记实时预览"
        >
          <div ref={previewPaperRef} className={styles.previewPaper}>
            <div className={styles.previewTopline}>
              <span className={styles.previewBadge}>实时预览 · 跟随当前编辑位置</span>
              <button
                type="button"
                className={`${styles.previewFollowToggle} ${
                  previewFollowEnabled ? styles.previewFollowToggleActive : ''
                }`}
                aria-pressed={previewFollowEnabled}
                title="开启后，滚动或聚焦左侧编辑内容时，右侧实时预览会自动翻到对应段落"
                onClick={() => setPreviewFollowEnabled((prev) => !prev)}
              >
                {previewFollowEnabled ? '跟随已开启' : '跟随已关闭'}
              </button>
            </div>
            <article ref={previewArticleRef}>
              <JournalMetaHeader journal={previewModel.detail} />
              <BlockRenderer
                blocks={previewModel.previewBlocks}
                journalTitle={previewModel.detail.title}
              />
            </article>
          </div>
        </aside>
      </div>

      <MediaPickerModal
        open={Boolean(pickRequest)}
        title={pickRequest?.label ?? '选择或上传图片'}
        selectedId={pickRequest?.currentMediaId || null}
        onMediaAdded={(newMedia) => {
          setMediaList((prev) => [newMedia, ...prev]);
        }}
        onSelect={(m) => {
          pickRequest?.onPicked(m);
        }}
        onClose={() => setPickRequest(null)}
      />
    </div>
  );
}
