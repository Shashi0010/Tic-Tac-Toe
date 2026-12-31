const { fork } = require('node:child_process')
const { once } = require('node:events')
const { resolve } = require('node:path')
module.exports = async function setup() {
  const api = fork('apps/server/dist/index.js', [], {
    silent: true,
    env: {
      ...process.env,
      PORT: '0',
      MONITORING_ENABLED: '1',
      MONITORING_TOKEN: 'browser-tests-only-'.repeat(3),
      MONITORING_EXPORT: '0',
      PRODUCT_ANALYTICS_ENABLED: '0',
      WEB_ORIGINS: 'http://127.0.0.1:5197,http://127.0.0.1:5198',
      REDIS_URL: '',
    },
  })
  api.stderr.pipe(process.stderr)
  let vite
  try {
    const [message] = await Promise.race([
      once(api.stdout, 'data'),
      once(api, 'exit').then(() => {
        throw Error('Game server failed to start')
      }),
    ])
    process.env.VITE_PRODUCT_ANALYTICS_ENABLED = '1'
    process.env.VITE_MONITORING_ENABLED = '1'
    process.env.VITE_SERVER_URL =
      'http://127.0.0.1:' + String(message).match(/port (\d+)/)[1]
    const { createServer } = await import('vite')
    vite = await createServer({
      root: resolve('apps/web'),
      server: { host: '127.0.0.1', port: 5197, strictPort: true },
    })
    await vite.listen()
  } catch (error) {
    api.kill()
    throw error
  }
  return async () => {
    api.kill()
    await vite.close()
  }
}
