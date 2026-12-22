import express from 'express'
import { randomBytes, scrypt, timingSafeEqual } from 'node:crypto'
import { promisify } from 'node:util'
import { setTimeout as wait } from 'node:timers/promises'
import { z } from 'zod'
import {
  get,
  run,
  user,
  createUser,
  profile,
  updateProfile,
  logout,
  identify,
  session,
  check,
} from './src/store.js'
import { execute, history, snapshot } from './src/commerce.js'
import { endpoint, connect } from './src/mcp.js'
import { reply } from './src/genie.js'

export const app = express()
app.disable('x-powered-by')
app.use((req, res, next) => {
  res.set(
    'Content-Security-Policy',
    "default-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; object-src 'none'; base-uri 'none'; frame-ancestors 'none'",
  )
  res.set('X-Content-Type-Options', 'nosniff')
  next()
})
app.use(express.json({ limit: '16kb' }))
app.use(express.static('dist'))
const derive = promisify(scrypt)
const login = z.object({
  email: z.email().max(254).toLowerCase(),
  password: z.string().min(8).max(128),
})
const limits = new Map()
setInterval(() => limits.clear(), 60000).unref()
app.use((req, res, next) => {
  res.set('Cache-Control', 'no-store')
  if (req.headers.origin) {
    let origin
    try {
      origin = new URL(req.headers.origin)
    } catch {}
    if (origin?.host !== req.headers.host) return res.sendStatus(403)
  }
  if (req.method === 'POST' && !req.is('application/json'))
    return res.sendStatus(415)
  next()
})
function throttle(req, res, next) {
  const n = (limits.get(req.ip) || 0) + 1
  limits.set(req.ip, n)
  if (n > 100) return res.status(429).json({ error: 'Try again in a minute.' })
  next()
}
app.post('/api/eval/token', throttle, (req, res) =>
  res.json(createUser(req.body)),
)
app.post('/api/signup', throttle, async (req, res) => {
  const { email, password } = login.parse(req.body)
  const salt = randomBytes(16).toString('hex')
  const hash = await derive(password, salt, 64)
  check(
    !get('SELECT id FROM users WHERE email=?', email),
    'Email already registered.',
  )
  res.json(
    createUser(req.body.profile, email, salt + ':' + hash.toString('hex')),
  )
})
app.post('/api/login', throttle, async (req, res) => {
  const { email, password } = login.parse(req.body)
  const row = get('SELECT id,password FROM users WHERE email=?', email)
  const [salt, hash] = (row?.password || 'missing:').split(':')
  const attempt = await derive(password, salt, 64)
  check(
    row && timingSafeEqual(attempt, Buffer.from(hash, 'hex')),
    'Invalid email or password.',
  )
  res.json(session(row.id))
})
app.use((req, res, next) => {
  req.token = req.headers.authorization?.match(/^Bearer (\S+)$/i)?.[1]
  req.uid = identify(req.token)
  if (!req.uid)
    return res
      .set('WWW-Authenticate', 'Bearer')
      .status(401)
      .json({ error: 'Sign in again.' })
  next()
})
app.post('/mcp', endpoint)
app.all('/mcp', (req, res) => res.set('Allow', 'POST').sendStatus(405))
app.post('/api/logout', (req, res) => {
  logout(req.token)
  res.json({ ok: true })
})
app.post('/api/reset', (req, res) => {
  run("UPDATE users SET chat='{}' WHERE id=?", req.uid)
  res.json({ ok: true })
})
app.post('/api/profile', (req, res) => {
  const p = profile.parse(req.body)
  const u = user(req.uid)
  if (u.profile.city === p.city && u.cart.length) snapshot({ ...u, profile: p })
  updateProfile(req.uid, p)
  res.json(p)
})
app.post('/api/tools/:name', (req, res) =>
  res.json(execute(req.uid, req.params.name, req.body)),
)
app.get('/api/state', (req, res) => {
  const u = user(req.uid)
  res.json({
    email: u.email,
    profile: u.profile,
    cart: snapshot(u),
    orders: history(req.uid),
  })
})
app.get('/api/events', (req, res) => {
  res.set({ 'Content-Type': 'text/event-stream', 'X-Accel-Buffering': 'no' })
  let last = ''
  function push() {
    if (!identify(req.token)) {
      res.end()
      return
    }
    const u = user(req.uid)
    const data = JSON.stringify({
      orders: history(req.uid),
      cart: snapshot(u),
      profile: u.profile,
    })
    if (last !== data) {
      res.write('data: ' + data + '\n\n')
      last = data
    }
  }
  const timer = setInterval(push, 1200)
  const beat = setInterval(() => res.write(': ping\n\n'), 20000)
  res.on('close', () => {
    clearInterval(timer)
    clearInterval(beat)
  })
  push()
})
const busy = new Set()
app.post('/api/chat', async (req, res) => {
  const text = z.string().trim().min(1).max(500).parse(req.body.text)
  const uid = req.uid
  check(!busy.has(uid), 'Please wait for the last reply.')
  busy.add(uid)
  res.set({ 'Content-Type': 'application/x-ndjson', 'X-Accel-Buffering': 'no' })
  const send = (data) => res.write(JSON.stringify(data) + '\n')
  let client
  try {
    client = await connect(
      'http://127.0.0.1:' + req.socket.localPort + '/mcp',
      req.token,
    )
    const call = async (name, args = {}) => {
      const start = Date.now()
      const result = await client.callTool({ name, arguments: args })
      const { confirmation_id, ...visible } = args
      send({
        tool: name,
        args: visible,
        ms: Date.now() - start,
        ok: !result.isError,
      })
      check(!result.isError, result.content[0].text)
      return result.structuredContent
    }
    const response = await reply(uid, text, call)
    for (const word of response.message.match(/\S+\s*/g) || []) {
      send({ word })
      if (process.env.NODE_ENV !== 'test') await wait(22)
    }
    send({ result: response })
  } catch (e) {
    send({ error: e.message })
  } finally {
    busy.delete(uid)
    res.end()
    await client?.close()
  }
})
app.use((err, req, res, next) => {
  if (res.headersSent) return next(err)
  const error =
    err instanceof z.ZodError
      ? err.issues[0].message
      : err.code?.startsWith('ERR_SQLITE')
        ? 'Storage error.'
        : err.message
  res.status(400).json({ error })
})
if (import.meta.main)
  app.listen(Number(process.env.PORT || 3000), '0.0.0.0', () =>
    console.log('Twiggy Genie on port ' + (process.env.PORT || 3000)),
  )
