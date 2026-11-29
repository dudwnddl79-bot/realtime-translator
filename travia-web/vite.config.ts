import { defineConfig } from 'vite';

// base: './' → 빌드 결과물을 GitHub Pages 등 어느 하위 경로에 올려도 동작
export default defineConfig({
  base: './',
  server: { host: true, port: 5173 },
  // 디버그 패널까지 한 파일로 묶어 단일 HTML 배포(scripts/single.py)가 가능하게 함
  build: { target: 'es2022', chunkSizeWarningLimit: 1200, rollupOptions: { output: { inlineDynamicImports: true } } },
});
