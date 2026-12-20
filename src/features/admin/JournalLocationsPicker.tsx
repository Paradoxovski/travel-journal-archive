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

/**
 * 手记多地点关联与唯一主地点选择器（对齐 uq_journal_primary_location 部分唯一索引）
 */
export function JournalLocationsPicker({
  locations,
  value,
  disabled = false,
  onChange,
}: JournalLocationsPickerProps) {
  const selectedMap = new Map(value.map((v) => [v.location_id, v]));

  const toggleLocation = (locId: string) => {
    if (selectedMap.has(locId)) {
      const next = value
        .filter((v) => v.location_id !== locId)
        .map((v, idx) => ({ ...v, sort_order: idx }));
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

  return (
    <div className={styles.subBox}>
      <div className={styles.label} style={{ marginBottom: 8 }}>
        关联地点与主地点（最多选 1 个主地点，用于直链返回地图优先定位）
      </div>
      <div className={styles.itemList}>
        {locations.map((loc) => {
          const linked = selectedMap.get(loc.id);
          return (
            <div
              key={loc.id}
              className={styles.itemCard}
              style={{ padding: '7px 10px', gap: 8 }}
            >
              <label style={{ display: 'flex', alignItems: 'center', gap: 8, cursor: 'pointer', fontSize: 13 }}>
                <input
                  type="checkbox"
                  checked={Boolean(linked)}
                  disabled={disabled}
                  onChange={() => toggleLocation(loc.id)}
                />
                <span>
                  {loc.name}（{loc.country}）
                </span>
              </label>

              {linked ? (
                <label style={{ display: 'flex', alignItems: 'center', gap: 5, fontSize: 12, cursor: 'pointer' }}>
                  <input
                    type="radio"
                    name="journal-primary-location"
                    checked={linked.is_primary}
                    disabled={disabled}
                    onChange={() => setPrimary(loc.id)}
                  />
                  <span>主地点</span>
                </label>
              ) : null}
            </div>
          );
        })}
      </div>
    </div>
  );
}
