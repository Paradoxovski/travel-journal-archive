import { useEffect, useRef, useState } from 'react';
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

type PickerBasemapMode = 'topo' | 'satellite';

const ESRI_TOPO_TILES = [
  'https://services.arcgisonline.com/ArcGIS/rest/services/World_Topo_Map/MapServer/tile/{z}/{y}/{x}',
  'https://server.arcgisonline.com/ArcGIS/rest/services/World_Topo_Map/MapServer/tile/{z}/{y}/{x}',
];

const ESRI_IMAGERY_TILES = [
  'https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}',
  'https://services.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}',
];

const ESRI_LABELS_TILES = [
  'https://services.arcgisonline.com/ArcGIS/rest/services/Reference/World_Boundaries_and_Places/MapServer/tile/{z}/{y}/{x}',
  'https://server.arcgisonline.com/ArcGIS/rest/services/Reference/World_Boundaries_and_Places/MapServer/tile/{z}/{y}/{x}',
];

/**
 * 管理后台地点管理嵌入式选点预览地图
 * - 切换为国内网络直连稳定、且严格采用 WGS-84 坐标（零偏移）的 Esri 地形街道 / 卫星双底图
 * - 彻底替换国内易失联的 OpenStreetMap tile.openstreetmap.org
 * - 支持一键切换「地形街道 / 卫星影像」、点击落点与拖拽坐标针微调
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
  const [basemap, setBasemap] = useState<PickerBasemapMode>('topo');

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
          'esri-topo': {
            type: 'raster',
            tiles: ESRI_TOPO_TILES,
            tileSize: 256,
            maxzoom: 17,
            attribution: '© Esri, Garmin, USGS',
          },
          'esri-sat': {
            type: 'raster',
            tiles: ESRI_IMAGERY_TILES,
            tileSize: 256,
            maxzoom: 17,
            attribution: 'Imagery © Esri',
          },
          'esri-labels': {
            type: 'raster',
            tiles: ESRI_LABELS_TILES,
            tileSize: 256,
            maxzoom: 17,
          },
        },
        layers: [
          {
            id: 'picker-topo-layer',
            type: 'raster',
            source: 'esri-topo',
            layout: { visibility: 'visible' },
          },
          {
            id: 'picker-sat-layer',
            type: 'raster',
            source: 'esri-sat',
            layout: { visibility: 'none' },
          },
          {
            id: 'picker-labels-layer',
            type: 'raster',
            source: 'esri-labels',
            layout: { visibility: 'none' },
          },
        ],
      },
    });
    mapRef.current = map;

    const placeOrMoveMarker = (nextLng: number, nextLat: number) => {
      if (!markerRef.current) {
        const marker = new Marker({
          color: '#d94e3b',
          draggable: true,
          subpixelPositioning: true,
        })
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
    // 仅在挂载时创建单实例，坐标与底图模式由下方 effect 原地同步
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [webglSupported]);

  // 切换地形街道 / 卫星影像底图（不重建地图实例）
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !map.isStyleLoaded()) {
      return;
    }
    const isSat = basemap === 'satellite';
    if (map.getLayer('picker-topo-layer')) {
      map.setLayoutProperty(
        'picker-topo-layer',
        'visibility',
        isSat ? 'none' : 'visible'
      );
    }
    if (map.getLayer('picker-sat-layer')) {
      map.setLayoutProperty(
        'picker-sat-layer',
        'visibility',
        isSat ? 'visible' : 'none'
      );
    }
    if (map.getLayer('picker-labels-layer')) {
      map.setLayoutProperty(
        'picker-labels-layer',
        'visibility',
        isSat ? 'visible' : 'none'
      );
    }
  }, [basemap]);

  // 当通过地名搜索或手填更新坐标时，平滑同步大头针与镜头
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
      const marker = new Marker({
        color: '#d94e3b',
        draggable: true,
        subpixelPositioning: true,
      })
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
      <div
        style={{
          position: 'absolute',
          right: 8,
          top: 8,
          display: 'inline-flex',
          padding: 2,
          borderRadius: 999,
          background: 'rgba(12, 16, 24, 0.72)',
          gap: 2,
        }}
      >
        {(
          [
            { id: 'topo', label: '街道地形' },
            { id: 'satellite', label: '卫星影像' },
          ] as const
        ).map((opt) => (
          <button
            key={opt.id}
            type="button"
            onClick={() => setBasemap(opt.id)}
            style={{
              padding: '2px 8px',
              borderRadius: 999,
              border: 'none',
              fontSize: 10.5,
              fontWeight: basemap === opt.id ? 600 : 400,
              background: basemap === opt.id ? '#f5f5f7' : 'transparent',
              color: basemap === opt.id ? '#111827' : 'rgba(248,250,252,0.82)',
              cursor: 'pointer',
            }}
          >
            {opt.label}
          </button>
        ))}
      </div>
    </div>
  );
}
