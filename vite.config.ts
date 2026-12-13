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
  build: {
    outDir: mode === 'artifact' ? 'dist-artifact' : 'dist',
    // mediabunny（動画の読み書き）は1つで約 580 kB ある。細かく分けると初期化の順番が崩れて動かなくなるため、1つのファイルのまま、警告の閾値をこの大きさに合わせる
    chunkSizeWarningLimit: 600,
    rolldownOptions: {
      output: {
        // 大きな依存を、アプリの本体とは別のファイルに分ける
        codeSplitting: {
          groups: [
            { name: 'mediabunny', test: /node_modules[\\/]mediabunny[\\/]/ },
            { name: 'react', test: /node_modules[\\/](react|react-dom|scheduler)[\\/]/ },
            { name: 'vendor', test: /node_modules[\\/]/ },
          ],
        },
      },
    },
  },
}))
