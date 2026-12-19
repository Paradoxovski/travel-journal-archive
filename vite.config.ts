import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

// 基础 Vite 配置：当前阶段 0 仅直连静态/在线资源，后续如启用网络反代再按需增加 server.proxy
export default defineConfig({
  plugins: [react()],
});
