import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type FormEvent,
  type KeyboardEvent as ReactKeyboardEvent,
} from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { ConfirmDialog } from '../../components/ConfirmDialog';
import styles from '../../features/admin/admin.module.css';
import {
  JournalLocationsPicker,
  type SelectedLocationLink,
} from '../../features/admin/JournalLocationsPicker';
import { groupAdminJournalsByRegion } from '../../features/admin/adminGroupings';
import {
  buildAuthorSuggestions,
  filterAuthorSuggestions,
  type AuthorSuggestion,
} from '../../features/admin/authorSuggestions';
import { MediaPickerModal } from '../../features/media/MediaPickerModal';
import type {
  JournalNodeType,
  JournalStatus,
  LocationRow,
  PermissionStatus,
} from '../../lib/db/database.types';
import {
  createJournal,
  deleteJournal,
  listAdminJournals,
  listAdminLocations,
  listAdminTripsWithStops,
  syncJournalLocations,
  updateJournal,
  type AdminJournalWithLocations,
  type AdminTripWithStops,
} from '../../lib/supabase/adminApi';
import type { AuthorDisplayMode } from '../../types/domain';
import { formatDbError } from '../../utils/errorFormat';
import { isValidSlug, normalizeSlug } from '../../utils/slug';

export function AdminJournalsPage() {
  const navigate = useNavigate();
  const [journals, setJournals] = useState<AdminJournalWithLocations[]>([]);
  const [trips, setTrips] = useState<AdminTripWithStops[]>([]);
  const [locations, setLocations] = useState<LocationRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [okMsg, setOkMsg] = useState<string | null>(null);

  const [editing, setEditing] = useState<AdminJournalWithLocations | null>(null);
  const [title, setTitle] = useState('');
  const [slug, setSlug] = useState('');
  const [subtitle, setSubtitle] = useState('');
  const [excerpt, setExcerpt] = useState('');
  const [travelDate, setTravelDate] = useState(new Date().toISOString().slice(0, 10));
  const [tripId, setTripId] = useState('');
  const [nodeType, setNodeType] = useState<JournalNodeType>('normal');
  const [status, setStatus] = useState<JournalStatus>('draft');
  const [permissionStatus, setPermissionStatus] = useState<PermissionStatus>('pending');
  const [permissionNote, setPermissionNote] = useState('');
  const [authorName, setAuthorName] = useState('');
  const [authorNickname, setAuthorNickname] = useState('');
  const [authorSuggestionsOpen, setAuthorSuggestionsOpen] = useState(false);
  const [activeAuthorSuggestionIndex, setActiveAuthorSuggestionIndex] = useState(-1);
  const authorComboboxRef = useRef<HTMLDivElement>(null);
  const [authorDisplayMode, setAuthorDisplayMode] = useState<AuthorDisplayMode>('name');
  const [contributorNote, setContributorNote] = useState('');
  const [coverMediaId, setCoverMediaId] = useState<string | null>(null);
  const [selectedLinks, setSelectedLinks] = useState<SelectedLocationLink[]>([]);
  const [pickerOpen, setPickerOpen] = useState(false);
  const [pendingDelete, setPendingDelete] = useState<AdminJournalWithLocations | null>(null);

  const loadAll = useCallback(async () => {
    setLoading(true);
    try {
      const [jList, tList, lList] = await Promise.all([
        listAdminJournals(),
        listAdminTripsWithStops(),
        listAdminLocations(),
      ]);
      setJournals(jList);
      setTrips(tList);
      setLocations(lList);
      setErrorMsg(null);
    } catch (err) {
      setErrorMsg(formatDbError(err, '加载手记数据失败'));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadAll();
  }, [loadAll]);

  const journalRegionGroups = useMemo(
    () => groupAdminJournalsByRegion(journals, locations),
    [journals, locations]
  );
  const authorSuggestions = useMemo(
    () => buildAuthorSuggestions(journals),
    [journals]
  );
  const visibleAuthorSuggestions = useMemo(
    () => filterAuthorSuggestions(authorSuggestions, authorName),
    [authorSuggestions, authorName]
  );
  const showAuthorSuggestions =
    authorSuggestionsOpen && visibleAuthorSuggestions.length > 0;

  const closeAuthorSuggestions = () => {
    setAuthorSuggestionsOpen(false);
    setActiveAuthorSuggestionIndex(-1);
  };

  const applyAuthorSuggestion = (suggestion: AuthorSuggestion) => {
    setAuthorName(suggestion.name);
    setAuthorNickname(suggestion.nickname);
    closeAuthorSuggestions();
  };

  const handleAuthorInputKeyDown = (
    event: ReactKeyboardEvent<HTMLInputElement>
  ) => {
    if (event.key === 'ArrowDown') {
      event.preventDefault();
      setAuthorSuggestionsOpen(true);
      if (visibleAuthorSuggestions.length === 0) {
        return;
      }
      setActiveAuthorSuggestionIndex((previous) =>
        previous < 0 || previous >= visibleAuthorSuggestions.length - 1
          ? 0
          : previous + 1
      );
      return;
    }
    if (event.key === 'ArrowUp') {
      event.preventDefault();
      setAuthorSuggestionsOpen(true);
      if (visibleAuthorSuggestions.length === 0) {
        return;
      }
      setActiveAuthorSuggestionIndex((previous) =>
        previous <= 0 || previous > visibleAuthorSuggestions.length - 1
          ? visibleAuthorSuggestions.length - 1
          : previous - 1
      );
      return;
    }
    if (event.key === 'Escape') {
      closeAuthorSuggestions();
      return;
    }
    if (
      event.key === 'Enter' &&
      showAuthorSuggestions &&
      activeAuthorSuggestionIndex >= 0
    ) {
      const suggestion = visibleAuthorSuggestions[activeAuthorSuggestionIndex];
      if (suggestion) {
        event.preventDefault();
        applyAuthorSuggestion(suggestion);
      }
    }
  };

  const resetForm = () => {
    setEditing(null);
    setTitle('');
    setSlug('');
    setSubtitle('');
    setExcerpt('');
    setTravelDate(new Date().toISOString().slice(0, 10));
    setTripId('');
    setNodeType('normal');
    setStatus('draft');
    setPermissionStatus('pending');
    setPermissionNote('');
    setAuthorName('');
    setAuthorNickname('');
    closeAuthorSuggestions();
    setAuthorDisplayMode('name');
    setContributorNote('');
    setCoverMediaId(null);
    setSelectedLinks([]);
  };

  const handleEdit = (j: AdminJournalWithLocations) => {
    setEditing(j);
    setTitle(j.title);
    setSlug(j.slug);
    setSubtitle(j.subtitle ?? '');
    setExcerpt(j.excerpt ?? '');
    setTravelDate(j.travel_date);
    setTripId(j.trip_id ?? '');
    setNodeType(j.node_type);
    setStatus(j.status);
    setPermissionStatus(j.permission_status);
    setPermissionNote(j.permission_note ?? '');
    setAuthorName(j.author_name ?? '');
    setAuthorNickname(j.author_nickname ?? '');
    closeAuthorSuggestions();
    setAuthorDisplayMode(j.author_display_mode);
    setContributorNote(j.contributor_note ?? '');
    setCoverMediaId(j.cover_media_id);
    setSelectedLinks(
      j.location_links.map((l) => ({
        location_id: l.location_id,
        is_primary: l.is_primary,
        sort_order: l.sort_order,
      }))
    );
    setErrorMsg(null);
    setOkMsg(null);
  };

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setErrorMsg(null);
    setOkMsg(null);

    const cleanSlug = normalizeSlug(slug || title);
    if (!title.trim()) {
      setErrorMsg('请输入手记标题。');
      return;
    }
    if (!isValidSlug(cleanSlug)) {
      setErrorMsg('slug 仅允许小写字母、数字与短横线。');
      return;
    }
    if (!travelDate) {
      setErrorMsg('请选择旅行日期。');
      return;
    }
    if (status === 'published' && permissionStatus === 'pending') {
      setErrorMsg(
        '授权状态仍为「待确认（pending）」，必须选择「本人创作（self）」或「已获授权（authorized）」后才能发布手记。'
      );
      return;
    }

    setBusy(true);
    try {
      const payload = {
        trip_id: tripId || null,
        title: title.trim(),
        slug: cleanSlug,
        subtitle: subtitle.trim() || null,
        excerpt: excerpt.trim() || null,
        travel_date: travelDate,
        node_type: nodeType,
        status,
        cover_media_id: coverMediaId,
        author_name: authorName.trim() || null,
        author_nickname: authorNickname.trim() || null,
        author_display_mode: authorDisplayMode,
        contributor_note: contributorNote.trim() || null,
        permission_status: permissionStatus,
        permission_note: permissionNote.trim() || null,
      };

      let savedId: string;
      if (editing) {
        const updated = await updateJournal(editing.id, payload, editing.published_at);
        savedId = updated.id;
        await syncJournalLocations(savedId, selectedLinks);
        setOkMsg(`已更新手记「${updated.title}」。`);
        resetForm();
        await loadAll();
      } else {
        const created = await createJournal(payload);
        savedId = created.id;
        await syncJournalLocations(savedId, selectedLinks);
        // 创建手记后直接进入 4 块编辑器，减少二次点击
        navigate(`/admin/journals/${savedId}/edit`);
        return;
      }
    } catch (err) {
      setErrorMsg(formatDbError(err, '保存手记失败'));
    } finally {
      setBusy(false);
    }
  };

  const handleConfirmDelete = async () => {
    if (!pendingDelete) return;
    setBusy(true);
    setErrorMsg(null);
    setOkMsg(null);
    try {
      await deleteJournal(pendingDelete.id);
      if (editing?.id === pendingDelete.id) {
        resetForm();
      }
      setOkMsg(`已删除手记「${pendingDelete.title}」。`);
      setPendingDelete(null);
      await loadAll();
    } catch (err) {
      setErrorMsg(formatDbError(err, '删除手记失败'));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div>
      <div className={styles.pageHeader}>
        <div>
          <h1 className={styles.pageTitle}>手记管理</h1>
          <p className={styles.pageDesc}>
            新建默认草稿且授权为 pending；发布前必须确认授权（数据库同表 CHECK 双重保护）。点击右侧「编辑正文」即可进入 4 类块图文编辑器与实时预览。
          </p>
        </div>
      </div>

      {errorMsg ? <div className={styles.noticeError} role="alert">{errorMsg}</div> : null}
      {okMsg ? <div className={styles.noticeOk}>{okMsg}</div> : null}

      <div className={styles.splitGrid}>
        <section className={styles.panel} data-tour="journals-form">
          <h2 className={styles.panelTitle}>{editing ? '编辑手记' : '新建手记'}</h2>
          <form className={styles.form} onSubmit={(e) => void handleSubmit(e)}>
            <div className={styles.field}>
              <label className={styles.label} htmlFor="j-title">
                标题
              </label>
              <input
                id="j-title"
                className={styles.input}
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                required
              />
            </div>

            <div className={styles.formRow2}>
              <div className={styles.field}>
                <label className={styles.label} htmlFor="j-slug">
                  Slug
                </label>
                <input
                  id="j-slug"
                  className={styles.input}
                  value={slug}
                  onChange={(e) => setSlug(e.target.value)}
                  required
                />
              </div>
              <div className={styles.field}>
                <label className={styles.label} htmlFor="j-date">
                  旅行日期
                </label>
                <input
                  id="j-date"
                  type="date"
                  className={styles.input}
                  value={travelDate}
                  onChange={(e) => setTravelDate(e.target.value)}
                  required
                />
              </div>
            </div>

            <div className={styles.field}>
              <label className={styles.label} htmlFor="j-trip">
                归属旅程（可选）
              </label>
              <select
                id="j-trip"
                className={styles.select}
                value={tripId}
                onChange={(e) => setTripId(e.target.value)}
              >
                <option value="">不归属任何旅程</option>
                {trips.map((t) => (
                  <option key={t.id} value={t.id}>
                    {t.title}（{t.status}）
                  </option>
                ))}
              </select>
            </div>

            <div className={styles.formRow2}>
              <div className={styles.field}>
                <label className={styles.label} htmlFor="j-node-type">
                  节点类型
                </label>
                <select
                  id="j-node-type"
                  className={styles.select}
                  value={nodeType}
                  onChange={(e) => setNodeType(e.target.value as JournalNodeType)}
                >
                  <option value="normal">普通手记（normal）</option>
                  <option value="special">★ 特殊记忆（special）</option>
                </select>
              </div>
              <div className={styles.field}>
                <label className={styles.label} htmlFor="j-status">
                  发布状态
                </label>
                <select
                  id="j-status"
                  className={styles.select}
                  value={status}
                  onChange={(e) => setStatus(e.target.value as JournalStatus)}
                >
                  <option value="draft">草稿（draft）</option>
                  <option value="published">已发布（published）</option>
                  <option value="archived">已归档（archived）</option>
                </select>
              </div>
            </div>

            <div className={styles.formRow2}>
              <div className={styles.field}>
                <label className={styles.label} htmlFor="j-perm">
                  授权状态
                </label>
                <select
                  id="j-perm"
                  className={styles.select}
                  value={permissionStatus}
                  onChange={(e) => setPermissionStatus(e.target.value as PermissionStatus)}
                >
                  <option value="pending">待确认（pending）</option>
                  <option value="self">本人创作（self）</option>
                  <option value="authorized">已获授权（authorized）</option>
                </select>
              </div>
              <div className={styles.field}>
                <label className={styles.label} htmlFor="j-author-mode">
                  署名展示模式
                </label>
                <select
                  id="j-author-mode"
                  className={styles.select}
                  value={authorDisplayMode}
                  onChange={(e) => setAuthorDisplayMode(e.target.value as AuthorDisplayMode)}
                >
                  <option value="name">姓名（name）</option>
                  <option value="nickname">昵称（nickname）</option>
                  <option value="anonymous">匿名旅人（anonymous）</option>
                  <option value="hidden">隐藏（hidden）</option>
                </select>
              </div>
            </div>

            <div className={styles.formRow2}>
              <div className={styles.field}>
                <label className={styles.label} htmlFor="j-author-name">
                  作者姓名
                </label>
                <div
                  ref={authorComboboxRef}
                  className={styles.authorCombobox}
                  onBlur={(event) => {
                    if (
                      !event.currentTarget.contains(
                        event.relatedTarget as Node | null
                      )
                    ) {
                      closeAuthorSuggestions();
                    }
                  }}
                >
                  <input
                    id="j-author-name"
                    className={styles.input}
                    value={authorName}
                    role="combobox"
                    aria-autocomplete="list"
                    aria-expanded={showAuthorSuggestions}
                    aria-controls="j-author-suggestions"
                    aria-activedescendant={
                      showAuthorSuggestions && activeAuthorSuggestionIndex >= 0
                        ? `j-author-option-${activeAuthorSuggestionIndex}`
                        : undefined
                    }
                    autoComplete="off"
                    onFocus={() => setAuthorSuggestionsOpen(true)}
                    onChange={(e) => {
                      setAuthorName(e.target.value);
                      setAuthorSuggestionsOpen(true);
                      setActiveAuthorSuggestionIndex(-1);
                    }}
                    onKeyDown={handleAuthorInputKeyDown}
                  />
                  {showAuthorSuggestions ? (
                    <div
                      id="j-author-suggestions"
                      className={styles.authorSuggestions}
                      role="listbox"
                      aria-label="已有作者建议"
                    >
                      <div className={styles.authorSuggestionsHeader}>
                        <span>已有作者</span>
                        <span>点选可同时填入姓名与昵称</span>
                      </div>
                      {visibleAuthorSuggestions.map((suggestion, index) => (
                        <button
                          key={suggestion.name}
                          id={`j-author-option-${index}`}
                          type="button"
                          role="option"
                          aria-selected={index === activeAuthorSuggestionIndex}
                          className={`${styles.authorSuggestionOption} ${
                            index === activeAuthorSuggestionIndex
                              ? styles.authorSuggestionOptionActive
                              : ''
                          }`}
                          onPointerDown={(event) => {
                            if (event.pointerType !== 'mouse') {
                              event.preventDefault();
                              applyAuthorSuggestion(suggestion);
                            }
                          }}
                          onClick={() => applyAuthorSuggestion(suggestion)}
                        >
                          <span className={styles.authorSuggestionMain}>
                            <span className={styles.authorSuggestionName}>
                              {suggestion.name}
                            </span>
                            <span
                              className={
                                suggestion.nickname
                                  ? styles.authorSuggestionNick
                                  : styles.authorSuggestionNickEmpty
                              }
                            >
                              {suggestion.nickname
                                ? `昵称 · ${suggestion.nickname}`
                                : '未记录昵称'}
                            </span>
                          </span>
                          <span className={styles.authorSuggestionAction}>
                            {suggestion.nickname ? '一键填入' : '填入姓名'}
                          </span>
                        </button>
                      ))}
                    </div>
                  ) : null}
                </div>
              </div>
              <div className={styles.field}>
                <label className={styles.label} htmlFor="j-author-nick">
                  作者昵称
                </label>
                <input
                  id="j-author-nick"
                  className={styles.input}
                  value={authorNickname}
                  onChange={(e) => setAuthorNickname(e.target.value)}
                />
              </div>
            </div>

            <div className={styles.field}>
              <label className={styles.label} htmlFor="j-subtitle">
                副标题（可选）
              </label>
              <input
                id="j-subtitle"
                className={styles.input}
                value={subtitle}
                onChange={(e) => setSubtitle(e.target.value)}
              />
            </div>

            <div className={styles.field}>
              <label className={styles.label} htmlFor="j-excerpt">
                摘要（可选）
              </label>
              <textarea
                id="j-excerpt"
                className={styles.textarea}
                value={excerpt}
                onChange={(e) => setExcerpt(e.target.value)}
              />
            </div>

            <div className={styles.field}>
              <label className={styles.label} htmlFor="j-perm-note">
                授权/供稿备注（可选）
              </label>
              <input
                id="j-perm-note"
                className={styles.input}
                value={permissionNote}
                onChange={(e) => setPermissionNote(e.target.value)}
              />
            </div>

            <div className={styles.field}>
              <label className={styles.label}>封面图片（可选）</label>
              <div className={styles.btnRow}>
                <button
                  type="button"
                  className={`${styles.btn} ${styles.btnSmall}`}
                  onClick={() => setPickerOpen(true)}
                >
                  {coverMediaId ? `已选封面 (${coverMediaId.slice(0, 8)}…)` : '选择封面图'}
                </button>
                {coverMediaId ? (
                  <button
                    type="button"
                    className={`${styles.btnGhost} ${styles.btnSmall}`}
                    onClick={() => setCoverMediaId(null)}
                  >
                    清除
                  </button>
                ) : null}
              </div>
            </div>

            <JournalLocationsPicker
              locations={locations}
              value={selectedLinks}
              disabled={busy}
              onChange={setSelectedLinks}
            />

            <div className={styles.btnRow}>
              <button type="submit" className={styles.btnPrimary} disabled={busy}>
                {editing ? '保存修改' : '创建手记'}
              </button>
              {editing ? (
                <button type="button" className={styles.btn} onClick={resetForm}>
                  取消编辑
                </button>
              ) : null}
            </div>
          </form>
        </section>

        <section className={styles.panel} data-tour="journals-list">
          <h2 className={styles.panelTitle}>手记列表（{journals.length}）</h2>
          <p className={styles.adminGroupHint}>
            按主地点所在国家 · 地区分组；同组内按旅行日期倒序。
          </p>
          {loading ? (
            <div className={styles.emptyText}>正在加载…</div>
          ) : journals.length === 0 ? (
            <div className={styles.emptyText}>暂无手记，请在左侧创建。</div>
          ) : (
            <div className={styles.adminGroupList}>
              {journalRegionGroups.map((group) => (
                <section
                  key={group.key}
                  className={styles.adminGroup}
                  aria-label={`${group.label}，${group.journals.length} 篇手记`}
                >
                  <div className={styles.adminGroupHeader}>
                    <h3 className={styles.adminGroupTitle}>{group.label}</h3>
                    <span className={styles.adminGroupCount}>
                      {group.journals.length} 篇
                    </span>
                  </div>
                  <div className={styles.itemList}>
                    {group.journals.map((j) => (
                      <div key={j.id} className={styles.itemCard}>
                        <div className={styles.itemMain}>
                          <div className={styles.itemTitle}>
                            {j.node_type === 'special' ? '★ ' : ''}
                            {j.title}
                            <span
                              className={`${styles.badge} ${
                                j.status === 'published'
                                  ? styles.badgePub
                                  : styles.badgeDraft
                              }`}
                            >
                              {j.status}
                            </span>
                            {j.permission_status === 'pending' ? (
                              <span className={`${styles.badge} ${styles.badgeWarn}`}>
                                pending
                              </span>
                            ) : null}
                          </div>
                          <div className={styles.itemMeta}>
                            {j.travel_date} · slug: {j.slug} · 关联{' '}
                            {j.location_links.length} 个地点
                          </div>
                        </div>
                        <div className={styles.btnRow}>
                          <Link
                            to={`/admin/journals/${j.id}/edit`}
                            className={`${styles.btnPrimary} ${styles.btnSmall}`}
                          >
                            编辑正文
                          </Link>
                          {j.status === 'published' ? (
                            <Link
                              to={`/journals/${j.slug}`}
                              className={`${styles.btn} ${styles.btnSmall}`}
                            >
                              预览
                            </Link>
                          ) : null}
                          <button
                            type="button"
                            className={`${styles.btn} ${styles.btnSmall}`}
                            onClick={() => handleEdit(j)}
                          >
                            改档案
                          </button>
                          <button
                            type="button"
                            className={`${styles.btnDanger} ${styles.btnSmall}`}
                            onClick={() => setPendingDelete(j)}
                          >
                            删除
                          </button>
                        </div>
                      </div>
                    ))}
                  </div>
                </section>
              ))}
            </div>
          )}
        </section>
      </div>

      <MediaPickerModal
        open={pickerOpen}
        selectedId={coverMediaId}
        onSelect={(m) => setCoverMediaId(m?.id ?? null)}
        onClose={() => setPickerOpen(false)}
      />

      <ConfirmDialog
        open={Boolean(pendingDelete)}
        title="删除手记"
        description={`确认删除手记「${pendingDelete?.title ?? ''}」吗？其下关联地点与正文块将级联删除。`}
        confirmLabel="确认删除"
        danger
        busy={busy}
        onCancel={() => setPendingDelete(null)}
        onConfirm={() => void handleConfirmDelete()}
      />
    </div>
  );
}
