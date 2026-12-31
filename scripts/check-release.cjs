// Read-only checks. No game is created and no account credentials are used.
const { io } = require('socket.io-client')
const release = require('../packages/shared/src/release.json')
async function verify(web, api, expected) {
  async function json(url) {
    const r = await fetch(url, {
      cache: 'no-store',
      signal: AbortSignal.timeout(85000),
      redirect: 'error',
    })
    if (!r.ok || !r.headers.get('content-type')?.includes('application/json'))
      throw Error(
        'Invalid response from ' +
          new URL(url).pathname +
          ' (' +
          r.status +
          ')',
      )
    return r.json()
  }
  const health = await json(api + '/health')
  const [ready, client, server] = await Promise.all([
    json(api + '/ready'),
    json(web + '/version.json'),
    json(api + '/version'),
  ])
  if (
    health.status !== 'healthy' ||
    ready.status !== 'ready' ||
    ready.socketServer !== 'available'
  )
    throw Error('Server is not ready')
  if (!expected || !/^([a-f0-9]{40}|local)$/.test(expected))
    throw Error('Specify the expected release SHA')
  for (const [side, v] of [
    ['web', client],
    ['server', server],
  ]) {
    if (
      v.service !== 'tic-tac-toe-' + side ||
      v.version !== release.version ||
      v.protocolVersion !== release.protocolVersion ||
      v.commit !== expected
    )
      throw Error('Unexpected ' + side + ' release, commit or protocol')
  }
  const socket = io(api, {
    transports: ['websocket'],
    autoConnect: false,
    reconnection: false,
    extraHeaders: { Origin: web },
  })
  try {
    await new Promise((resolve, reject) => {
      const timer = setTimeout(
        () => reject(Error('Missing protocol greeting')),
        12000,
      )
      socket.once('protocol', (v) => {
        clearTimeout(timer)
        if (v === release.protocolVersion) resolve()
        else reject(Error('Socket protocol mismatch'))
      })
      socket.once('connect_error', (e) => {
        clearTimeout(timer)
        reject(e)
      })
      socket.connect()
    })
  } finally {
    socket.close()
  }
  return {
    version: client.version,
    commit: client.commit,
    protocol: server.protocolVersion,
  }
}
module.exports = { verify }
if (require.main === module) {
  const web = 'https://tic-tac-toe-web-ybv5.vercel.app'
  const api = 'https://tic-tac-toe-server-3dd0.onrender.com'
  const expected =
    process.env.EXPECTED_SHA ||
    require('node:child_process')
      .execFileSync('git', ['rev-parse', 'HEAD'], { encoding: 'utf8' })
      .trim()
  verify(web, api, expected)
    .then((result) => console.log('Verified web, server and socket', result))
    .catch((e) => {
      console.error(e.message)
      process.exitCode = 1
    })
}
