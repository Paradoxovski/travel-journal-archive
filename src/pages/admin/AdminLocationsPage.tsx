import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import { ConfirmDialog } from '../../components/ConfirmDialog';
import styles from '../../features/admin/admin.module.css';
import { groupAdminLocationsByRegion } from '../../features/admin/adminGroupings';
import { LocationMiniPickerMap } from '../../features/map/LocationMiniPickerMap';
import { MediaPickerModal } from '../../features/media/MediaPickerModal';
import type { LocationRow } from '../../lib/db/database.types';
import {
  searchPlacesByName,
  type GeocodingCandidate,
} from '../../lib/geo/geocoder';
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
  const [province, setProvince] = useState('');
  const [city, setCity] = useState('');
  const [region, setRegion] = useState('');
  const [lng, setLng] = useState('');
  const [lat, setLat] = useState('');
  const [stampCode, setStampCode] = useState('');
  const [description, setDescription] = useState('');
  const [coverMediaId, setCoverMediaId] = useState<string | null>(null);
  const [pickerOpen, setPickerOpen] = useState(false);
  const [pendingDelete, setPendingDelete] = useState<LocationRow | null>(null);

  const [geoQuery, setGeoQuery] = useState('');
  const [geoLoading, setGeoLoading] = useState(false);
  const [geoError, setGeoError] = useState<string | null>(null);
  const [geoResults, setGeoResults] = useState<GeocodingCandidate[]>([]);
  const geoAbortRef = useRef<AbortController | null>(null);

  const handleGeoSearch = async () => {
    const q = geoQuery.trim();
    if (!q) return;
    geoAbortRef.current?.abort();
    const controller = new AbortController();
    geoAbortRef.current = controller;
    setGeoLoading(true);
    setGeoError(null);
    try {
      const results = await searchPlacesByName(q, controller.signal);
      setGeoResults(results);
      if (results.length === 0) {
        setGeoError('未找到匹配的地理坐标，请尝试更换地名关键词或直接在下方地图点选。');
      }
    } catch (err) {
      if ((err as Error)?.name !== 'AbortError') {
        setGeoError(
          err instanceof Error
            ? err.message
            : '地名检索失败，请使用下方地图点选或手动输入坐标。'
        );
      }
    } finally {
      setGeoLoading(false);
    }
  };

  const handleApplyCandidate = (candidate: GeocodingCandidate) => {
    setName(candidate.name);
    if (!slug.trim()) {
      const guessed = normalizeSlug(candidate.name);
      if (guessed) setSlug(guessed);
    }
    if (candidate.country) setCountry(candidate.country);
    setProvince(candidate.province ?? '');
    setCity(candidate.city ?? '');
    if (candidate.region) setRegion(candidate.region);
    setLng(String(candidate.lng));
    setLat(String(candidate.lat));
    setGeoResults([]);
    setGeoError(null);
    setOkMsg(`已定位至「${candidate.displayLabel}」(${candidate.lng}, ${candidate.lat})，可在下方地图微调或直接创建。`);
  };

  const parsedMapLng = lng.trim() !== '' && Number.isFinite(Number(lng)) ? Number(lng) : null;
  const parsedMapLat = lat.trim() !== '' && Number.isFinite(Number(lat)) ? Number(lat) : null;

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

  const locationRegionGroups = useMemo(
    () => groupAdminLocationsByRegion(locations),
    [locations]
  );

  const resetForm = () => {
    setEditingId(null);
    setName('');
    setSlug('');
    setCountry('');
    setProvince('');
    setCity('');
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
    setProvince(loc.province ?? '');
    setCity(loc.city ?? '');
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
        province: province.trim() || null,
        city: city.trim() || null,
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

          {/* 中文地名搜索自动定位 + 嵌入式地图选点 */}
          <div className={styles.subBox} style={{ marginBottom: 14 }} data-tour="location-geo-search">
            <div className={styles.field} style={{ marginBottom: 8 }}>
              <label className={styles.label} htmlFor="loc-geo-search">
                智能搜索地名自动填坐标（国内直连 · 标准 WGS-84 坐标）
              </label>
              <div className={styles.btnRow}>
                <input
                  id="loc-geo-search"
                  className={styles.input}
                  style={{ flex: 1 }}
                  value={geoQuery}
                  onChange={(e) => setGeoQuery(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') {
                      e.preventDefault();
                      void handleGeoSearch();
                    }
                  }}
                  placeholder="例如：京都清水寺、成都、北京故宫"
                  data-testid="location-geo-search-input"
                />
                <button
                  type="button"
                  className={`${styles.btnPrimary} ${styles.btnSmall}`}
                  disabled={geoLoading || !geoQuery.trim()}
                  onClick={() => void handleGeoSearch()}
                  data-testid="location-geo-search-btn"
                >
                  {geoLoading ? '检索中…' : '搜索定位'}
                </button>
              </div>
            </div>

            {geoError ? (
              <div className={styles.noticeWarn} style={{ marginBottom: 8, padding: '8px 10px', fontSize: 12 }}>
                {geoError}
              </div>
            ) : null}

            {geoResults.length > 0 ? (
              <div className={styles.itemList} style={{ marginBottom: 10 }}>
                {geoResults.map((cand) => (
                  <button
                    key={cand.id}
                    type="button"
                    className={styles.itemCard}
                    style={{ width: '100%', textAlign: 'left', cursor: 'pointer' }}
                    onClick={() => handleApplyCandidate(cand)}
                  >
                    <div className={styles.itemMain}>
                      <div className={styles.itemTitle} style={{ fontSize: 13 }}>
                        {cand.name}
                      </div>
                      <div className={styles.itemMeta}>
                        {cand.displayLabel} · ({cand.lng}, {cand.lat})
                      </div>
                    </div>
                    <span className={`${styles.badge} ${styles.badgePub}`}>填入坐标</span>
                  </button>
                ))}
              </div>
            ) : null}

            <LocationMiniPickerMap
              lng={parsedMapLng}
              lat={parsedMapLat}
              onPick={(pickedLng, pickedLat) => {
                setLng(String(pickedLng));
                setLat(String(pickedLat));
              }}
            />
          </div>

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
                  placeholder="例如：中国、日本"
                />
              </div>
              <div className={styles.field}>
                <label className={styles.label} htmlFor="loc-province">
                  省 / 一级行政区（可选）
                </label>
                <input
                  id="loc-province"
                  className={styles.input}
                  value={province}
                  onChange={(e) => setProvince(e.target.value)}
                  placeholder="例如：江苏省、新疆维吾尔自治区、京都府"
                />
              </div>
            </div>

            <div className={styles.formRow2}>
              <div className={styles.field}>
                <label className={styles.label} htmlFor="loc-city">
                  城市 / 二级行政区（可选）
                </label>
                <input
                  id="loc-city"
                  className={styles.input}
                  value={city}
                  onChange={(e) => setCity(e.target.value)}
                  placeholder="例如：南京市、伊犁哈萨克自治州、京都市"
                />
              </div>
              <div className={styles.field}>
                <label className={styles.label} htmlFor="loc-region">
                  地区 / 区域备注（兼容旧字段，可选）
                </label>
                <input
                  id="loc-region"
                  className={styles.input}
                  value={region}
                  onChange={(e) => setRegion(e.target.value)}
                  placeholder="例如：关西、安达卢西亚"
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
          <p className={styles.adminGroupHint}>
            按国家 · 地区分组；同组内保持原有地点顺序。
          </p>
          {loading ? (
            <div className={styles.emptyText}>正在加载…</div>
          ) : locations.length === 0 ? (
            <div className={styles.emptyText}>暂无地点，请在左侧创建。</div>
          ) : (
            <div className={styles.adminGroupList}>
              {locationRegionGroups.map((group) => (
                <section
                  key={group.key}
                  className={styles.adminGroup}
                  aria-label={`${group.label}，${group.locations.length} 个地点`}
                >
                  <div className={styles.adminGroupHeader}>
                    <h3 className={styles.adminGroupTitle}>{group.label}</h3>
                    <span className={styles.adminGroupCount}>
                      {group.locations.length} 处
                    </span>
                  </div>
                  <div className={styles.itemList}>
                    {group.locations.map((loc) => (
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
                            {[loc.country, loc.region].filter(Boolean).join(' · ')} ·
                            slug: {loc.slug} · ({loc.lng}, {loc.lat})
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
