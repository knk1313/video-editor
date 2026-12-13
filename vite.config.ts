import { fileURLToPath } from 'node:url'
import tailwindcss from '@tailwindcss/vite'
import react from '@vitejs/plugin-react'
import { defineConfig } from 'vite'

// base: './' にしておくと、GitHub Pages などのサブパス配信でもそのまま動く。
// --mode artifact のときは、Web フォントのファイルを含めずにビルドする（システムの書体で表示する）
export default defineConfig(({ mode }) => ({
  base: './',
  plugins: [react(), tailwindcss()],
  resolve:
    mode === 'artifact'
      ? {
          alias: [
            {
              find: /^@fontsource-variable\/noto-sans-jp$/,
              replacement: fileURLToPath(new URL('./build/no-webfont.css', import.meta.url)),
            },
          ],
        }
      : undefined,
  build: mode === 'artifact' ? { outDir: 'dist-artifact' } : undefined,
}))
