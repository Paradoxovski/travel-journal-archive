import { useId, useMemo, useState } from 'react';
import type { LocationRow } from '../../lib/db/database.types';
import styles from './admin.module.css';

export interface SelectedLocationLink {
  location_id: string;
  is_primary: boolean;
  sort_order: number;
}

interface JournalLocationsPickerProps {
  locations: readonly LocationRow[];
  value: SelectedLocationLink[];
  disabled?: boolean;
  onChange: (next: SelectedLocationLink[]) => void;
}

interface LocationGroup {
  key: string;
  label: string;
  locations: LocationRow[];
}

const UNNAMED_COUNTRY_LABEL = '未填写国家/地区';

/**
 * 以 country（大地区）分组；空国家归入兜底组，组内保持地点原有的排序。
 * 国家写法只忽略首尾空白与大小写差异，显示名称沿用首次出现的写法。
 */
function buildLocationGroups(locations: readonly LocationRow[]): LocationGroup[] {
  const byCountry = new Map<string, LocationGroup>();
  for (const loc of locations) {
    const label = loc.country.trim() || UNNAMED_COUNTRY_LABEL;
    const key = label.toLocaleLowerCase();
    const existing = byCountry.get(key);
    if (existing) {
      existing.locations.push(loc);
    } else {
      byCountry.set(key, { key, label, locations: [loc] });
    }
  }
  return Array.from(byCountry.values()).sort((a, b) =>
    a.label.localeCompare(b.label, 'zh-Hans-CN')
  );
}

/**
 * 手记多地点关联与唯一主地点选择器（对齐 uq_journal_primary_location 部分唯一索引）
 * - 大地区（国家/地区）折叠分组，组头始终展示收录地点数与当前已选数
 * - 含已选地点的大地区默认展开，其余默认收起；可手动单组或全部展开/收起
 * - 取消主地点时自动把首个剩余关联地点升为主地点，避免主地点悬空
 */
export function JournalLocationsPicker({
  locations,
  value,
  disabled = false,
  onChange,
}: JournalLocationsPickerProps) {
  const groupBaseId = useId();
  const groups = useMemo(() => buildLocationGroups(locations), [locations]);
  const selectedMap = useMemo(
    () => new Map(value.map((link) => [link.location_id, link])),
    [value]
  );
  const [openOverrides, setOpenOverrides] = useState<Record<string, boolean>>({});

  const selectedCountOf = (group: LocationGroup) =>
    group.locations.reduce(
      (count, loc) => count + (selectedMap.has(loc.id) ? 1 : 0),
      0
    );

  const toggleLocation = (locId: string) => {
    const removedLink = selectedMap.get(locId);
    if (removedLink) {
      const next = value
        .filter((v) => v.location_id !== locId)
        .map((v, idx) => ({ ...v, sort_order: idx }));
      if (
        removedLink.is_primary &&
        next.length > 0 &&
        !next.some((v) => v.is_primary)
      ) {
        next[0] = { ...next[0], is_primary: true };
      }
      onChange(next);
    } else {
      const next: SelectedLocationLink[] = [
        ...value,
        {
          location_id: locId,
          is_primary: value.length === 0,
          sort_order: value.length,
        },
      ];
      onChange(next);
    }
  };

  const setPrimary = (locId: string) => {
    onChange(
      value.map((v) => ({
        ...v,
        is_primary: v.location_id === locId,
      }))
    );
  };

  if (locations.length === 0) {
    return (
      <div className={styles.subBox}>
        <span className={styles.itemMeta}>暂无地点可选，可先在「地点管理」创建后再关联。</span>
      </div>
    );
  }

  const allExpanded = groups.every((group) => {
    const selectedCount = selectedCountOf(group);
    return openOverrides[group.key] ?? selectedCount > 0;
  });

  const setAllGroupsOpen = (open: boolean) => {
    setOpenOverrides(
      Object.fromEntries(groups.map((group) => [group.key, open])) as Record<
        string,
        boolean
      >
    );
  };

  const primaryLink = value.find((link) => link.is_primary);
  const primaryName = primaryLink
    ? locations.find((loc) => loc.id === primaryLink.location_id)?.name ?? '已选地点'
    : null;
  const selectionSummary =
    value.length === 0
      ? '尚未关联地点'
      : primaryName
        ? `已选 ${value.length} 个地点 · 主地点：${primaryName}`
        : `已选 ${value.length} 个地点 · 尚未设置主地点`;

  return (
    <div className={styles.subBox}>
      <div className={styles.label} style={{ marginBottom: 4 }}>
        关联地点与主地点
      </div>
      <p className={styles.locationPickerHint}>
        按大地区分组，点开后勾选要关联的地点；每篇手记最多设置 1 个主地点，用于直链返回地图时优先定位。
      </p>
      <div className={styles.locationPickerToolbar}>
        <span className={styles.locationPickerSummary}>{selectionSummary}</span>
        <button
          type="button"
          className={styles.locationPickerToggleAll}
          onClick={() => setAllGroupsOpen(!allExpanded)}
        >
          {allExpanded ? '全部收起' : '全部展开'}
        </button>
      </div>

      <div className={styles.locationPickerGroups}>
        {groups.map((group, groupIndex) => {
          const selectedCount = selectedCountOf(group);
          const isOpen = openOverrides[group.key] ?? selectedCount > 0;
          const panelId = `${groupBaseId}-group-${groupIndex}`;
          return (
            <div key={group.key} className={styles.locationGroup}>
              <button
                type="button"
                className={styles.locationGroupToggle}
                aria-expanded={isOpen}
                aria-controls={panelId}
                onClick={() =>
                  setOpenOverrides((prev) => ({ ...prev, [group.key]: !isOpen }))
                }
              >
                <span className={styles.locationGroupChevron} aria-hidden="true">
                  {isOpen ? '▾' : '▸'}
                </span>
                <span className={styles.locationGroupName}>{group.label}</span>
                <span className={styles.locationGroupCount}>
                  {group.locations.length} 个地点
                </span>
                {selectedCount > 0 ? (
                  <span className={styles.locationGroupSelected}>已选 {selectedCount}</span>
                ) : null}
              </button>

              <div
                id={panelId}
                className={styles.locationGroupPanel}
                hidden={!isOpen}
              >
                {group.locations.map((loc) => {
                  const linked = selectedMap.get(loc.id);
                  return (
                    <div
                      key={loc.id}
                      className={`${styles.locationOption}${
                        linked ? ` ${styles.locationOptionSelected}` : ''
                      }`}
                    >
                      <label className={styles.locationOptionMain}>
                        <input
                          type="checkbox"
                          checked={Boolean(linked)}
                          disabled={disabled}
                          onChange={() => toggleLocation(loc.id)}
                          aria-label={`关联地点：${loc.name}`}
                        />
                        <span className={styles.locationOptionName}>{loc.name}</span>
                        {loc.region?.trim() ? (
                          <span className={styles.locationOptionRegion}>
                            {loc.region.trim()}
                          </span>
                        ) : null}
                      </label>

                      {linked ? (
                        <label
                          className={`${styles.locationOptionPrimary}${
                            linked.is_primary
                            ? ` ${styles.locationOptionPrimaryActive}`
                            : ''
                          }`}
                        >
                          <input
                            type="radio"
                            name={`${groupBaseId}-primary-location`}
                            checked={linked.is_primary}
                            disabled={disabled}
                            onChange={() => setPrimary(loc.id)}
                            aria-label={`把 ${loc.name} 设为主地点`}
                          />
                          <span>{linked.is_primary ? '主地点' : '设为主地点'}</span>
                        </label>
                      ) : null}
                    </div>
                  );
                })}
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}
