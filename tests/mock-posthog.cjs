// Preloaded only in the child game server. Never contact a real collector.
global.fetch = async (url, options) => {
  process.send(JSON.parse(options.body))
  return { ok: true }
}
