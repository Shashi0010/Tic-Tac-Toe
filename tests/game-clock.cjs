// The 100-round integration test plays faster than people. Advance only
// token-bucket time by one second per action. Room expiry still uses wall time.
// security.test.cjs uses the actual clock and an unmodified server.
const { Bucket } = require('../apps/server/dist/limits')
const take = Bucket.prototype.take
let clock = Date.now()
Bucket.prototype.take = function () {
  clock += 1000
  return take.call(this, clock)
}
