import { useState } from 'react';
import type { LocationRow } from '../../lib/db/database.types';
import type { AdminTripWithStops } from '../../lib/supabase/adminApi';
import styles from './admin.module.css';

interface TripStopsEditorProps {
  trip: AdminTripWithStops;
  locations: readonly LocationRow[];
  busy: boolean;
  onAddStop: (locationId: string, arrivalDate: string | null, notes: string | null) => Promise<void>;
  onDeleteStop: (stopId: string) => Promise<void>;
  onReorderStops: (orderedStopIds: string[]) => Promise<void>;
}

/**
 * 旅程有序站点编辑器（允许同一地点多次途经）
 * 上移/下移强制调用单事务重排 RPC（admin_reorder_trip_stops）
 */
export function TripStopsEditor({
  trip,
  locations,
  busy,
  onAddStop,
  onDeleteStop,
  onReorderStops,
}: TripStopsEditorProps) {
  const [locationId, setLocationId] = useState(locations[0]?.id ?? '');
  const [arrivalDate, setArrivalDate] = useState('');
  const [notes, setNotes] = useState('');

  const effectiveLocationId = locationId || locations[0]?.id || '';

  const handleMove = (index: number, delta: -1 | 1) => {
    const target = index + delta;
    if (target < 0 || target >= trip.stops.length) {
      return;
    }
    const ids = trip.stops.map((s) => s.id);
    const [moved] = ids.splice(index, 1);
    ids.splice(target, 0, moved);
    void onReorderStops(ids);
  };

  return (
    <div className={styles.subBox}>
      <div className={styles.label} style={{ marginBottom: 8 }}>
        旅程站点顺序（共 {trip.stops.length} 站，允许同城重复经过）
      </div>

      {trip.stops.length === 0 ? (
        <div className={styles.emptyText} style={{ padding: '6px 0' }}>
          尚未添加站点，在下方选择地点加入轨迹。
        </div>
      ) : (
        <div className={styles.itemList} style={{ marginBottom: 10 }}>
          {trip.stops.map((stop, idx) => (
            <div key={stop.id} className={styles.itemCard} style={{ padding: '8px 10px' }}>
              <div className={styles.itemMain}>
                <div className={styles.itemTitle} style={{ fontSize: 13 }}>
                  #{idx + 1} · {stop.location_name}
                </div>
                <div className={styles.itemMeta}>
                  {stop.arrival_date ? `到达 ${stop.arrival_date}` : '未填日期'}
                  {stop.notes ? ` · ${stop.notes}` : ''}
                </div>
              </div>
              <div className={styles.btnRow}>
                <button
                  type="button"
                  className={`${styles.btn} ${styles.btnSmall}`}
                  disabled={busy || idx === 0}
                  onClick={() => handleMove(idx, -1)}
                >
                  上移
                </button>
                <button
                  type="button"
                  className={`${styles.btn} ${styles.btnSmall}`}
                  disabled={busy || idx === trip.stops.length - 1}
                  onClick={() => handleMove(idx, 1)}
                >
                  下移
                </button>
                <button
                  type="button"
                  className={`${styles.btnDanger} ${styles.btnSmall}`}
                  disabled={busy}
                  onClick={() => void onDeleteStop(stop.id)}
                >
                  移除
                </button>
              </div>
            </div>
          ))}
        </div>
      )}

      {locations.length === 0 ? (
        <div className={styles.itemMeta}>请先在「地点管理」中创建地点后再添加站点。</div>
      ) : (
        <div className={styles.formRow2} style={{ alignItems: 'end' }}>
          <div className={styles.field}>
            <label className={styles.label}>选择地点</label>
            <select
              className={styles.select}
              value={effectiveLocationId}
              disabled={busy}
              onChange={(e) => setLocationId(e.target.value)}
            >
              {locations.map((loc) => (
                <option key={loc.id} value={loc.id}>
                  {loc.name}（{loc.country}）
                </option>
              ))}
            </select>
          </div>
          <div className={styles.field}>
            <label className={styles.label}>到达日期（可选）</label>
            <input
              type="date"
              className={styles.input}
              value={arrivalDate}
              disabled={busy}
              onChange={(e) => setArrivalDate(e.target.value)}
            />
          </div>
          <div className={styles.field}>
            <label className={styles.label}>站点备注（可选）</label>
            <input
              type="text"
              className={styles.input}
              value={notes}
              disabled={busy}
              placeholder="如：二次折返 / 中转"
              onChange={(e) => setNotes(e.target.value)}
            />
          </div>
          <div>
            <button
              type="button"
              className={styles.btnPrimary}
              disabled={busy || !effectiveLocationId}
              onClick={() => {
                void onAddStop(effectiveLocationId, arrivalDate || null, notes || null).then(() => {
                  setArrivalDate('');
                  setNotes('');
                });
              }}
            >
              添加站点
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
