import { lazy, Suspense } from 'react';
import { BrowserRouter, Navigate, Route, Routes } from 'react-router-dom';
import { AdminLayout } from '../features/admin/AdminLayout';
import { AdminRouteGuard } from '../features/admin/AdminRouteGuard';
import { JournalExpandTransition } from '../features/journals/JournalExpandTransition';
import { JournalReaderPage } from '../pages/JournalReaderPage';
import { MapPage } from '../pages/MapPage';

// 后台路由按需懒加载，避免增加公开首屏包体积
const AdminLoginPage = lazy(() =>
  import('../pages/admin/AdminLoginPage').then((m) => ({ default: m.AdminLoginPage }))
);
const AdminDashboardPage = lazy(() =>
  import('../pages/admin/AdminDashboardPage').then((m) => ({ default: m.AdminDashboardPage }))
);
const AdminTripsPage = lazy(() =>
  import('../pages/admin/AdminTripsPage').then((m) => ({ default: m.AdminTripsPage }))
);
const AdminLocationsPage = lazy(() =>
  import('../pages/admin/AdminLocationsPage').then((m) => ({ default: m.AdminLocationsPage }))
);
const AdminJournalsPage = lazy(() =>
  import('../pages/admin/AdminJournalsPage').then((m) => ({ default: m.AdminJournalsPage }))
);
const AdminJournalEditorPage = lazy(() =>
  import('../pages/admin/AdminJournalEditorPage').then((m) => ({
    default: m.AdminJournalEditorPage,
  }))
);
const AdminMediaPage = lazy(() =>
  import('../pages/admin/AdminMediaPage').then((m) => ({ default: m.AdminMediaPage }))
);

function RouteLoading() {
  return (
    <div style={{ padding: 32, textAlign: 'center', color: '#6b5f50', fontSize: 14 }}>
      正在加载管理模块…
    </div>
  );
}

/** 公开 + 管理后台统一路由表（阶段 2：后台路由均受 AdminRouteGuard 保护并懒加载） */
export function AppRouter() {
  return (
    <BrowserRouter>
      <JournalExpandTransition />
      <Routes>
        <Route path="/" element={<MapPage />} />
        <Route path="/journals/:slug" element={<JournalReaderPage />} />
        <Route
          path="/admin/login"
          element={
            <Suspense fallback={<RouteLoading />}>
              <AdminLoginPage />
            </Suspense>
          }
        />
        <Route
          path="/admin"
          element={
            <AdminRouteGuard>
              <AdminLayout />
            </AdminRouteGuard>
          }
        >
          <Route
            index
            element={
              <Suspense fallback={<RouteLoading />}>
                <AdminDashboardPage />
              </Suspense>
            }
          />
          <Route
            path="trips"
            element={
              <Suspense fallback={<RouteLoading />}>
                <AdminTripsPage />
              </Suspense>
            }
          />
          <Route
            path="locations"
            element={
              <Suspense fallback={<RouteLoading />}>
                <AdminLocationsPage />
              </Suspense>
            }
          />
          <Route
            path="journals"
            element={
              <Suspense fallback={<RouteLoading />}>
                <AdminJournalsPage />
              </Suspense>
            }
          />
          <Route
            path="journals/:id/edit"
            element={
              <Suspense fallback={<RouteLoading />}>
                <AdminJournalEditorPage />
              </Suspense>
            }
          />
          <Route
            path="media"
            element={
              <Suspense fallback={<RouteLoading />}>
                <AdminMediaPage />
              </Suspense>
            }
          />
        </Route>
        <Route path="*" element={<Navigate to="/" replace />} />
      </Routes>
    </BrowserRouter>
  );
}
