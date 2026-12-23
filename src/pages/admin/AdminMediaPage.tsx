import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ConfirmDialog } from '../../components/ConfirmDialog';
import styles from '../../features/admin/admin.module.css';
import {
  buildFolderTree,
  canMoveFolderToParent,
  computeSubtreeMediaCounts,
  getFolderAncestorIds,
  getFolderBreadcrumbs,
  getTopLevelSelectedFolderIds,
  getValidMoveTargets,
  getVisibleFolderNodes,
  type FolderTreeNode,
} from '../../features/media/folderTree';
import { useBatchMediaUpload } from '../../features/media/useBatchMediaUpload';
import { useMediaDelete } from '../../features/media/useMediaDelete';
import type { MediaFolderRow, MediaRow } from '../../lib/db/database.types';
import { resolveMediaUrl } from '../../lib/storage/mediaStorage';
import {
  createMediaFolder,
  deleteMediaFolder,
  fetchMediaReferenceSummary,
  listAdminMedia,
  listMediaFolders,
  moveMediaFolderParent,
  moveMediaToFolder,
  renameMediaFolder,
  reorderMediaFolders,
  updateMediaAltText,
  type MediaReferenceSummary,
} from '../../lib/supabase/adminApi';
import { formatDbError } from '../../utils/errorFormat';
import mediaStyles from './AdminMediaPage.module.css';

type FolderFilter = 'all' | 'ungrouped' | string;

const STATUS_LABELS = {
  queued: '排队中',
  processing: '去 EXIF / 压缩中',
  uploading: '上传中',
  done: '已完成',
  error: '失败',
} as const;

export function AdminMediaPage() {
  const [items, setItems] = useState<MediaRow[]>([]);
  const [folders, setFolders] = useState<MediaFolderRow[]>([]);
  const [activeFolder, setActiveFolder] = useState<FolderFilter>('all');
  const [includeSubfolders, setIncludeSubfolders] = useState(true);
  const [openMenuFolderId, setOpenMenuFolderId] = useState<string | null>(null);
  const [moveFolderTarget, setMoveFolderTarget] = useState<string>('__root__');
  const [expandedFolderIds, setExpandedFolderIds] = useState<Set<string>>(
    () => new Set()
  );
  const [folderSelectionMode, setFolderSelectionMode] = useState(false);
  const [selectedFolderIds, setSelectedFolderIds] = useState<Set<string>>(
    () => new Set()
  );
  const [folderBatchTarget, setFolderBatchTarget] = useState<string>('__root__');
  const [selectedIds, setSelectedIds] = useState<Set<string>>(() => new Set());
  const [newFolderName, setNewFolderName] = useState('');
  const [moveTargetFolderId, setMoveTargetFolderId] = useState<string>('');
  const [dragOver, setDragOver] = useState(false);
  const [uploadDrawerOpen, setUploadDrawerOpen] = useState(false);

  const [loading, setLoading] = useState(true);
  const [folderBusy, setFolderBusy] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [okMsg, setOkMsg] = useState<string | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const folderSectionRef = useRef<HTMLElement | null>(null);
  const expandedInitializedRef = useRef(false);

  const [pendingDelete, setPendingDelete] = useState<MediaRow | null>(null);
  const [pendingDeleteFolders, setPendingDeleteFolders] = useState<
    MediaFolderRow[]
  >([]);
  const [refSummary, setRefSummary] = useState<MediaReferenceSummary | null>(null);

  const loadAll = useCallback(async () => {
    setLoading(true);
    try {
      const [mediaRows, folderRows] = await Promise.all([
        listAdminMedia(),
        listMediaFolders().catch(() => [] as MediaFolderRow[]),
      ]);
      setItems(mediaRows);
      setFolders(folderRows);
      setErrorMsg(null);
    } catch (err) {
      setErrorMsg(formatDbError(err, '读取媒体库失败'));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadAll();
  }, [loadAll]);

  // 点击文件夹区域外或按 Esc 自动关闭原地操作小面板
  useEffect(() => {
    if (!openMenuFolderId) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpenMenuFolderId(null);
    };
    const onClickOutside = (e: MouseEvent) => {
      if (
        folderSectionRef.current &&
        !folderSectionRef.current.contains(e.target as Node)
      ) {
        setOpenMenuFolderId(null);
      }
    };
    window.addEventListener('keydown', onKey);
    window.addEventListener('mousedown', onClickOutside);
    return () => {
      window.removeEventListener('keydown', onKey);
      window.removeEventListener('mousedown', onClickOutside);
    };
  }, [openMenuFolderId]);

  const batchUpload = useBatchMediaUpload((inserted) => {
    setItems((prev) => [inserted, ...prev.filter((m) => m.id !== inserted.id)]);
  });

  const del = useMediaDelete(() => {
    void loadAll();
  });

  const activeFolderId =
    activeFolder === 'all' || activeFolder === 'ungrouped' ? null : activeFolder;

  const folderTree = useMemo(() => buildFolderTree(folders), [folders]);

  const directCounts = useMemo(() => {
    const map = new Map<string, number>();
    let ungrouped = 0;
    for (const item of items) {
      if (item.folder_id) {
        map.set(item.folder_id, (map.get(item.folder_id) ?? 0) + 1);
      } else {
        ungrouped += 1;
      }
    }
    return { map, ungrouped };
  }, [items]);

  const subtreeCounts = useMemo(
    () => computeSubtreeMediaCounts(folderTree, directCounts.map),
    [folderTree, directCounts.map]
  );

  const breadcrumbs = useMemo(
    () => getFolderBreadcrumbs(folderTree, activeFolderId),
    [folderTree, activeFolderId]
  );

  const visibleFolderNodes = useMemo(
    () => getVisibleFolderNodes(folderTree, expandedFolderIds),
    [folderTree, expandedFolderIds]
  );
  const allVisibleFoldersSelected =
    visibleFolderNodes.length > 0 &&
    visibleFolderNodes.every((node) => selectedFolderIds.has(node.folder.id));
  const topLevelSelectedFolderNodes = useMemo(() => {
    const ids = new Set(getTopLevelSelectedFolderIds(folderTree, selectedFolderIds));
    return folderTree.flatNodes.filter((node) => ids.has(node.folder.id));
  }, [folderTree, selectedFolderIds]);
  const batchFolderMoveTargets = useMemo(
    () =>
      folderTree.flatNodes.filter((target) =>
        topLevelSelectedFolderNodes.every((node) =>
          canMoveFolderToParent(folderTree, node.folder.id, target.folder.id)
        )
      ),
    [folderTree, topLevelSelectedFolderNodes]
  );
  const hasMovableBatchFolders = topLevelSelectedFolderNodes.some(
    (node) =>
      node.parentId !==
      (folderBatchTarget === '__root__' ? null : folderBatchTarget)
  );

  // 第一次载入文件夹后默认展开顶层，直接看得到各根文件夹的子文件夹。
  useEffect(() => {
    if (loading || expandedInitializedRef.current) return;
    expandedInitializedRef.current = true;
    setExpandedFolderIds(
      new Set(
        folderTree.roots
          .filter((node) => node.children.length > 0)
          .map((node) => node.folder.id)
      )
    );
  }, [loading, folderTree]);

  // 刷新/删除后清理不再存在的展开项与选择项；批量目标失效时回到顶层。
  useEffect(() => {
    setSelectedFolderIds((prev) => {
      const next = new Set(
        [...prev].filter((id) => folderTree.nodeById.has(id))
      );
      return next.size === prev.size ? prev : next;
    });
    setExpandedFolderIds((prev) => {
      const next = new Set(
        [...prev].filter((id) => folderTree.nodeById.has(id))
      );
      return next.size === prev.size ? prev : next;
    });
  }, [folderTree]);

  useEffect(() => {
    if (
      folderBatchTarget !== '__root__' &&
      !batchFolderMoveTargets.some(
        (node) => node.folder.id === folderBatchTarget
      )
    ) {
      setFolderBatchTarget('__root__');
    }
  }, [batchFolderMoveTargets, folderBatchTarget]);

  const visibleItems = useMemo(() => {
    if (activeFolder === 'all') {
      return items;
    }
    if (activeFolder === 'ungrouped') {
      return items.filter((m) => !m.folder_id);
    }
    const node = folderTree.nodeById.get(activeFolder);
    if (includeSubfolders && node) {
      return items.filter((m) => Boolean(m.folder_id && node.subtreeIds.has(m.folder_id)));
    }
    return items.filter((m) => m.folder_id === activeFolder);
  }, [items, activeFolder, includeSubfolders, folderTree]);

  const handleEnqueueFiles = (files: FileList | null) => {
    if (!files || files.length === 0) return;
    batchUpload.enqueueFiles(files, activeFolderId);
    if (fileInputRef.current) {
      fileInputRef.current.value = '';
    }
  };

  const handleCreateFolder = async (parentId: string | null = activeFolderId, customName?: string) => {
    const clean = (customName ?? newFolderName).trim();
    if (!clean) return;
    const siblingCount = parentId
      ? (folderTree.nodeById.get(parentId)?.children.length ?? 0)
      : folderTree.roots.length;
    setFolderBusy(true);
    setErrorMsg(null);
    setOkMsg(null);
    try {
      const created = await createMediaFolder(clean, siblingCount, parentId);
      if (customName === undefined) {
        setNewFolderName('');
      }
      setFolders((prev) => [...prev, created]);
      if (parentId) {
        setExpandedFolderIds((prev) => new Set(prev).add(parentId));
      }
      setOpenMenuFolderId(null);
      setOkMsg(
        parentId
          ? `已在「${folderTree.nodeById.get(parentId)?.pathLabel ?? '上级目录'}」下创建子文件夹「${created.name}」。`
          : `已新建文件夹「${created.name}」。`
      );
    } catch (err) {
      setErrorMsg(formatDbError(err, '创建文件夹失败'));
    } finally {
      setFolderBusy(false);
    }
  };

  const handlePromptCreateSubfolder = (parent: MediaFolderRow) => {
    setOpenMenuFolderId(null);
    const subName = window.prompt(`在「${parent.name}」下新建子文件夹名称：`);
    if (!subName || !subName.trim()) return;
    void handleCreateFolder(parent.id, subName);
  };

  const openFolderView = (folderId: string | null) => {
    setActiveFolder(folderId ?? 'all');
    setOpenMenuFolderId(null);
    if (folderId) {
      const ancestors = getFolderAncestorIds(folderTree, folderId);
      if (ancestors.length > 0) {
        setExpandedFolderIds((prev) => {
          const next = new Set(prev);
          ancestors.forEach((id) => next.add(id));
          return next;
        });
      }
    }
  };

  const toggleFolderExpanded = (folderId: string) => {
    setExpandedFolderIds((prev) => {
      const next = new Set(prev);
      if (next.has(folderId)) next.delete(folderId);
      else next.add(folderId);
      return next;
    });
  };

  const expandAllFolders = () => {
    setExpandedFolderIds(
      new Set(
        folderTree.flatNodes
          .filter((node) => node.children.length > 0)
          .map((node) => node.folder.id)
      )
    );
  };

  const collapseAllFolders = () => {
    setExpandedFolderIds(new Set());
  };

  const toggleFolderMenu = (folder: MediaFolderRow) => {
    if (openMenuFolderId === folder.id) {
      setOpenMenuFolderId(null);
      return;
    }
    const moveTargets = getValidMoveTargets(folderTree, folder.id);
    setMoveFolderTarget(
      folder.parent_id
        ? '__root__'
        : (moveTargets[0]?.folder.id ?? '__root__')
    );
    setOpenMenuFolderId(folder.id);
  };

  const toggleFolderSelectionMode = () => {
    setOpenMenuFolderId(null);
    if (folderSelectionMode) {
      setFolderSelectionMode(false);
      setSelectedFolderIds(new Set());
    } else {
      setFolderSelectionMode(true);
    }
  };

  const toggleFolderSelection = (folderId: string) => {
    setSelectedFolderIds((prev) => {
      const next = new Set(prev);
      if (next.has(folderId)) next.delete(folderId);
      else next.add(folderId);
      return next;
    });
  };

  const toggleSelectAllVisibleFolders = () => {
    const visibleIds = visibleFolderNodes.map((node) => node.folder.id);
    const allVisibleSelected =
      visibleIds.length > 0 &&
      visibleIds.every((id) => selectedFolderIds.has(id));
    setSelectedFolderIds((prev) => {
      const next = new Set(prev);
      visibleIds.forEach((id) => {
        if (allVisibleSelected) next.delete(id);
        else next.add(id);
      });
      return next;
    });
  };

  const handleBatchMoveFolders = async () => {
    if (selectedFolderIds.size === 0) return;
    const targetParentId =
      folderBatchTarget === '__root__' ? null : folderBatchTarget;
    const selectedNodes = folderTree.flatNodes.filter((node) =>
      selectedFolderIds.has(node.folder.id)
    );
    if (
      selectedNodes.some(
        (node) =>
          !canMoveFolderToParent(folderTree, node.folder.id, targetParentId)
      )
    ) {
      setErrorMsg('所选文件夹中包含目标目录自身或其上级，不能形成循环层级。');
      return;
    }
    const topLevelNodes = topLevelSelectedFolderNodes;
    const movableNodes = topLevelNodes.filter(
      (node) => node.parentId !== targetParentId
    );
    if (movableNodes.length === 0) {
      setErrorMsg('所选文件夹已经位于目标位置，无需移动。');
      return;
    }
    const targetName = targetParentId
      ? (folderTree.nodeById.get(targetParentId)?.pathLabel ?? '目标目录')
      : '顶层根目录';
    const skippedCount = topLevelNodes.length - movableNodes.length;
    const movableIds = new Set(movableNodes.map((node) => node.folder.id));
    const topLevelIds = new Set(topLevelNodes.map((node) => node.folder.id));
    const carriedCount = selectedNodes.filter(
      (node) =>
        !topLevelIds.has(node.folder.id) &&
        getFolderAncestorIds(folderTree, node.folder.id).some((id) =>
          movableIds.has(id)
        )
    ).length;
    setFolderBusy(true);
    setErrorMsg(null);
    setOkMsg(null);
    let moved = 0;
    try {
      for (const node of movableNodes) {
        await moveMediaFolderParent(node.folder.id, targetParentId);
        moved += 1;
      }
      if (targetParentId) {
        setExpandedFolderIds((prev) => new Set(prev).add(targetParentId));
      }
      setSelectedFolderIds(new Set());
      setFolderSelectionMode(false);
      setOpenMenuFolderId(null);
      await loadAll();
      const skippedText =
        skippedCount > 0
          ? `另有 ${skippedCount} 个已在目标位置，未重复移动。`
          : '';
      const carriedText =
        carriedCount > 0 ? `，其 ${carriedCount} 个子文件夹随上级一起移动` : '';
      setOkMsg(
        `已将 ${moved} 个文件夹移至「${targetName}」${carriedText}。${skippedText}`
      );
    } catch (err) {
      await loadAll();
      setSelectedFolderIds(new Set());
      setFolderSelectionMode(false);
      if (moved > 0) {
        setErrorMsg(
          `已移动 ${moved} 个文件夹，后续移动失败：${formatDbError(err, '移动文件夹失败')}`
        );
      } else {
        setErrorMsg(formatDbError(err, '批量移动文件夹失败'));
      }
    } finally {
      setFolderBusy(false);
    }
  };

  const handleRenameFolder = async (folder: MediaFolderRow) => {
    setOpenMenuFolderId(null);
    const next = window.prompt('输入新的文件夹名称：', folder.name);
    if (next === null || !next.trim() || next.trim() === folder.name) return;
    setFolderBusy(true);
    setErrorMsg(null);
    try {
      const updated = await renameMediaFolder(folder.id, next);
      setFolders((prev) => prev.map((f) => (f.id === folder.id ? updated : f)));
      setOkMsg(`已重命名文件夹为「${updated.name}」。`);
    } catch (err) {
      setErrorMsg(formatDbError(err, '重命名文件夹失败'));
    } finally {
      setFolderBusy(false);
    }
  };

  const handleMoveFolder = async (folder: MediaFolderRow) => {
    const targetParentId = moveFolderTarget === '__root__' ? null : moveFolderTarget;
    if (!canMoveFolderToParent(folderTree, folder.id, targetParentId)) {
      setErrorMsg('不能将文件夹移动到自身或其子文件夹内部。');
      return;
    }
    setFolderBusy(true);
    setErrorMsg(null);
    setOkMsg(null);
    try {
      const updated = await moveMediaFolderParent(folder.id, targetParentId);
      setFolders((prev) => prev.map((f) => (f.id === folder.id ? updated : f)));
      setOpenMenuFolderId(null);
      if (targetParentId) {
        setExpandedFolderIds((prev) => new Set(prev).add(targetParentId));
      }
      const targetName = targetParentId
        ? (folderTree.nodeById.get(targetParentId)?.pathLabel ?? '目标目录')
        : '顶层根目录';
      setOkMsg(`已将文件夹「${folder.name}」移动至「${targetName}」。`);
    } catch (err) {
      setErrorMsg(formatDbError(err, '移动文件夹失败'));
    } finally {
      setFolderBusy(false);
    }
  };

  const handleMoveSiblingOrder = async (
    siblings: readonly MediaFolderRow[],
    index: number,
    delta: -1 | 1
  ) => {
    const targetIdx = index + delta;
    if (targetIdx < 0 || targetIdx >= siblings.length) return;
    const reorderedSiblings = siblings.slice();
    const [moved] = reorderedSiblings.splice(index, 1);
    reorderedSiblings.splice(targetIdx, 0, moved);

    const newOrderMap = new Map<string, number>();
    reorderedSiblings.forEach((s, idx) => newOrderMap.set(s.id, idx));
    setFolders((prev) =>
      prev.map((f) =>
        newOrderMap.has(f.id) ? { ...f, sort_order: newOrderMap.get(f.id)! } : f
      )
    );
    try {
      await reorderMediaFolders(reorderedSiblings.map((f) => f.id));
    } catch (err) {
      setErrorMsg(formatDbError(err, '更新文件夹顺序失败'));
      void loadAll();
    }
  };

  const handleConfirmDeleteFolders = async () => {
    if (pendingDeleteFolders.length === 0) return;
    const targets = pendingDeleteFolders;
    const deletingIds = new Set(targets.map((folder) => folder.id));
    let nextActiveFolder: FolderFilter = activeFolder;
    if (activeFolderId && deletingIds.has(activeFolderId)) {
      let parentId = folderTree.nodeById.get(activeFolderId)?.parentId ?? null;
      while (parentId && deletingIds.has(parentId)) {
        parentId = folderTree.nodeById.get(parentId)?.parentId ?? null;
      }
      nextActiveFolder = parentId ?? 'all';
    }
    setPendingDeleteFolders([]);
    setOpenMenuFolderId(null);
    setFolderBusy(true);
    setErrorMsg(null);
    setOkMsg(null);
    let deleted = 0;
    try {
      for (const target of targets) {
        await deleteMediaFolder(target.id);
        deleted += 1;
      }
      setActiveFolder(nextActiveFolder);
      setSelectedFolderIds(new Set());
      setFolderSelectionMode(false);
      await loadAll();
      setOkMsg(
        targets.length === 1
          ? `已删除文件夹「${targets[0].name}」，原有照片与未选中的子文件夹均已安全保留（照片移回未分组，子文件夹提升至最近的上级）。`
          : `已删除 ${deleted} 个文件夹，照片移回未分组；未被选中的子文件夹已安全提升至最近的上级。`
      );
    } catch (err) {
      await loadAll();
      setSelectedFolderIds(new Set());
      setFolderSelectionMode(false);
      if (deleted > 0) {
        setErrorMsg(
          `已删除 ${deleted} 个文件夹，后续删除失败：${formatDbError(err, '删除文件夹失败')}`
        );
      } else {
        setErrorMsg(formatDbError(err, '删除文件夹失败'));
      }
    } finally {
      setFolderBusy(false);
    }
  };

  const toggleSelect = (mediaId: string) => {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(mediaId)) next.delete(mediaId);
      else next.add(mediaId);
      return next;
    });
  };

  const handleBatchMove = async () => {
    if (selectedIds.size === 0) return;
    const targetId = moveTargetFolderId === '' ? null : moveTargetFolderId;
    setFolderBusy(true);
    setErrorMsg(null);
    setOkMsg(null);
    try {
      await moveMediaToFolder(Array.from(selectedIds), targetId);
      const count = selectedIds.size;
      setSelectedIds(new Set());
      await loadAll();
      const targetName = targetId
        ? (folderTree.nodeById.get(targetId)?.pathLabel ?? '目标文件夹')
        : '未分组';
      setOkMsg(`已将 ${count} 张照片移至「${targetName}」。`);
    } catch (err) {
      setErrorMsg(formatDbError(err, '移动照片失败'));
    } finally {
      setFolderBusy(false);
    }
  };

  const openDeleteConfirm = async (media: MediaRow) => {
    setPendingDelete(media);
    setRefSummary(null);
    try {
      setRefSummary(await fetchMediaReferenceSummary(media.id));
    } catch {
      setRefSummary(null);
    }
  };

  const handleUpdateAlt = async (media: MediaRow) => {
    const next = window.prompt('输入新的图片 alt 说明：', media.alt_text ?? '');
    if (next === null) return;
    try {
      await updateMediaAltText(media.id, next);
      await loadAll();
    } catch (err) {
      setErrorMsg(formatDbError(err, '更新图片说明失败'));
    }
  };

  const uploadPercent =
    batchUpload.totalCount > 0
      ? Math.round((batchUpload.doneCount / batchUpload.totalCount) * 100)
      : 0;
  const uploadHandleSummary =
    batchUpload.totalCount === 0
      ? '上传队列'
      : batchUpload.activeCount > 0
        ? `上传 ${batchUpload.doneCount}/${batchUpload.totalCount}`
        : batchUpload.errorCount > 0
          ? `失败 ${batchUpload.errorCount}`
          : `完成 ${batchUpload.doneCount}/${batchUpload.totalCount}`;

  const renderFolderNode = (node: FolderTreeNode) => {
    const folder = node.folder;
    const count = subtreeCounts.get(folder.id) ?? 0;
    const isActive = activeFolder === folder.id;
    const isMenuOpen = openMenuFolderId === folder.id;
    const hasChildren = node.children.length > 0;
    const isExpanded = expandedFolderIds.has(folder.id);
    const isSelected = selectedFolderIds.has(folder.id);
    const siblings = node.parentId
      ? (folderTree.nodeById.get(node.parentId)?.children.map((child) => child.folder) ?? [])
      : folderTree.roots.map((child) => child.folder);
    const siblingIndex = siblings.findIndex((item) => item.id === folder.id);
    const moveTargets = getValidMoveTargets(folderTree, folder.id);

    return (
      <div
        key={folder.id}
        className={mediaStyles.folderTreeItem}
        role="treeitem"
        aria-expanded={hasChildren ? isExpanded : undefined}
        aria-selected={folderSelectionMode ? isSelected : isActive}
        data-testid={`folder-node-${folder.id}`}
      >
        <div
          className={`${mediaStyles.folderRowWrap} ${
            isMenuOpen ? mediaStyles.folderRowMenuOpen : ''
          }`}
        >
          <div
            className={`${mediaStyles.folderRow} ${
              isActive ? mediaStyles.folderRowActive : ''
            } ${isSelected ? mediaStyles.folderRowSelected : ''}`}
            style={{
              paddingLeft: `${10 + Math.min(node.depth, 6) * 18}px`,
            }}
          >
            {folderSelectionMode ? (
              <input
                type="checkbox"
                className={mediaStyles.folderSelectCheckbox}
                checked={isSelected}
                onChange={() => toggleFolderSelection(folder.id)}
                aria-label={`选择文件夹「${folder.name}」`}
                data-testid={`folder-select-${folder.id}`}
              />
            ) : null}
            {hasChildren ? (
              <button
                type="button"
                className={mediaStyles.folderExpandBtn}
                aria-label={`${isExpanded ? '收起' : '展开'}「${folder.name}」的子文件夹`}
                aria-expanded={isExpanded}
                title={isExpanded ? '收起子文件夹' : '展开子文件夹'}
                onClick={() => toggleFolderExpanded(folder.id)}
                data-testid={`folder-expand-${folder.id}`}
              >
                <span
                  className={`${mediaStyles.folderExpandIcon} ${
                    isExpanded ? mediaStyles.folderExpandIconOpen : ''
                  }`}
                  aria-hidden="true"
                >
                  ▸
                </span>
              </button>
            ) : (
              <span className={mediaStyles.folderExpandSpacer} aria-hidden="true" />
            )}
            <button
              type="button"
              className={mediaStyles.folderMainBtn}
              onClick={() => openFolderView(folder.id)}
              aria-current={isActive ? 'true' : undefined}
              title={`查看「${node.pathLabel}」中的照片`}
              data-testid={`folder-open-${folder.id}`}
            >
              <span className={mediaStyles.folderName}>{folder.name}</span>
              <span className={mediaStyles.folderMeta}>
                {count} 张
                {hasChildren ? (
                  <span className={mediaStyles.folderChildMeta}>
                    {' '}
                    · {node.children.length} 个子文件夹
                  </span>
                ) : null}
              </span>
            </button>
            <button
              type="button"
              className={`${mediaStyles.folderManageBtn} ${
                isMenuOpen ? mediaStyles.folderManageBtnOpen : ''
              }`}
              onClick={() => toggleFolderMenu(folder)}
              aria-haspopup="menu"
              aria-expanded={isMenuOpen}
              aria-label={`管理文件夹「${folder.name}」`}
              data-testid={`folder-manage-${folder.id}`}
            >
              管理
              <span aria-hidden="true">▾</span>
            </button>
          </div>

          {isMenuOpen ? (
            <div
              className={mediaStyles.folderPopover}
              role="menu"
              aria-label={`文件夹「${folder.name}」操作面板`}
              data-testid="folder-action-popover"
            >
              <div className={mediaStyles.popoverHeader}>
                <span title={node.pathLabel}>{node.pathLabel}</span>
                <button
                  type="button"
                  className={mediaStyles.popoverClose}
                  aria-label="关闭操作面板"
                  onClick={() => setOpenMenuFolderId(null)}
                >
                  ×
                </button>
              </div>

              <div className={mediaStyles.popoverActions}>
                <button
                  type="button"
                  className={mediaStyles.popoverItemBtn}
                  disabled={folderBusy}
                  onClick={() => handlePromptCreateSubfolder(folder)}
                  data-testid="folder-new-subfolder-btn"
                >
                  <span>+ 新建子文件夹</span>
                </button>
                <button
                  type="button"
                  className={mediaStyles.popoverItemBtn}
                  disabled={folderBusy}
                  onClick={() => void handleRenameFolder(folder)}
                  data-testid="folder-rename-btn"
                >
                  <span>重命名</span>
                </button>
              </div>

              <div className={mediaStyles.popoverOrderRow}>
                <button
                  type="button"
                  className={`${styles.btn} ${styles.btnSmall}`}
                  disabled={siblingIndex <= 0 || folderBusy}
                  onClick={() =>
                    void handleMoveSiblingOrder(siblings, siblingIndex, -1)
                  }
                  data-testid="folder-move-prev-btn"
                >
                  ← 前移
                </button>
                <button
                  type="button"
                  className={`${styles.btn} ${styles.btnSmall}`}
                  disabled={
                    siblingIndex < 0 || siblingIndex === siblings.length - 1 || folderBusy
                  }
                  onClick={() =>
                    void handleMoveSiblingOrder(siblings, siblingIndex, 1)
                  }
                  data-testid="folder-move-next-btn"
                >
                  后移 →
                </button>
              </div>

              <div className={mediaStyles.popoverMoveBox}>
                <span className={mediaStyles.popoverLabel}>移动到其他文件夹</span>
                <select
                  className={styles.select}
                  value={moveFolderTarget}
                  onChange={(e) => setMoveFolderTarget(e.target.value)}
                  aria-label="选择目标父文件夹"
                  data-testid="folder-move-target-select"
                >
                  {folder.parent_id ? (
                    <option value="__root__">顶层根目录</option>
                  ) : null}
                  {moveTargets.map((target) => (
                    <option key={target.folder.id} value={target.folder.id}>
                      {target.pathLabel}
                    </option>
                  ))}
                </select>
                <button
                  type="button"
                  className={`${styles.btnPrimary} ${styles.btnSmall}`}
                  disabled={
                    folderBusy ||
                    (!folder.parent_id && moveFolderTarget === '__root__')
                  }
                  onClick={() => void handleMoveFolder(folder)}
                  data-testid="folder-move-confirm-btn"
                >
                  确认移动文件夹
                </button>
              </div>

              <div style={{ borderTop: '1px solid #ede4d6', paddingTop: 4 }}>
                <button
                  type="button"
                  className={`${mediaStyles.popoverItemBtn} ${mediaStyles.popoverDanger}`}
                  disabled={folderBusy}
                  onClick={() => {
                    setOpenMenuFolderId(null);
                    setPendingDeleteFolders([folder]);
                  }}
                  data-testid="folder-delete-btn"
                >
                  <span>删除文件夹（保留照片）</span>
                </button>
              </div>
            </div>
          ) : null}
        </div>

        {hasChildren && isExpanded ? (
          <div className={mediaStyles.folderTreeChildren} role="group">
            {node.children.map((child) => renderFolderNode(child))}
          </div>
        ) : null}
      </div>
    );
  };

  const deleteDescription = pendingDelete
    ? refSummary && refSummary.total > 0
      ? `检测到该图片当前存在 ${refSummary.total} 处引用（旅程封面 ${refSummary.tripCovers} / 地点封面 ${refSummary.locationCovers} / 手记封面 ${refSummary.journalCovers} / 正文块 ${refSummary.blockRefs} / 闪回 ${refSummary.flashbackRefs}）。\n\n继续执行时数据库 RPC 会以 23503 拒绝删除，原图将保持完好。`
      : `将先在浏览器 IndexedDB 记录 prepared 恢复任务，再调用数据库受控 RPC（admin_delete_media_checked）确认无引用并删除记录，最后清理 Storage 对象：${pendingDelete.storage_path}`
    : '';

  const pendingDeleteFolderNames = pendingDeleteFolders
    .slice(0, 8)
    .map((folder) => `「${folder.name}」`)
    .join('、');
  const folderDeleteDescription =
    pendingDeleteFolders.length === 0
      ? ''
      : pendingDeleteFolders.length === 1
        ? `确认删除文件夹「${pendingDeleteFolders[0].name}」吗？\n\n仅删除该文件夹节点，原有照片记录、Storage 文件及手记引用均完好保留（照片移回「未分组」）；若存在子文件夹，将自动提升至最近的上级目录。`
        : `确认删除以下 ${pendingDeleteFolders.length} 个文件夹吗？\n${pendingDeleteFolderNames}${
            pendingDeleteFolders.length > 8 ? ' 等' : ''
          }\n\n仅删除所选文件夹节点，照片和 Storage 文件及引用均完好保留（移回「未分组」）；未被选中的子文件夹自动提升至最近的上级目录。若同时选中上下级，两者都会删除。`;

  return (
    <div>
      <div className={styles.pageHeader}>
        <div>
          <h1 className={styles.pageTitle}>媒体库与文件夹管理</h1>
          <p className={styles.pageDesc}>
            支持批量拖拽并发上传（自动去 EXIF 朝向修正与双规格 WebP）、多级嵌套文件夹与引用保护安全删图。上传进度已收纳至右侧可拉出橱窗。
          </p>
        </div>
      </div>

      {errorMsg ? <div className={styles.noticeError}>{errorMsg}</div> : null}
      {okMsg ? <div className={styles.noticeOk}>{okMsg}</div> : null}
      {del.lastOutcome ? (
        <div
          className={
            del.lastOutcome.status === 'completed'
              ? styles.noticeOk
              : del.lastOutcome.status === 'refused_in_use'
                ? styles.noticeWarn
                : styles.noticeError
          }
          role="status"
        >
          {del.lastOutcome.message}
        </div>
      ) : null}

      <div className={mediaStyles.mediaWorkspace}>
      {/* 1. 精简批量上传面板（逐张进度已移至右侧可拉出橱窗，绝不遮挡照片网格） */}
      <section
        className={`${styles.panel} ${mediaStyles.mediaUploadPanel}`}
        data-tour="media-batch-upload"
      >
        <div className={styles.pageHeader} style={{ marginBottom: 10 }}>
          <h2 className={styles.panelTitle} style={{ margin: 0 }}>
            批量上传图片
            {activeFolderId ? (
              <span className={`${styles.badge} ${styles.badgePub}`} style={{ marginLeft: 8 }}>
                目标目录：{folderTree.nodeById.get(activeFolderId)?.pathLabel}
              </span>
            ) : (
              <span className={`${styles.badge} ${styles.badgeDraft}`} style={{ marginLeft: 8 }}>
                默认放入未分组
              </span>
            )}
          </h2>
          {batchUpload.totalCount > 0 ? (
            <button
              type="button"
              className={`${styles.btn} ${styles.btnSmall}`}
              onClick={() => setUploadDrawerOpen((prev) => !prev)}
            >
              {uploadDrawerOpen
                ? '收起上传橱窗'
                : `查看上传进度 (${batchUpload.doneCount}/${batchUpload.totalCount})`}
            </button>
          ) : null}
        </div>

        <div
          onDragOver={(e) => {
            e.preventDefault();
            setDragOver(true);
          }}
          onDragLeave={() => setDragOver(false)}
          onDrop={(e) => {
            e.preventDefault();
            setDragOver(false);
            handleEnqueueFiles(e.dataTransfer.files);
          }}
          style={{
            padding: '16px',
            border: `2px dashed ${dragOver ? 'var(--rust)' : '#d2c5b0'}`,
            borderRadius: 12,
            background: dragOver ? '#fff6f2' : '#faf6ee',
            textAlign: 'center',
            transition: 'border-color 0.16s ease, background-color 0.16s ease',
          }}
        >
          <p style={{ margin: '0 0 8px', fontSize: 13.5, color: '#473e34' }}>
            将多张 JPEG / PNG / WebP 照片拖放到此处，或一次选择多张（2 并发 · 右侧橱窗实时查看进度）
          </p>
          <input
            ref={fileInputRef}
            id="media-batch-file-input"
            type="file"
            multiple
            accept="image/jpeg,image/png,image/webp"
            onChange={(e) => handleEnqueueFiles(e.target.files)}
            data-testid="media-batch-input"
          />
        </div>
      </section>

      {/* 右侧竖向文件夹栏：与左侧照片区并排，充分利用宽屏空间 */}
      <section
        ref={folderSectionRef}
        className={`${styles.panel} ${mediaStyles.mediaFolderRail}`}
        data-tour="media-folders"
        aria-label="照片文件夹管理栏"
      >
        <div className={styles.pageHeader} style={{ marginBottom: 10 }}>
          <h2 className={styles.panelTitle} style={{ margin: 0 }}>
            照片文件夹（{folders.length}）
          </h2>
          <div className={styles.btnRow}>
            <input
              type="text"
              className={styles.input}
              style={{ width: 196 }}
              value={newFolderName}
              disabled={folderBusy}
              placeholder={
                activeFolderId
                  ? `在「${folderTree.nodeById.get(activeFolderId)?.folder.name}」下新建…`
                  : '输入新文件夹名称…'
              }
              onChange={(e) => setNewFolderName(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') {
                  e.preventDefault();
                  void handleCreateFolder(activeFolderId);
                }
              }}
              data-testid="new-folder-input"
            />
            <button
              type="button"
              className={`${styles.btnPrimary} ${styles.btnSmall}`}
              disabled={folderBusy || !newFolderName.trim()}
              onClick={() => void handleCreateFolder(activeFolderId)}
              data-testid="create-folder-btn"
            >
              {activeFolderId ? '+ 新建子文件夹' : '+ 新建文件夹'}
            </button>
            <button
              type="button"
              className={`${styles.btn} ${styles.btnSmall} ${
                folderSelectionMode ? mediaStyles.folderBatchToggleActive : ''
              }`}
              onClick={toggleFolderSelectionMode}
              aria-pressed={folderSelectionMode}
              data-testid="folder-batch-toggle"
            >
              {folderSelectionMode ? '退出批量管理' : '批量管理文件夹'}
            </button>
          </div>
        </div>

        {/* 面包屑路径导航 */}
        {breadcrumbs.length > 0 ? (
          <div className={mediaStyles.breadcrumbRow} aria-label="当前文件夹路径">
            <button
              type="button"
              className={mediaStyles.breadcrumbBtn}
              onClick={() => {
                setActiveFolder('all');
                setOpenMenuFolderId(null);
              }}
            >
              全部照片
            </button>
            {breadcrumbs.map((node, idx) => {
              const isLast = idx === breadcrumbs.length - 1;
              return (
                <span key={node.folder.id} style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}>
                  <span aria-hidden="true">/</span>
                  <button
                    type="button"
                    className={`${mediaStyles.breadcrumbBtn} ${
                      isLast ? mediaStyles.breadcrumbActive : ''
                    }`}
                    onClick={() => {
                      setActiveFolder(node.folder.id);
                      setOpenMenuFolderId(null);
                    }}
                  >
                    {node.folder.name}
                  </button>
                </span>
              );
            })}
            <label style={{ marginLeft: 'auto', display: 'inline-flex', alignItems: 'center', gap: 5, fontSize: 12, cursor: 'pointer' }}>
              <input
                type="checkbox"
                checked={includeSubfolders}
                onChange={(e) => setIncludeSubfolders(e.target.checked)}
              />
              包含子文件夹照片
            </label>
          </div>
        ) : null}

        <div className={mediaStyles.folderChipsRow}>
          <button
            type="button"
            className={`${mediaStyles.folderChip} ${
              activeFolder === 'all' ? mediaStyles.folderChipActive : ''
            }`}
            onClick={() => openFolderView(null)}
          >
            全部照片 ({items.length})
          </button>
          <button
            type="button"
            className={`${mediaStyles.folderChip} ${
              activeFolder === 'ungrouped' ? mediaStyles.folderChipActive : ''
            }`}
            onClick={() => {
              setActiveFolder('ungrouped');
              setOpenMenuFolderId(null);
            }}
          >
            未分组 ({directCounts.ungrouped})
          </button>
        </div>

        {folders.length === 0 ? (
          <div className={mediaStyles.folderTreeEmpty}>
            还没有照片文件夹。可在上方新建文件夹，或在某个文件夹的「管理」中新建子文件夹。
          </div>
        ) : (
          <>
            <div className={mediaStyles.folderTreeToolbar}>
              <span className={mediaStyles.folderTreeSummary}>
                共 {folders.length} 个文件夹 · {folderTree.roots.length} 个顶层
              </span>
              <div className={styles.btnRow}>
                <button
                  type="button"
                  className={`${styles.btnGhost} ${styles.btnSmall}`}
                  onClick={expandAllFolders}
                  disabled={folderBusy}
                  data-testid="folders-expand-all"
                >
                  展开全部
                </button>
                <button
                  type="button"
                  className={`${styles.btnGhost} ${styles.btnSmall}`}
                  onClick={collapseAllFolders}
                  disabled={folderBusy}
                  data-testid="folders-collapse-all"
                >
                  收起全部
                </button>
              </div>
            </div>

            {folderSelectionMode ? (
              <div
                className={mediaStyles.folderBatchBar}
                data-testid="folder-batch-bar"
              >
                <div className={mediaStyles.folderBatchSummary}>
                  <strong>已选 {selectedFolderIds.size} 个文件夹</strong>
                  <button
                    type="button"
                    className={mediaStyles.folderBatchLinkBtn}
                    onClick={toggleSelectAllVisibleFolders}
                    data-testid="folder-batch-select-visible"
                  >
                    {allVisibleFoldersSelected ? '取消全选可见' : '全选可见'}（
                    {visibleFolderNodes.length}）
                  </button>
                </div>
                <div className={mediaStyles.folderBatchControls}>
                  <select
                    className={styles.select}
                    value={folderBatchTarget}
                    onChange={(e) => setFolderBatchTarget(e.target.value)}
                    aria-label="批量移动文件夹的目标父目录"
                    data-testid="folder-batch-target"
                  >
                    <option value="__root__">移至：顶层根目录</option>
                    {batchFolderMoveTargets.map((node) => (
                      <option key={node.folder.id} value={node.folder.id}>
                        移至：{node.pathLabel}
                      </option>
                    ))}
                  </select>
                  <button
                    type="button"
                    className={`${styles.btnPrimary} ${styles.btnSmall}`}
                    disabled={
                      folderBusy ||
                      selectedFolderIds.size === 0 ||
                      !hasMovableBatchFolders
                    }
                    onClick={() => void handleBatchMoveFolders()}
                    data-testid="folder-batch-move-btn"
                  >
                    移动已选
                  </button>
                  <button
                    type="button"
                    className={`${styles.btnDanger} ${styles.btnSmall}`}
                    disabled={folderBusy || selectedFolderIds.size === 0}
                    onClick={() => {
                      setOpenMenuFolderId(null);
                      setPendingDeleteFolders(
                        folderTree.flatNodes
                          .filter((node) =>
                            selectedFolderIds.has(node.folder.id)
                          )
                          .map((node) => node.folder)
                      );
                    }}
                    data-testid="folder-batch-delete-btn"
                  >
                    删除已选
                  </button>
                  <button
                    type="button"
                    className={`${styles.btnGhost} ${styles.btnSmall}`}
                    onClick={toggleFolderSelectionMode}
                  >
                    退出
                  </button>
                </div>
                <p className={mediaStyles.folderBatchHint}>
                  同时选中上级与子文件夹时，移动只执行上级，整棵子树随行；删除会删除两者。
                </p>
              </div>
            ) : null}

            <div
              className={mediaStyles.folderTree}
              role="tree"
              aria-label="照片文件夹层级"
              aria-multiselectable={folderSelectionMode || undefined}
              data-testid="media-folder-tree"
            >
              {folderTree.roots.map((node) => renderFolderNode(node))}
            </div>
            <p className={mediaStyles.folderTreeHint}>
              点击名称查看该文件夹照片；点击箭头展开或收起子文件夹；点击「管理」可直接新建子文件夹、重命名、移动或删除，无需先进入。
            </p>
          </>
        )}
      </section>

      {/* 3. 前置 IndexedDB 三态待清理恢复队列 */}
      {del.pendingTasks.length > 0 ? (
        <section className={`${styles.panel} ${mediaStyles.mediaPendingPanel}`}>
          <h2 className={styles.panelTitle}>
            待恢复的媒体清理任务（IndexedDB · {del.pendingTasks.length}）
          </h2>
          <div className={styles.itemList}>
            {del.pendingTasks.map((task) => (
              <div key={task.mediaId} className={styles.itemCard}>
                <div className={styles.itemMain}>
                  <div className={styles.itemTitle} style={{ fontSize: 13 }}>
                    {task.mediaId}
                    <span className={`${styles.badge} ${styles.badgeWarn}`}>{task.status}</span>
                  </div>
                  <div className={styles.itemMeta}>
                    待清理路径：{task.remainingPaths.join(', ')}
                    {task.lastError ? ` · 上次错误：${task.lastError}` : ''}
                  </div>
                </div>
                <button
                  type="button"
                  className={`${styles.btnPrimary} ${styles.btnSmall}`}
                  disabled={del.busyId === task.mediaId}
                  onClick={() => void del.recoverTask(task)}
                >
                  {task.status === 'db_deleted' ? '重试清理 Storage' : '恢复核查'}
                </button>
              </div>
            ))}
          </div>
        </section>
      ) : null}

      {/* 4. 媒体网格 + 批量移动工具条 */}
      <section
        className={`${styles.panel} ${mediaStyles.mediaGridPanel}`}
        data-tour="media-grid"
      >
        <div className={styles.pageHeader} style={{ marginBottom: 12 }}>
          <h2 className={styles.panelTitle} style={{ margin: 0 }}>
            当前视图照片（{visibleItems.length}）
          </h2>
          <div className={styles.btnRow}>
            {visibleItems.length > 0 ? (
              <button
                type="button"
                className={`${styles.btnGhost} ${styles.btnSmall}`}
                onClick={() => {
                  if (selectedIds.size === visibleItems.length) {
                    setSelectedIds(new Set());
                  } else {
                    setSelectedIds(new Set(visibleItems.map((m) => m.id)));
                  }
                }}
              >
                {selectedIds.size === visibleItems.length && visibleItems.length > 0
                  ? '取消全选'
                  : '全选当前'}
              </button>
            ) : null}
            {selectedIds.size > 0 ? (
              <>
                <select
                  className={styles.select}
                  style={{ width: 196 }}
                  aria-label="选择目标文件夹"
                  value={moveTargetFolderId}
                  onChange={(e) => setMoveTargetFolderId(e.target.value)}
                >
                  <option value="">移回未分组</option>
                  {folderTree.flatNodes.map((node) => (
                    <option key={node.folder.id} value={node.folder.id}>
                      移至：{node.pathLabel}
                    </option>
                  ))}
                </select>
                <button
                  type="button"
                  className={`${styles.btnPrimary} ${styles.btnSmall}`}
                  disabled={folderBusy}
                  onClick={() => void handleBatchMove()}
                >
                  移动已选 ({selectedIds.size})
                </button>
              </>
            ) : null}
          </div>
        </div>

        {loading ? (
          <div className={styles.emptyText}>正在加载媒体库…</div>
        ) : visibleItems.length === 0 ? (
          <div className={styles.emptyText}>该视图下暂无照片，可在上方拖放上传或移动照片至此。</div>
        ) : (
          <div className={styles.mediaGrid}>
            {visibleItems.map((media) => {
              const checked = selectedIds.has(media.id);
              const folderLabel = media.folder_id
                ? (folderTree.nodeById.get(media.folder_id)?.pathLabel ?? '已分组')
                : '未分组';
              return (
                <div
                  key={media.id}
                  className={styles.mediaCard}
                  style={{
                    borderColor: checked ? 'var(--rust)' : undefined,
                    boxShadow: checked ? '0 0 0 2px rgba(169, 82, 59, 0.2)' : undefined,
                  }}
                >
                  <div style={{ position: 'relative' }}>
                    <img
                      className={styles.mediaThumb}
                      src={resolveMediaUrl(media.thumb_path)}
                      alt={media.alt_text ?? media.storage_path}
                      onClick={() => toggleSelect(media.id)}
                      style={{ cursor: 'pointer' }}
                      onError={(e) => {
                        const img = e.currentTarget;
                        if (!img.src.endsWith('/fallback-cover.svg')) {
                          img.src = '/fallback-cover.svg';
                        }
                      }}
                    />
                    <label
                      style={{
                        position: 'absolute',
                        top: 8,
                        left: 8,
                        display: 'inline-flex',
                        alignItems: 'center',
                        gap: 4,
                        padding: '2px 7px',
                        borderRadius: 999,
                        background: checked
                          ? 'var(--rust)'
                          : 'rgba(18, 22, 30, 0.72)',
                        color: '#ffffff',
                        fontSize: 10.5,
                        cursor: 'pointer',
                        maxWidth: 'calc(100% - 16px)',
                      }}
                    >
                      <input
                        type="checkbox"
                        checked={checked}
                        onChange={() => toggleSelect(media.id)}
                        style={{ margin: 0, flexShrink: 0 }}
                      />
                      <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                        {folderLabel}
                      </span>
                    </label>
                  </div>
                  <div className={styles.mediaBody}>
                    <div className={styles.itemTitle} style={{ fontSize: 13 }}>
                      {media.alt_text || '未命名图片'}
                    </div>
                    <div className={styles.mediaPath}>{media.storage_path}</div>
                    <div className={styles.mediaPath}>
                      {media.width ?? '?'}×{media.height ?? '?'} · {media.mime_type} ·{' '}
                      {media.exif_stripped ? '已剥离 EXIF' : '未处理'}
                    </div>
                    <div className={styles.btnRow} style={{ marginTop: 'auto', paddingTop: 4 }}>
                      <button
                        type="button"
                        className={`${styles.btn} ${styles.btnSmall}`}
                        onClick={() => void handleUpdateAlt(media)}
                      >
                        改说明
                      </button>
                      <button
                        type="button"
                        className={`${styles.btnDanger} ${styles.btnSmall}`}
                        disabled={del.busyId === media.id}
                        onClick={() => void openDeleteConfirm(media)}
                      >
                        安全删除
                      </button>
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </section>
      </div>

      {/* 右侧可拉出上传进度橱窗（收回态仍实时显示总进度与上传状况，不遮挡视野） */}
      <aside
        className={mediaStyles.uploadDockRoot}
        aria-label="上传进度橱窗"
        data-tour="media-upload-drawer"
        data-testid="media-upload-drawer"
      >
        <button
          type="button"
          className={mediaStyles.uploadDockHandle}
          aria-expanded={uploadDrawerOpen}
          aria-label={uploadDrawerOpen ? '收起上传进度橱窗' : '展开上传进度橱窗'}
          onClick={() => setUploadDrawerOpen((prev) => !prev)}
        >
          <span
            className={`${mediaStyles.handleBadge} ${
              batchUpload.errorCount > 0
                ? mediaStyles.handleBadgeErr
                : batchUpload.totalCount > 0 && batchUpload.activeCount === 0
                  ? mediaStyles.handleBadgeDone
                  : ''
            }`}
          >
            {batchUpload.totalCount > 0 ? `${uploadPercent}%` : '↑'}
          </span>
          <span className={mediaStyles.handleLabel}>{uploadHandleSummary}</span>
          {batchUpload.totalCount > 0 ? (
            <div className={mediaStyles.handleMiniBar} aria-hidden="true">
              <div
                className={`${mediaStyles.handleMiniBarFill} ${
                  batchUpload.errorCount > 0
                    ? mediaStyles.handleMiniBarErr
                    : batchUpload.activeCount === 0
                      ? mediaStyles.handleMiniBarDone
                      : ''
                }`}
                style={{ width: `${uploadPercent}%` }}
              />
            </div>
          ) : null}
        </button>

        {uploadDrawerOpen ? (
          <div className={mediaStyles.uploadDockPanel} data-testid="batch-upload-queue">
            <div className={mediaStyles.dockPanelHeader}>
              <div className={mediaStyles.dockTitleRow}>
                <span className={mediaStyles.dockTitle}>上传进度橱窗</span>
                <button
                  type="button"
                  className={mediaStyles.popoverClose}
                  aria-label="收起上传进度橱窗"
                  onClick={() => setUploadDrawerOpen(false)}
                >
                  ×
                </button>
              </div>
              <div className={mediaStyles.dockSummary}>
                总进度：{batchUpload.doneCount} / {batchUpload.totalCount}
                {batchUpload.activeCount > 0 ? ` · 进行中 ${batchUpload.activeCount}` : ''}
                {batchUpload.errorCount > 0 ? ` · 失败 ${batchUpload.errorCount}` : ''}
              </div>
              <div className={mediaStyles.dockProgressTrack}>
                <div
                  className={mediaStyles.dockProgressFill}
                  style={{ width: `${uploadPercent}%` }}
                />
              </div>
            </div>

            <div className={mediaStyles.dockScrollList}>
              {batchUpload.items.length === 0 ? (
                <div className={mediaStyles.dockEmpty}>
                  当前没有上传任务。在上方拖入或多选照片即可开始 2 并发上传。
                </div>
              ) : (
                batchUpload.items.map((task) => (
                  <div key={task.localId} className={mediaStyles.dockTaskCard}>
                    <div className={mediaStyles.dockTaskMain}>
                      <div className={mediaStyles.dockTaskName} title={task.fileName}>
                        {task.fileName}
                      </div>
                      <div className={mediaStyles.dockTaskMeta}>
                        {STATUS_LABELS[task.status]}
                        {task.error ? ` · ${task.error}` : ''}
                      </div>
                    </div>
                    {task.status === 'error' ? (
                      <button
                        type="button"
                        className={`${styles.btnPrimary} ${styles.btnSmall}`}
                        onClick={() => batchUpload.retryItem(task.localId)}
                      >
                        重试
                      </button>
                    ) : null}
                  </div>
                ))
              )}
            </div>

            {batchUpload.items.length > 0 ? (
              <div className={mediaStyles.dockFooter}>
                {batchUpload.errorCount > 0 ? (
                  <button
                    type="button"
                    className={`${styles.btnPrimary} ${styles.btnSmall}`}
                    onClick={() => {
                      for (const t of batchUpload.items) {
                        if (t.status === 'error') batchUpload.retryItem(t.localId);
                      }
                    }}
                  >
                    重试全部失败
                  </button>
                ) : (
                  <span style={{ fontSize: 11, color: '#7c6f60' }}>自动保留 2 并发</span>
                )}
                {batchUpload.doneCount > 0 ? (
                  <button
                    type="button"
                    className={`${styles.btnGhost} ${styles.btnSmall}`}
                    onClick={batchUpload.clearCompleted}
                  >
                    清空已完成
                  </button>
                ) : null}
              </div>
            ) : null}
          </div>
        ) : null}
      </aside>

      <ConfirmDialog
        open={Boolean(pendingDelete)}
        title="安全删除媒体"
        description={deleteDescription}
        confirmLabel="执行安全删除"
        danger
        busy={Boolean(pendingDelete && del.busyId === pendingDelete.id)}
        onCancel={() => setPendingDelete(null)}
        onConfirm={() => {
          if (!pendingDelete) return;
          const target = pendingDelete;
          setPendingDelete(null);
          void del.deleteMedia(target);
        }}
      />

      <ConfirmDialog
        open={pendingDeleteFolders.length > 0}
        title={
          pendingDeleteFolders.length > 1 ? '批量删除文件夹' : '删除文件夹'
        }
        description={folderDeleteDescription}
        confirmLabel={
          pendingDeleteFolders.length > 1
            ? `确认删除 ${pendingDeleteFolders.length} 个文件夹`
            : '确认删除文件夹'
        }
        danger
        busy={folderBusy}
        onCancel={() => setPendingDeleteFolders([])}
        onConfirm={() => void handleConfirmDeleteFolders()}
      />
    </div>
  );
}
