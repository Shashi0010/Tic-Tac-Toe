import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import release from '../../packages/shared/src/release.json' with { type: 'json' }

const sha = process.env.VERCEL_GIT_COMMIT_SHA
const metadata = {
  service: 'tic-tac-toe-web',
  ...release,
  commit: sha && /^[a-f0-9]{40}$/.test(sha) ? sha : 'local',
}

export default defineConfig({
  build: { assetsInlineLimit: 0 },
  define:
    process.env.VERCEL_ENV === 'preview'
      ? {
          'import.meta.env.VITE_MONITORING_ENABLED': '"0"',
          'import.meta.env.VITE_PRODUCT_ANALYTICS_ENABLED': '"0"',
        }
      : {},
  plugins: [
    react(),
    {
      name: 'release-metadata',
      generateBundle() {
        this.emitFile({
          type: 'asset',
          fileName: 'version.json',
          source: JSON.stringify(metadata),
        })
      },
      configureServer(server) {
        server.middlewares.use('/version.json', (_req, res) => {
          res.setHeader('Content-Type', 'application/json')
          res.end(JSON.stringify(metadata))
        })
      },
    },
  ],
})
