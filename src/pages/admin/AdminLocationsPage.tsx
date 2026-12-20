import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { ConfirmDialog } from '../../components/ConfirmDialog';
import styles from '../../features/admin/admin.module.css';
import { MediaPickerModal } from '../../features/media/MediaPickerModal';
import type { LocationRow } from '../../lib/db/database.types';
import {
  createLocation,
  deleteLocation,
  listAdminLocations,
  updateLocation,
} from '../../lib/supabase/adminApi';
import { formatDbError } from '../../utils/errorFormat';
import { isValidSlug, normalizeSlug } from '../../utils/slug';

export function AdminLocationsPage() {
  const [locations, setLocations] = useState<LocationRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [okMsg, setOkMsg] = useState<string | null>(null);

  const [editingId, setEditingId] = useState<string | null>(null);
  const [name, setName] = useState('');
  const [slug, setSlug] = useState('');
  const [country, setCountry] = useState('');
  const [region, setRegion] = useState('');
  const [lng, setLng] = useState('');
  const [lat, setLat] = useState('');
  const [stampCode, setStampCode] = useState('');
  const [description, setDescription] = useState('');
  const [coverMediaId, setCoverMediaId] = useState<string | null>(null);
  const [pickerOpen, setPickerOpen] = useState(false);
  const [pendingDelete, setPendingDelete] = useState<LocationRow | null>(null);

  const loadAll = useCallback(async () => {
    setLoading(true);
    try {
      setLocations(await listAdminLocations());
      setErrorMsg(null);
    } catch (err) {
      setErrorMsg(formatDbError(err, '加载地点列表失败'));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadAll();
  }, [loadAll]);

  const resetForm = () => {
    setEditingId(null);
    setName('');
    setSlug('');
    setCountry('');
    setRegion('');
    setLng('');
    setLat('');
    setStampCode('');
    setDescription('');
    setCoverMediaId(null);
  };

  const handleEdit = (loc: LocationRow) => {
    setEditingId(loc.id);
    setName(loc.name);
    setSlug(loc.slug);
    setCountry(loc.country);
    setRegion(loc.region ?? '');
    setLng(String(loc.lng));
    setLat(String(loc.lat));
    setStampCode(loc.stamp_code ?? '');
    setDescription(loc.description ?? '');
    setCoverMediaId(loc.cover_media_id);
    setErrorMsg(null);
    setOkMsg(null);
  };

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setErrorMsg(null);
    setOkMsg(null);

    const cleanSlug = normalizeSlug(slug || name);
    const parsedLng = Number(lng);
    const parsedLat = Number(lat);

    if (!name.trim() || !country.trim()) {
      setErrorMsg('请输入地点名称与国家。');
      return;
    }
    if (!isValidSlug(cleanSlug)) {
      setErrorMsg('slug 仅允许小写字母、数字与短横线。');
      return;
    }
    if (!Number.isFinite(parsedLng) || parsedLng < -180 || parsedLng > 180) {
      setErrorMsg('WGS-84 经度必须在 -180 到 180 之间。');
      return;
    }
    if (!Number.isFinite(parsedLat) || parsedLat < -90 || parsedLat > 90) {
      setErrorMsg('WGS-84 纬度必须在 -90 到 90 之间。');
      return;
    }

    setBusy(true);
    try {
      const payload = {
        name: name.trim(),
        slug: cleanSlug,
        country: country.trim(),
        region: region.trim() || null,
        lng: parsedLng,
        lat: parsedLat,
        stamp_code: stampCode.trim() || null,
        description: description.trim() || null,
        cover_media_id: coverMediaId,
      };
      if (editingId) {
        await updateLocation(editingId, payload);
        setOkMsg(`已更新地点「${payload.name}」。`);
      } else {
        await createLocation(payload);
        setOkMsg(`已创建地点「${payload.name}」。`);
      }
      resetForm();
      await loadAll();
    } catch (err) {
      setErrorMsg(formatDbError(err, '保存地点失败'));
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
      await deleteLocation(pendingDelete.id);
      if (editingId === pendingDelete.id) {
        resetForm();
      }
      setOkMsg(`已删除地点「${pendingDelete.name}」。`);
      setPendingDelete(null);
      await loadAll();
    } catch (err) {
      setErrorMsg(formatDbError(err, '删除地点失败'));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div>
      <div className={styles.pageHeader}>
        <div>
          <h1 className={styles.pageTitle}>地点管理</h1>
          <p className={styles.pageDesc}>维护 WGS-84 坐标、邮戳标识与地点代表封面。</p>
        </div>
      </div>

      {errorMsg ? <div className={styles.noticeError}>{errorMsg}</div> : null}
      {okMsg ? <div className={styles.noticeOk}>{okMsg}</div> : null}

      <div className={styles.splitGrid}>
        <section className={styles.panel}>
          <h2 className={styles.panelTitle}>{editingId ? '编辑地点' : '新建地点'}</h2>
          <form className={styles.form} onSubmit={(e) => void handleSubmit(e)}>
            <div className={styles.field}>
              <label className={styles.label} htmlFor="loc-name">
                地点名称
              </label>
              <input
                id="loc-name"
                className={styles.input}
                value={name}
                onChange={(e) => setName(e.target.value)}
                required
                placeholder="例如：京都"
              />
            </div>

            <div className={styles.field}>
              <label className={styles.label} htmlFor="loc-slug">
                Slug
              </label>
              <input
                id="loc-slug"
                className={styles.input}
                value={slug}
                onChange={(e) => setSlug(e.target.value)}
                required
                placeholder="例如：kyoto"
              />
            </div>

            <div className={styles.formRow2}>
              <div className={styles.field}>
                <label className={styles.label} htmlFor="loc-country">
                  国家
                </label>
                <input
                  id="loc-country"
                  className={styles.input}
                  value={country}
                  onChange={(e) => setCountry(e.target.value)}
                  required
                  placeholder="日本"
                />
              </div>
              <div className={styles.field}>
                <label className={styles.label} htmlFor="loc-region">
                  地区（可选）
                </label>
                <input
                  id="loc-region"
                  className={styles.input}
                  value={region}
                  onChange={(e) => setRegion(e.target.value)}
                  placeholder="关西"
                />
              </div>
            </div>

            <div className={styles.formRow2}>
              <div className={styles.field}>
                <label className={styles.label} htmlFor="loc-lng">
                  经度 lng (-180~180)
                </label>
                <input
                  id="loc-lng"
                  type="number"
                  step="any"
                  className={styles.input}
                  value={lng}
                  onChange={(e) => setLng(e.target.value)}
                  required
                  placeholder="135.7681"
                />
              </div>
              <div className={styles.field}>
                <label className={styles.label} htmlFor="loc-lat">
                  纬度 lat (-90~90)
                </label>
                <input
                  id="loc-lat"
                  type="number"
                  step="any"
                  className={styles.input}
                  value={lat}
                  onChange={(e) => setLat(e.target.value)}
                  required
                  placeholder="35.0116"
                />
              </div>
            </div>

            <div className={styles.field}>
              <label className={styles.label} htmlFor="loc-stamp">
                邮戳代码（可选）
              </label>
              <input
                id="loc-stamp"
                className={styles.input}
                value={stampCode}
                onChange={(e) => setStampCode(e.target.value)}
                placeholder="KYOTO · JP"
              />
            </div>

            <div className={styles.field}>
              <label className={styles.label} htmlFor="loc-desc">
                地点简介
              </label>
              <textarea
                id="loc-desc"
                className={styles.textarea}
                value={description}
                onChange={(e) => setDescription(e.target.value)}
              />
            </div>

            <div className={styles.field}>
              <label className={styles.label}>代表封面（可选）</label>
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
                {editingId ? '保存修改' : '创建地点'}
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
          <h2 className={styles.panelTitle}>地点列表（{locations.length}）</h2>
          {loading ? (
            <div className={styles.emptyText}>正在加载…</div>
          ) : locations.length === 0 ? (
            <div className={styles.emptyText}>暂无地点，请在左侧创建。</div>
          ) : (
            <div className={styles.itemList}>
              {locations.map((loc) => (
                <div key={loc.id} className={styles.itemCard}>
                  <div className={styles.itemMain}>
                    <div className={styles.itemTitle}>
                      {loc.name}
                      {loc.stamp_code ? (
                        <span className={`${styles.badge} ${styles.badgeDraft}`}>
                          {loc.stamp_code}
                        </span>
                      ) : null}
                    </div>
                    <div className={styles.itemMeta}>
                      {[loc.country, loc.region].filter(Boolean).join(' · ')} · slug: {loc.slug} · (
                      {loc.lng}, {loc.lat})
                    </div>
                  </div>
                  <div className={styles.btnRow}>
                    <button
                      type="button"
                      className={`${styles.btn} ${styles.btnSmall}`}
                      onClick={() => handleEdit(loc)}
                    >
                      编辑
                    </button>
                    <button
                      type="button"
                      className={`${styles.btnDanger} ${styles.btnSmall}`}
                      onClick={() => setPendingDelete(loc)}
                    >
                      删除
                    </button>
                  </div>
                </div>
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
        title="删除地点"
        description={`确认删除地点「${pendingDelete?.name ?? ''}」吗？若该地点仍被旅程站点或手记关联，数据库外键将拒绝删除。`}
        confirmLabel="确认删除"
        danger
        busy={busy}
        onCancel={() => setPendingDelete(null)}
        onConfirm={() => void handleConfirmDelete()}
      />
    </div>
  );
}
