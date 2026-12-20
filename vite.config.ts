import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

// Vite 构建与本地开发配置：
// 1. 默认直连云端，不依赖 Netlify CLI 启动
// 2. 将稳定底层依赖拆分为独立 vendor chunk，提升 Netlify 静态托管长期缓存复用率
// 3. 若启用 netlify.toml 中的可选 200 Rewrite 反代，可取消下方 server.proxy 注释保持本地行为一致
export default defineConfig({
  plugins: [react()],
  // server: {
  //   proxy: {
  //     '/supabase-proxy': {
  //       target: 'https://<your-project-ref>.supabase.co',
  //       changeOrigin: true,
  //       rewrite: (path) => path.replace(/^\/supabase-proxy/, ''),
  //     },
  //   },
  // },
  build: {
    rollupOptions: {
      output: {
        manualChunks(id) {
          if (id.includes('node_modules/maplibre-gl')) {
            return 'maplibre-vendor';
          }
          if (
            id.includes('node_modules/react/') ||
            id.includes('node_modules/react-dom/') ||
            id.includes('node_modules/react-router-dom/') ||
            id.includes('node_modules/zustand/')
          ) {
            return 'react-vendor';
          }
          return undefined;
        },
      },
    },
  },
});
