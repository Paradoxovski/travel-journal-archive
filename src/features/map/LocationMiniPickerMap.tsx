import { useEffect, useRef } from 'react';
import { Map as MapLibreMap, Marker } from 'maplibre-gl';
import 'maplibre-gl/dist/maplibre-gl.css';
import { checkWebGLSupport } from './webglCheck';

export interface LocationMiniPickerMapProps {
  /** 当前经度（无效时展示默认全局视图） */
  lng: number | null;
  /** 当前纬度 */
  lat: number | null;
  /** 点击地图或拖拽大头针后回传最新 WGS-84 经纬度 */
  onPick: (lng: number, lat: number) => void;
}

/**
 * 管理后台地点管理嵌入式选点预览地图（严格遵守 maplibre-gl 封装在 src/features/map/ 内的边界）
 * - 支持点击地图任意位置落点，或拖拽红色坐标针精确微调经纬度
 * - 无 WebGL 时静默退回友好提示，不影响手动输入坐标
 */
export function LocationMiniPickerMap({
  lng,
  lat,
  onPick,
}: LocationMiniPickerMapProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const mapRef = useRef<MapLibreMap | null>(null);
  const markerRef = useRef<Marker | null>(null);
  const onPickRef = useRef(onPick);
  onPickRef.current = onPick;
  const webglSupported = checkWebGLSupport();

  useEffect(() => {
    if (!webglSupported || !containerRef.current) {
      return;
    }

    const hasValidInitial =
      lng !== null &&
      lat !== null &&
      Number.isFinite(lng) &&
      Number.isFinite(lat);

    const map = new MapLibreMap({
      container: containerRef.current,
      center: hasValidInitial ? [lng, lat] : [104.0665, 30.657],
      zoom: hasValidInitial ? 10 : 3.2,
      attributionControl: { compact: true },
      style: {
        version: 8,
        sources: {
          osm: {
            type: 'raster',
            tiles: ['https://tile.openstreetmap.org/{z}/{x}/{y}.png'],
            tileSize: 256,
            maxzoom: 19,
            attribution: '© OpenStreetMap contributors',
          },
        },
        layers: [
          {
            id: 'osm-tiles',
            type: 'raster',
            source: 'osm',
          },
        ],
      },
    });
    mapRef.current = map;

    const placeOrMoveMarker = (nextLng: number, nextLat: number) => {
      if (!markerRef.current) {
        const marker = new Marker({ color: '#d94e3b', draggable: true })
          .setLngLat([nextLng, nextLat])
          .addTo(map);
        marker.on('dragend', () => {
          const pos = marker.getLngLat();
          onPickRef.current(
            Number(pos.lng.toFixed(5)),
            Number(pos.lat.toFixed(5))
          );
        });
        markerRef.current = marker;
      } else {
        markerRef.current.setLngLat([nextLng, nextLat]);
      }
    };

    if (hasValidInitial) {
      placeOrMoveMarker(lng, lat);
    }

    map.on('click', (event) => {
      const pickedLng = Number(event.lngLat.lng.toFixed(5));
      const pickedLat = Number(event.lngLat.lat.toFixed(5));
      placeOrMoveMarker(pickedLng, pickedLat);
      onPickRef.current(pickedLng, pickedLat);
    });

    return () => {
      markerRef.current?.remove();
      markerRef.current = null;
      map.remove();
      mapRef.current = null;
    };
    // 仅在挂载时创建单实例，坐标同步由下方 effect 原地更新
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [webglSupported]);

  // 当通过中文搜索或手填更新坐标时，平滑同步大头针与镜头
  useEffect(() => {
    const map = mapRef.current;
    if (
      !map ||
      lng === null ||
      lat === null ||
      !Number.isFinite(lng) ||
      !Number.isFinite(lat) ||
      lng < -180 ||
      lng > 180 ||
      lat < -90 ||
      lat > 90
    ) {
      return;
    }

    if (!markerRef.current) {
      const marker = new Marker({ color: '#d94e3b', draggable: true })
        .setLngLat([lng, lat])
        .addTo(map);
      marker.on('dragend', () => {
        const pos = marker.getLngLat();
        onPickRef.current(
          Number(pos.lng.toFixed(5)),
          Number(pos.lat.toFixed(5))
        );
      });
      markerRef.current = marker;
    } else {
      markerRef.current.setLngLat([lng, lat]);
    }

    const cur = map.getCenter();
    if (Math.hypot(cur.lng - lng, cur.lat - lat) > 0.002) {
      map.easeTo({
        center: [lng, lat],
        zoom: Math.max(map.getZoom(), 9.5),
        duration: 500,
      });
    }
  }, [lng, lat]);

  if (!webglSupported) {
    return (
      <div
        style={{
          padding: 14,
          border: '1px dashed #d6c9b4',
          borderRadius: 10,
          background: '#faf6ee',
          color: '#6b5f50',
          fontSize: 12,
        }}
      >
        当前浏览器未启用 WebGL，暂不显示嵌入式选点地图；您仍可通过上方地名搜索或下方输入框精确填写经纬度。
      </div>
    );
  }

  return (
    <div
      style={{
        position: 'relative',
        width: '100%',
        height: 220,
        borderRadius: 12,
        overflow: 'hidden',
        border: '1px solid #d9cebc',
        background: '#ebe4d8',
      }}
    >
      <div
        ref={containerRef}
        style={{ width: '100%', height: '100%' }}
        aria-label="地点坐标选点地图"
      />
      <div
        style={{
          position: 'absolute',
          left: 8,
          top: 8,
          padding: '3px 9px',
          borderRadius: 999,
          background: 'rgba(12, 16, 24, 0.72)',
          color: '#f8fafc',
          fontSize: 11,
          pointerEvents: 'none',
        }}
      >
        点击地图落点 · 可拖拽红色坐标针微调
      </div>
    </div>
  );
}
