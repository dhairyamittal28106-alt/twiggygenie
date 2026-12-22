import { randomBytes, createHash } from 'node:crypto'
import { parse } from 'cookie'
import { EncryptJWT, jwtDecrypt } from 'jose'
import { put } from '@vercel/blob'
import { z } from 'zod'
import { db, user, check } from './store.js'
import { connect } from './mcp.js'
import { foodSession } from './swiggy-food.js'

const nonce = () => randomBytes(32).toString('base64url')
const hash = (value) => createHash('sha256').update(value).digest('base64url')
const path = '/api/swiggy'
const callback = path + '/callback'
const flowCookie = 'tg_swiggy_flow',
  sessionCookie = 'tg_swiggy_session'
const processKey = randomBytes(32)
const id = z.string().min(1).max(200)
const credential = z.string().min(1).max(10000)

function settings(req) {
  const mode = process.env.SWIGGY_MODE
  const local = mode === 'local' && !process.env.VERCEL
  if (
    local &&
    !['127.0.0.1', '::1', '::ffff:127.0.0.1'].includes(req.socket.remoteAddress)
  )
    return null
  const origin = local ? 'http://localhost:3000' : process.env.SWIGGY_ORIGIN
  if (
    !local &&
    (!['staging', 'production'].includes(mode) ||
      !origin?.startsWith('https://') ||
      !process.env.SWIGGY_SESSION_KEY)
  )
    return null
  if (
    !origin ||
    !URL.canParse(origin) ||
    new URL(origin).origin !== origin ||
    new URL(origin).host !== req.headers.host
  )
    return null
  const secret = local
    ? processKey
    : Buffer.from(process.env.SWIGGY_SESSION_KEY, 'base64url')
  if (secret.length !== 32) return null
  return {
    mode,
    origin,
    secret,
    redirect: origin + callback,
    base:
      mode === 'staging'
        ? 'https://mcp-staging.swiggy.com'
        : 'https://mcp.swiggy.com',
    cookie: { path, httpOnly: true, secure: !local, sameSite: 'lax' },
  }
}
async function seal(config, purpose, values, seconds) {
  return new EncryptJWT(values)
    .setProtectedHeader({ alg: 'dir', enc: 'A256GCM' })
    .setIssuer(config.origin)
    .setAudience(config.mode + '-' + purpose)
    .setIssuedAt()
    .setExpirationTime(Math.floor(Date.now() / 1000) + seconds)
    .encrypt(config.secret)
}
async function open(config, purpose, value) {
  try {
    return (
      await jwtDecrypt(value, config.secret, {
        issuer: config.origin,
        audience: config.mode + '-' + purpose,
      })
    ).payload
  } catch {
    return null
  }
}
async function oauth(config, operation, body) {
  const r = await fetch(config.base + '/auth/' + operation, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    redirect: 'error',
    signal: AbortSignal.timeout(12000),
    body: JSON.stringify(body),
  })
  if (!r.ok)
    throw Error(
      'Swiggy sign-in unavailable. Retry later or check the approved callback URL.',
    )
  return r.json()
}
async function clientId(config) {
  const saved =
    config.mode === 'local'
      ? process.env.SWIGGY_LOCAL_CLIENT_ID
      : process.env.SWIGGY_CLIENT_ID
  if (saved) return saved
  const client = await oauth(config, 'register', {
    client_name: 'Twiggy Genie',
    redirect_uris: [config.redirect],
    grant_types: ['authorization_code', 'refresh_token'],
    response_types: ['code'],
    token_endpoint_auth_method: 'none',
    scope: 'mcp:tools',
  })
  return id.parse(client.client_id)
}
async function setSession(config, res, binding, tokens) {
  const access = credential.parse(tokens.access_token)
  const seconds = Math.min(
    3600,
    z
      .number()
      .positive()
      .parse(tokens.expires_in || 3600),
  )
  const value = await seal(
    config,
    'session',
    { binding, access, link: nonce() },
    seconds,
  )
  check(value.length < 3960, 'Swiggy session could not be saved.')
  res.cookie(sessionCookie, value, {
    ...config.cookie,
    maxAge: seconds * 1000,
  })
}
// Swiggy handles the phone and OTP. The callback has no Twiggy bearer header.
// Bind the code to the original browser and the Twiggy session that initiated it.
export async function swiggyCallback(req, res) {
  res.set({ 'Referrer-Policy': 'no-referrer', 'Cache-Control': 'no-store' })
  const config = settings(req)
  const fail = () => res.redirect(303, '/#swiggy-error')
  if (!config) return fail()
  try {
    const flow = await open(
      config,
      'flow',
      parse(req.headers.cookie || '')[flowCookie],
    )
    res.clearCookie(flowCookie, config.cookie)
    if (!flow || flow.state !== req.query.state || req.query.error)
      return fail()
    const tokens = await oauth(config, 'token', {
      grant_type: 'authorization_code',
      code: credential.parse(req.query.code),
      client_id: flow.clientId,
      code_verifier: flow.verifier,
      redirect_uri: config.redirect,
    })
    await setSession(config, res, flow.binding, tokens)
    res.redirect(303, '/#swiggy')
  } catch {
    fail()
  }
}
async function claimOrder(key) {
  const message =
    'This cart has already been submitted or could not be reserved. Check your Swiggy orders.'
  if (process.env.VERCEL) {
    try {
      await put('swiggy/claims/' + key + '.txt', 'submitted', {
        access: 'private',
        addRandomSuffix: false,
        allowOverwrite: false,
      })
    } catch {
      throw Error(message)
    }
  } else {
    db.exec(
      'CREATE TABLE IF NOT EXISTS swiggy_claims (id TEXT PRIMARY KEY, created INTEGER)',
    )
    const claimed = db
      .prepare('INSERT OR IGNORE INTO swiggy_claims VALUES (?,?)')
      .run(key, Date.now())
    check(claimed.changes === 1, message)
  }
}
export function readFoodResult(result) {
  check(
    !result.isError,
    'Swiggy could not complete this step. Check your cart in Swiggy.',
  )
  let data = result.structuredContent
  if (!data || !Object.keys(data).length) {
    try {
      data = JSON.parse(result.content[0].text)
    } catch {
      throw Error('Unexpected Swiggy response. Please check the app.')
    }
  }
  check(
    data && data.success !== false,
    'Swiggy declined this request. Check the Swiggy app.',
  )
  return data.success === true ? data.data : data
}
export async function swiggy(req, res) {
  const config = settings(req)
  const action = req.params.action
  if (!config) {
    if (action === 'status')
      return res.json({ mode: 'handoff', connected: false })
    return res
      .status(403)
      .json({ error: 'Direct Swiggy access is not enabled on this host.' })
  }
  const binding = hash(req.token)
  const session = await open(
    config,
    'session',
    parse(req.headers.cookie || '')[sessionCookie],
  )
  const connected = session?.binding === binding
  if (action === 'status') return res.json({ mode: config.mode, connected })
  check(
    req.headers.origin === config.origin,
    'Use the original Twiggy Genie tab.',
  )
  if (action === 'connect') {
    const flow = {
      binding,
      clientId: await clientId(config),
      state: nonce(),
      verifier: nonce(),
    }
    res.cookie(flowCookie, await seal(config, 'flow', flow, 600), {
      ...config.cookie,
      maxAge: 600000,
    })
    const params = new URLSearchParams({
      response_type: 'code',
      client_id: flow.clientId,
      redirect_uri: config.redirect,
      scope: 'mcp:tools',
      code_challenge_method: 'S256',
      code_challenge: hash(flow.verifier),
      state: flow.state,
    })
    return res.json({ url: config.base + '/auth/authorize?' + params })
  }
  if (action === 'disconnect') {
    res.clearCookie(sessionCookie, config.cookie)
    res.clearCookie(flowCookie, config.cookie)
    return res.json({ connected: false })
  }
  check(connected, 'Please reconnect to Swiggy.')
  const current = user(req.uid).profile
  const subject = hash(binding + session.link + JSON.stringify(current))
  async function validate(purpose) {
    const ticket = await open(
      config,
      purpose,
      credential.parse(req.body.ticket),
    )
    check(
      ticket?.subject === subject,
      'Selection expired or profile changed. Start again.',
    )
    return ticket
  }
  async function show(review) {
    if (!review) return res.json({ empty: true })
    const ticket = await seal(
      config,
      'approval',
      {
        subject,
        addressId: review.summary.delivery.id,
        fingerprint: review.fingerprint,
      },
      120,
    )
    return res.json({ summary: review.summary, ticket })
  }
  let client
  try {
    const { addressId, query, quantity } = req.body || {}
    let ticket
    if (action === 'confirm') {
      check(
        req.body?.confirm === true,
        'Confirm the displayed total and address first.',
      )
      ticket = await validate('approval')
    } else if (action === 'add') {
      ticket = await validate('choice')
    }
    client = await connect(config.base + '/food', session.access)
    const food = foodSession(async (name, args) => {
      const result = await client.callTool(
        { name, arguments: args },
        undefined,
        { timeout: 13000 },
      )
      return readFoodResult(result)
    }, current)
    switch (action) {
      case 'addresses':
        return res.json({ addresses: await food.addresses() })
      case 'search': {
        const q = z.string().trim().min(1).max(80).parse(query)
        const results = await food.find(id.parse(addressId), q)
        return res.json({
          items: await Promise.all(
            results.map(async (dish) => ({
              ...dish,
              ticket: await seal(
                config,
                'choice',
                { subject, addressId, query: q, dish },
                300,
              ),
            })),
          ),
        })
      }
      case 'add':
        return await show(
          await food.add(ticket, z.int().min(1).max(10).parse(quantity)),
        )
      case 'review':
        return await show(await food.review(id.parse(addressId)))
      case 'confirm': {
        const order = await food.place(ticket, (key) =>
          claimOrder(hash(config.base + key)),
        )
        return res.json({ order })
      }
      case 'track':
        return res.json({
          order: await food.track(id.parse(req.body.orderId)),
        })
      default:
        return res.sendStatus(404)
    }
  } catch (e) {
    if ([401, 419, -32001].includes(e.code)) {
      res.clearCookie(sessionCookie, config.cookie)
      return res
        .status(401)
        .json({ error: 'Swiggy session expired. Reconnect to continue.' })
    }
    if (e.code === 429)
      return res
        .status(429)
        .json({ error: 'Swiggy is busy. Wait before trying again.' })
    if (e instanceof z.ZodError)
      return res.status(400).json({
        error: 'Swiggy details could not be verified. Refresh and try again.',
      })
    const safe =
      /^(Swiggy |Your |This |Please |Order status |No tracking |The address|Review |Select a |Delivery address |Unable to |Cart quantities |Total including |Vegetarian |Pay on |Jain |Confirm |Selection expired|Unexpected Swiggy)/
    return res.status(400).json({
      error: safe.test(e.message)
        ? e.message
        : 'Unable to verify this request. Check your Swiggy cart and orders.',
    })
  } finally {
    await client?.close().catch(() => {})
  }
}
