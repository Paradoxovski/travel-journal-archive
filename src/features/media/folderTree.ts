import type { MediaFolderRow } from '../../lib/db/database.types';

export interface FolderTreeNode {
  folder: MediaFolderRow;
  parentId: string | null;
  depth: number;
  /** 从根到当前节点的完整路径（如 "日本 / 关西 / 京都"） */
  pathLabel: string;
  children: FolderTreeNode[];
  /** 当前节点下直接子文件夹 ID 列表 */
  directChildIds: string[];
  /** 包含自身与全部后代节点的 ID 集合 */
  subtreeIds: Set<string>;
}

export interface FolderTreeIndex {
  roots: FolderTreeNode[];
  nodeById: Map<string, FolderTreeNode>;
  /** 深度优先扁平化列表（便于下拉选单缩进展示） */
  flatNodes: FolderTreeNode[];
}

function sortFolders(list: readonly MediaFolderRow[]): MediaFolderRow[] {
  return list.slice().sort((a, b) => {
    if (a.sort_order !== b.sort_order) {
      return a.sort_order - b.sort_order;
    }
    return a.created_at.localeCompare(b.created_at);
  });
}

/**
 * 构建支持任意层级嵌套的媒体库文件夹树（自动防御脏数据自环/悬空 parent_id）
 */
export function buildFolderTree(folders: readonly MediaFolderRow[]): FolderTreeIndex {
  const byId = new Map<string, MediaFolderRow>();
  for (const f of folders) {
    byId.set(f.id, f);
  }

  const childrenMap = new Map<string | null, MediaFolderRow[]>();
  for (const f of sortFolders(folders)) {
    const rawParent = f.parent_id ?? null;
    // 防御无效外键或自引用：自动归为顶层根
    const safeParent =
      rawParent && rawParent !== f.id && byId.has(rawParent) ? rawParent : null;
    const bucket = childrenMap.get(safeParent) ?? [];
    bucket.push(f);
    childrenMap.set(safeParent, bucket);
  }

  const nodeById = new Map<string, FolderTreeNode>();
  const flatNodes: FolderTreeNode[] = [];
  const visited = new Set<string>();

  const buildNode = (
    folder: MediaFolderRow,
    parentId: string | null,
    depth: number,
    parentPath: string
  ): FolderTreeNode => {
    visited.add(folder.id);
    const pathLabel = parentPath ? `${parentPath} / ${folder.name}` : folder.name;
    const childRows = (childrenMap.get(folder.id) ?? []).filter(
      (c) => !visited.has(c.id)
    );
    const node: FolderTreeNode = {
      folder,
      parentId,
      depth,
      pathLabel,
      children: [],
      directChildIds: childRows.map((c) => c.id),
      subtreeIds: new Set([folder.id]),
    };
    nodeById.set(folder.id, node);
    flatNodes.push(node);

    for (const childRow of childRows) {
      const childNode = buildNode(childRow, folder.id, depth + 1, pathLabel);
      node.children.push(childNode);
      for (const id of childNode.subtreeIds) {
        node.subtreeIds.add(id);
      }
    }
    return node;
  };

  const roots: FolderTreeNode[] = [];
  for (const rootRow of childrenMap.get(null) ?? []) {
    if (!visited.has(rootRow.id)) {
      roots.push(buildNode(rootRow, null, 0, ''));
    }
  }

  // 极端环形脏数据兜底：把未访问到的节点安全挂回根部
  for (const f of sortFolders(folders)) {
    if (!visited.has(f.id)) {
      roots.push(buildNode(f, null, 0, ''));
    }
  }

  return { roots, nodeById, flatNodes };
}

/** 获取从根到指定文件夹的面包屑节点序列 */
export function getFolderBreadcrumbs(
  tree: FolderTreeIndex,
  folderId: string | null
): FolderTreeNode[] {
  if (!folderId) return [];
  const chain: FolderTreeNode[] = [];
  const guard = new Set<string>();
  let cur = tree.nodeById.get(folderId) ?? null;
  while (cur && !guard.has(cur.folder.id)) {
    guard.add(cur.folder.id);
    chain.unshift(cur);
    cur = cur.parentId ? (tree.nodeById.get(cur.parentId) ?? null) : null;
  }
  return chain;
}

/** 校验把 folderId 移动到 targetParentId 是否合法（严格禁止移动到自身或自身任意子孙目录） */
export function canMoveFolderToParent(
  tree: FolderTreeIndex,
  folderId: string,
  targetParentId: string | null
): boolean {
  if (targetParentId === null) {
    return true;
  }
  if (targetParentId === folderId) {
    return false;
  }
  const node = tree.nodeById.get(folderId);
  if (!node) {
    return false;
  }
  return !node.subtreeIds.has(targetParentId);
}

/** 获取某文件夹可移入的所有合法目标节点（自动排除自身、全部子孙与当前父级） */
export function getValidMoveTargets(
  tree: FolderTreeIndex,
  folderId: string
): FolderTreeNode[] {
  const selfNode = tree.nodeById.get(folderId);
  if (!selfNode) return [];
  return tree.flatNodes.filter(
    (node) =>
      !selfNode.subtreeIds.has(node.folder.id) &&
      node.folder.id !== selfNode.parentId
  );
}

/** 计算每个文件夹的子树总照片数（含直接照片与所有子文件夹照片） */
export function computeSubtreeMediaCounts(
  tree: FolderTreeIndex,
  directCounts: ReadonlyMap<string, number>
): Map<string, number> {
  const result = new Map<string, number>();
  for (const [id, node] of tree.nodeById.entries()) {
    let total = 0;
    for (const subId of node.subtreeIds) {
      total += directCounts.get(subId) ?? 0;
    }
    result.set(id, total);
  }
  return result;
}

/** 按当前展开集合，以深度优先顺序返回用户实际能看到的文件夹节点。 */
export function getVisibleFolderNodes(
  tree: FolderTreeIndex,
  expandedIds: ReadonlySet<string>
): FolderTreeNode[] {
  const visible: FolderTreeNode[] = [];
  const visit = (nodes: readonly FolderTreeNode[]) => {
    for (const node of nodes) {
      visible.push(node);
      if (expandedIds.has(node.folder.id) && node.children.length > 0) {
        visit(node.children);
      }
    }
  };
  visit(tree.roots);
  return visible;
}

/** 获取某文件夹全部祖先 ID（从近到远），用于自动展开当前筛选目标的路径。 */
export function getFolderAncestorIds(
  tree: FolderTreeIndex,
  folderId: string | null
): string[] {
  if (!folderId) return [];
  const ancestors: string[] = [];
  const seen = new Set<string>();
  let parentId = tree.nodeById.get(folderId)?.parentId ?? null;
  while (parentId && !seen.has(parentId)) {
    seen.add(parentId);
    ancestors.push(parentId);
    parentId = tree.nodeById.get(parentId)?.parentId ?? null;
  }
  return ancestors;
}

/**
 * 批量移动文件夹时只保留“最上层”的已选项：选中父文件夹与其子文件夹时，
 * 移动父文件夹本身就会带着整棵子树一起走，不再单独移动子文件夹（避免被提成同级）。
 */
export function getTopLevelSelectedFolderIds(
  tree: FolderTreeIndex,
  selectedIds: ReadonlySet<string>
): string[] {
  return tree.flatNodes
    .filter((node) => {
      if (!selectedIds.has(node.folder.id)) {
        return false;
      }
      return !getFolderAncestorIds(tree, node.folder.id).some((id) =>
        selectedIds.has(id)
      );
    })
    .map((node) => node.folder.id);
}
