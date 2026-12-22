// Run explicitly against your deployment. Creates two isolated users and one simulated order.
import assert from 'node:assert/strict'
import { connect } from '../src/mcp.js'
const base = new URL(process.argv[2]).origin
async function api(path, body, token) {
  const r = await fetch(base + '/api/' + path, {
    method: body ? 'POST' : 'GET',
    headers: {
      Origin: base,
      'Content-Type': 'application/json',
      ...(token ? { Authorization: 'Bearer ' + token } : {}),
    },
    body: body ? JSON.stringify(body) : undefined,
  })
  if (!r.ok)
    throw Error(
      path + ' HTTP ' + r.status + ' ' + (await r.text()).slice(0, 200),
    )
  if (path === 'chat')
    return (await r.text())
      .trim()
      .split('\n')
      .map((line) => JSON.parse(line))
      .at(-1)
  return r.json()
}
const profile = {
  diet: 'veg',
  allergens: ['peanut'],
  city: 'Bengaluru',
  budget: 500,
}
assert.equal((await fetch(base)).status, 200)
assert.equal(
  (
    await fetch(base + '/mcp', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: '{}',
    })
  ).status,
  401,
)
const { token } = await api('eval/token', profile)
const other = (await api('eval/token', profile)).token
const swiggy = await api('swiggy/status', {}, token)
assert.equal(swiggy.connected, false)
assert.ok(['handoff', 'local', 'staging', 'production'].includes(swiggy.mode))
console.log('Swiggy mode for a new session:', swiggy.mode)
const mcp = await connect(base + '/mcp', token)
try {
  const list = await mcp.listTools()
  assert.equal(list.tools.length, 8)
  console.log('Public home, bearer challenge and eight MCP tools verified.')
  const call = (name, args = {}) => mcp.callTool({ name, arguments: args })
  assert.ok((await call('add_to_cart', { dish_id: 'D0010' })).isError)
  assert.ok((await call('add_to_cart', { dish_id: 'D0002' })).isError)
  const chat = await api('chat', { text: 'Something spicy under ₹300' }, token)
  assert.equal(chat.result?.kind, 'preview', chat.error)
  assert.equal((await api('state', null, other)).cart.total, 0)
  const cart = (await call('view_cart')).structuredContent
  assert.equal(cart.total, chat.result.preview.total)
  assert.ok(cart.total > 0 && cart.total <= 300)
  console.log(
    'Live chat, persisted cart, diet, allergy and owner checks passed.',
  )
  const { confirmation_id } = (await call('preview_order')).structuredContent
  const results = await Promise.all(
    [1, 2].map(() => call('place_order', { confirmation_id })),
  )
  console.log(results.map((r) => (r.isError ? r.content[0].text : 'success')))
  assert.equal(results.filter((x) => x.structuredContent?.order_id).length, 1)
  const orders = (await api('state', null, token)).orders
  assert.equal(orders.length, 1)
  const order_id = orders[0].order_id
  assert.ok((await call('track_order', { order_id })).structuredContent.status)
  const cancelled = await call('cancel_order', { order_id })
  assert.equal(
    cancelled.structuredContent?.status,
    'CANCELLED',
    cancelled.isError ? cancelled.content[0].text : 'unexpected response',
  )
  console.log(
    'Concurrent checkout committed exactly once. Tracking and cancellation passed.',
  )
} finally {
  await mcp.close()
}
