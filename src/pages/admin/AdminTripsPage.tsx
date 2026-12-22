import { useCallback, useEffect, useMemo, useState, type FormEvent } from 'react';
import { ConfirmDialog } from '../../components/ConfirmDialog';
import styles from '../../features/admin/admin.module.css';
import { groupAdminTripsByYear } from '../../features/admin/adminGroupings';
import { TripStopsEditor } from '../../features/admin/TripStopsEditor';
import { MediaPickerModal } from '../../features/media/MediaPickerModal';
import type { LocationRow, TripStatus } from '../../lib/db/database.types';
import {
  addTripStop,
  createTrip,
  deleteTrip,
  deleteTripStop,
  listAdminLocations,
  listAdminTripsWithStops,
  reorderTripStops,
  updateTrip,
  type AdminTripWithStops,
} from '../../lib/supabase/adminApi';
import { formatDbError } from '../../utils/errorFormat';
import { isValidSlug, normalizeSlug } from '../../utils/slug';

export function AdminTripsPage() {
  const [trips, setTrips] = useState<AdminTripWithStops[]>([]);
  const [locations, setLocations] = useState<LocationRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [okMsg, setOkMsg] = useState<string | null>(null);

  const [editingId, setEditingId] = useState<string | null>(null);
  const [title, setTitle] = useState('');
  const [slug, setSlug] = useState('');
  const [startDate, setStartDate] = useState('');
  const [endDate, setEndDate] = useState('');
  const [description, setDescription] = useState('');
  const [coverMediaId, setCoverMediaId] = useState<string | null>(null);
  const [status, setStatus] = useState<TripStatus>('draft');
  const [pickerOpen, setPickerOpen] = useState(false);
  const [pendingDelete, setPendingDelete] = useState<AdminTripWithStops | null>(null);

  const loadAll = useCallback(async () => {
    setLoading(true);
    try {
      const [tList, lList] = await Promise.all([listAdminTripsWithStops(), listAdminLocations()]);
      setTrips(tList);
      setLocations(lList);
      setErrorMsg(null);
    } catch (err) {
      setErrorMsg(formatDbError(err, '加载旅程数据失败'));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadAll();
  }, [loadAll]);

  const tripYearGroups = useMemo(() => groupAdminTripsByYear(trips), [trips]);

  const resetForm = () => {
    setEditingId(null);
    setTitle('');
    setSlug('');
    setStartDate('');
    setEndDate('');
    setDescription('');
    setCoverMediaId(null);
    setStatus('draft');
  };

  const handleEdit = (trip: AdminTripWithStops) => {
    setEditingId(trip.id);
    setTitle(trip.title);
    setSlug(trip.slug);
    setStartDate(trip.start_date ?? '');
    setEndDate(trip.end_date ?? '');
    setDescription(trip.description ?? '');
    setCoverMediaId(trip.cover_media_id);
    setStatus(trip.status);
    setErrorMsg(null);
    setOkMsg(null);
  };

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setErrorMsg(null);
    setOkMsg(null);

    const cleanSlug = normalizeSlug(slug || title);
    if (!title.trim()) {
      setErrorMsg('请输入旅程标题。');
      return;
    }
    if (!isValidSlug(cleanSlug)) {
      setErrorMsg('slug 仅允许小写字母、数字与短横线。');
      return;
    }

    setBusy(true);
    try {
      const payload = {
        title: title.trim(),
        slug: cleanSlug,
        start_date: startDate || null,
        end_date: endDate || null,
        description: description.trim() || null,
        cover_media_id: coverMediaId,
        status,
      };
      if (editingId) {
        await updateTrip(editingId, payload);
        setOkMsg(`已更新旅程「${payload.title}」。`);
      } else {
        await createTrip(payload);
        setOkMsg(`已创建旅程「${payload.title}」。`);
      }
      resetForm();
      await loadAll();
    } catch (err) {
      setErrorMsg(formatDbError(err, '保存旅程失败'));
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
      await deleteTrip(pendingDelete.id);
      if (editingId === pendingDelete.id) {
        resetForm();
      }
      setOkMsg(`已删除旅程「${pendingDelete.title}」。`);
      setPendingDelete(null);
      await loadAll();
    } catch (err) {
      setErrorMsg(formatDbError(err, '删除旅程失败'));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div>
      <div className={styles.pageHeader}>
        <div>
          <h1 className={styles.pageTitle}>旅程管理</h1>
          <p className={styles.pageDesc}>新建默认为草稿；有序站点重排统一通过单事务 RPC 完成。</p>
        </div>
      </div>

      {errorMsg ? <div className={styles.noticeError}>{errorMsg}</div> : null}
      {okMsg ? <div className={styles.noticeOk}>{okMsg}</div> : null}

      <div className={styles.splitGrid}>
        <section className={styles.panel} data-tour="trips-form">
          <h2 className={styles.panelTitle}>{editingId ? '编辑旅程' : '新建旅程'}</h2>
          <form className={styles.form} onSubmit={(e) => void handleSubmit(e)}>
            <div className={styles.field}>
              <label className={styles.label} htmlFor="trip-title">
                标题
              </label>
              <input
                id="trip-title"
                className={styles.input}
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                required
                placeholder="例如：日本秋行 2026"
              />
            </div>

            <div className={styles.field}>
              <label className={styles.label} htmlFor="trip-slug">
                Slug（英文短标识）
              </label>
              <input
                id="trip-slug"
                className={styles.input}
                value={slug}
                onChange={(e) => setSlug(e.target.value)}
                required
                placeholder="例如：japan-autumn-2026"
              />
            </div>

            <div className={styles.formRow2}>
              <div className={styles.field}>
                <label className={styles.label} htmlFor="trip-start">
                  开始日期
                </label>
                <input
                  id="trip-start"
                  type="date"
                  className={styles.input}
                  value={startDate}
                  onChange={(e) => setStartDate(e.target.value)}
                />
              </div>
              <div className={styles.field}>
                <label className={styles.label} htmlFor="trip-end">
                  结束日期
                </label>
                <input
                  id="trip-end"
                  type="date"
                  className={styles.input}
                  value={endDate}
                  onChange={(e) => setEndDate(e.target.value)}
                />
              </div>
            </div>

            <div className={styles.field}>
              <label className={styles.label} htmlFor="trip-status">
                状态
              </label>
              <select
                id="trip-status"
                className={styles.select}
                value={status}
                onChange={(e) => setStatus(e.target.value as TripStatus)}
              >
                <option value="draft">草稿（draft）</option>
                <option value="published">已发布（published）</option>
              </select>
            </div>

            <div className={styles.field}>
              <label className={styles.label} htmlFor="trip-desc">
                简介
              </label>
              <textarea
                id="trip-desc"
                className={styles.textarea}
                value={description}
                onChange={(e) => setDescription(e.target.value)}
              />
            </div>

            <div className={styles.field}>
              <label className={styles.label}>封面媒体（可选）</label>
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

            <div className={styles.btnRow}>
              <button type="submit" className={styles.btnPrimary} disabled={busy}>
                {editingId ? '保存修改' : '创建旅程'}
              </button>
              {editingId ? (
                <button type="button" className={styles.btn} onClick={resetForm}>
                  取消编辑
                </button>
              ) : null}
            </div>
          </form>
        </section>

        <section className={styles.panel}>
          <h2 className={styles.panelTitle}>旅程列表（{trips.length}）</h2>
          <p className={styles.adminGroupHint}>
            优先按开始日期所在年份分组（降序）；缺少开始日期时参考结束日期，均缺失归入「年份未定」。
          </p>
          {loading ? (
            <div className={styles.emptyText}>正在加载…</div>
          ) : trips.length === 0 ? (
            <div className={styles.emptyText}>暂无旅程，请在左侧创建。</div>
          ) : (
            <div className={styles.adminGroupList}>
              {tripYearGroups.map((group) => (
                <section
                  key={group.key}
                  className={styles.adminGroup}
                  aria-label={`${group.label}，${group.trips.length} 条旅程`}
                >
                  <div className={styles.adminGroupHeader}>
                    <h3 className={styles.adminGroupTitle}>{group.label}</h3>
                    <span className={styles.adminGroupCount}>
                      {group.trips.length} 条
                    </span>
                  </div>
                  <div className={styles.itemList}>
                    {group.trips.map((trip) => (
                <div key={trip.id} className={styles.panel} style={{ marginBottom: 0 }}>
                  <div className={styles.itemCard} style={{ border: 'none', padding: 0, background: 'transparent' }}>
                    <div className={styles.itemMain}>
                      <div className={styles.itemTitle}>
                        {trip.title}
                        <span
                          className={`${styles.badge} ${
                            trip.status === 'published' ? styles.badgePub : styles.badgeDraft
                          }`}
                        >
                          {trip.status}
                        </span>
                      </div>
                      <div className={styles.itemMeta}>
                        slug: {trip.slug}
                        {trip.start_date ? ` · ${trip.start_date} → ${trip.end_date ?? '未定'}` : ''}
                      </div>
                    </div>
                    <div className={styles.btnRow}>
                      <button
                        type="button"
                        className={`${styles.btn} ${styles.btnSmall}`}
                        onClick={() => handleEdit(trip)}
                      >
                        编辑
                      </button>
                      <button
                        type="button"
                        className={`${styles.btnDanger} ${styles.btnSmall}`}
                        onClick={() => setPendingDelete(trip)}
                      >
                        删除
                      </button>
                    </div>
                  </div>

                  <TripStopsEditor
                    trip={trip}
                    locations={locations}
                    busy={busy}
                    onAddStop={async (locId, arrDate, notes) => {
                      setBusy(true);
                      setErrorMsg(null);
                      try {
                        const nextOrder =
                          trip.stops.reduce((max, s) => Math.max(max, s.stop_order), 0) + 1;
                        await addTripStop(trip.id, locId, nextOrder, arrDate, notes);
                        setOkMsg('已添加旅程站点。');
                        await loadAll();
                      } catch (err) {
                        setErrorMsg(formatDbError(err, '添加站点失败'));
                      } finally {
                        setBusy(false);
                      }
                    }}
                    onDeleteStop={async (stopId) => {
                      setBusy(true);
                      setErrorMsg(null);
                      try {
                        await deleteTripStop(stopId);
                        setOkMsg('已移除站点。');
                        await loadAll();
                      } catch (err) {
                        setErrorMsg(formatDbError(err, '移除站点失败'));
                      } finally {
                        setBusy(false);
                      }
                    }}
                    onReorderStops={async (orderedIds) => {
                      setBusy(true);
                      setErrorMsg(null);
                      try {
                        await reorderTripStops(trip.id, orderedIds);
                        setOkMsg('已通过单事务 RPC 更新站点顺序。');
                        await loadAll();
                      } catch (err) {
                        setErrorMsg(formatDbError(err, '站点重排失败'));
                      } finally {
                        setBusy(false);
                      }
                    }}
                  />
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
        title="删除旅程"
        description={`确认删除旅程「${pendingDelete?.title ?? ''}」吗？其下站点记录会一并级联删除，已发布手记的 trip_id 将自动置空。`}
        confirmLabel="确认删除"
        danger
        busy={busy}
        onCancel={() => setPendingDelete(null)}
        onConfirm={() => void handleConfirmDelete()}
      />
    </div>
  );
}
