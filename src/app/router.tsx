import { BrowserRouter, Navigate, Route, Routes } from 'react-router-dom';
import { JournalReaderPage } from '../pages/JournalReaderPage';
import { MapPage } from '../pages/MapPage';

/** 公开区域路由表（阶段 0：地图主入口 + 手记阅读页 + 兜底回首页） */
export function AppRouter() {
  return (
    <BrowserRouter>
      <Routes>
        <Route path="/" element={<MapPage />} />
        <Route path="/journals/:slug" element={<JournalReaderPage />} />
        <Route path="*" element={<Navigate to="/" replace />} />
      </Routes>
    </BrowserRouter>
  );
}
