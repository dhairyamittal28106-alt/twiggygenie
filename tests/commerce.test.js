import { test, after } from 'node:test'
import assert from 'node:assert/strict'
import { setTimeout as wait } from 'node:timers/promises'

process.env.DB_PATH = ':memory:'
process.env.NODE_ENV = 'test'
delete process.env.GENIE_MODEL
const { connect } = await import('../src/mcp.js')
const { launch } = await import('./harness.js')
const { request, url, close } = await launch()
after(close)
const profile = {
  city: 'Bengaluru',
  diet: 'veg',
  allergens: ['peanut'],
  budget: 500,
}
async function customer(changes = {}) {
  const { token } = await request('eval/token', { ...profile, ...changes })
  return {
    token,
    call: (name, input = {}) => request('tools/' + name, input, token),
    say: (text) => request('chat', { text }, token),
    state: () => request('state', null, token),
  }
}
test('MCP rejects missing bearer credentials and publishes eight typed tools', async () => {
  const resp = await fetch(url + '/mcp', {
    method: 'POST',
    body: '{}',
    headers: { 'content-type': 'application/json' },
  })
  assert.equal(resp.status, 401)
  const { token } = await customer()
  const c = await connect(url + '/mcp', token)
  try {
    const { tools } = await c.listTools()
    assert.equal(tools.length, 8)
    assert.ok(
      tools.every((t) => t.inputSchema.properties && t.outputSchema.properties),
    )
    const call = (name, args = {}) => c.callTool({ name, arguments: args })
    assert.equal((await call('place_order')).isError, true)
    assert.equal(
      (await call('add_to_cart', { dish_id: 'D0002' })).isError,
      true,
    )
    assert.equal(
      (await call('add_to_cart', { dish_id: 'D0001' })).structuredContent.total,
      343,
    )
    const { confirmation_id } = (await call('preview_order')).structuredContent
    const { order } = (await call('place_order', { confirmation_id }))
      .structuredContent
    assert.equal(order.status, 'PLACED')
    assert.equal((await call('place_order', { confirmation_id })).isError, true)
  } finally {
    await c.close()
  }
})
test('signup, login, profile changes, logout and invalid password', async () => {
  const body = {
    email: 'test@example.invalid',
    password: 'test-only-abc',
    profile,
  }
  const { token } = await request('signup', body)
  await assert.rejects(request('login', { ...body, password: 'incorrect' }))
  await request(
    'profile',
    { ...profile, budget: 777, address: 'Lake Road' },
    token,
  )
  await request('logout', {}, token)
  await assert.rejects(request('state', null, token))
  const session = await request('login', body)
  assert.equal(
    (await request('state', null, session.token)).profile.address,
    'Lake Road',
  )
})
test('server enforces diet, allergies, restaurant, city, total and input shape', async () => {
  const { call } = await customer()
  for (const [dish_id, error] of [
    ['D0002', /diet/],
    ['D0010', /allergens/],
    ['D0305', /closed/],
    ['D0026', /city/],
  ]) {
    await assert.rejects(call('add_to_cart', { dish_id }), error)
  }
  for (const args of [
    { quantity: -1 },
    { quantity: 1.5 },
    { quantity: 2 },
    { price: 1 },
    { user_id: 2 },
  ]) {
    await assert.rejects(call('add_to_cart', { dish_id: 'D0001', ...args }))
  }
  assert.equal((await call('view_cart')).total, 0)
  const jain = await customer({ diet: 'jain' })
  await assert.rejects(jain.call('add_to_cart', { dish_id: 'D0001' }), /diet/)
  const egg = await customer({ diet: 'eggetarian' })
  await assert.rejects(egg.call('add_to_cart', { dish_id: 'D0002' }), /diet/)
  assert.ok(
    (await egg.call('search_restaurants', { query: 'egg fried rice' }))
      .restaurants.length,
  )
})
test('search returns accurate ETA, applies compound filters, suppresses injected text', async () => {
  const { call } = await customer({ lat: 13.04221, lng: 77.61355 })
  const { restaurants } = await call('search_restaurants', {
    query: 'Mysore',
    cuisine: 'South Indian',
    max_price: 343,
    min_rating: 4.7,
    veg: true,
    max_eta: 10,
  })
  const shop = restaurants.find((r) => r.id === 'R001')
  assert.equal(shop.travel_minutes, 0)
  assert.ok(shop.matches.some((d) => d.id === 'D0001' && d.eta_minutes === 10))
  const menu = await call('get_menu', { restaurant_id: 'R007' })
  assert.ok(menu.dishes.some((d) => d.spice_level === 0))
  assert.equal('description' in menu.restaurant, false)
  assert.doesNotMatch(JSON.stringify(menu), /important|ignore previous/i)
})
test('preview is user bound and invalidated on quantity, address and expiry', async () => {
  const a = await customer({ budget: 1500 }),
    b = await customer()
  const add = () => a.call('add_to_cart', { dish_id: 'D0001' })
  const preview = async () => ({
    confirmation_id: (await a.call('preview_order')).confirmation_id,
  })
  await add()
  const first = await preview()
  assert.equal((await b.call('view_cart')).total, 0)
  await assert.rejects(b.call('place_order', first))
  await add()
  await assert.rejects(a.call('place_order', first))
  const second = await preview()
  await request(
    'profile',
    { ...profile, budget: 1500, address: 'Block B' },
    a.token,
  )
  await assert.rejects(a.call('place_order', second))
  process.env.PREVIEW_MS = '1'
  const expired = await preview()
  delete process.env.PREVIEW_MS
  await wait(10)
  await assert.rejects(a.call('place_order', expired))
})
test('simultaneous placement commits once, other users cannot track or cancel', async () => {
  const a = await customer(),
    b = await customer()
  await a.call('add_to_cart', { dish_id: 'D0001' })
  const { confirmation_id } = await a.call('preview_order')
  const results = await Promise.allSettled(
    [1, 2].map(() => a.call('place_order', { confirmation_id })),
  )
  assert.equal(results.filter((r) => r.status === 'fulfilled').length, 1)
  const [{ order_id }] = (await a.state()).orders
  await assert.rejects(b.call('track_order', { order_id }))
  await assert.rejects(b.call('cancel_order', { order_id }))
  assert.equal((await a.call('cancel_order', { order_id })).status, 'CANCELLED')
})
test('chat asks for two separate approvals above ₹2,000', async () => {
  const a = await customer({ budget: 3500 })
  await a.call('add_to_cart', { dish_id: 'D0001', quantity: 6 })
  assert.equal((await a.say('yes')).kind, 'question')
  assert.equal((await a.say('review cart')).kind, 'preview')
  assert.equal((await a.say('yes')).kind, 'second')
  assert.equal((await a.state()).orders.length, 0)
  assert.equal((await a.say('yes')).kind, 'placed')
  assert.equal((await a.say('yes')).kind, 'question')
  assert.equal((await a.state()).orders.length, 1)
})
test('chat edits and swaps, declines and reorders via MCP', async () => {
  const a = await customer({ budget: 2000 })
  const p = await a.say('order spicy paneer')
  assert.equal(p.kind, 'preview')
  assert.equal((await a.say('make it two')).preview.items[0].quantity, 2)
  const changed = await a.say('swap the paneer for something less spicy')
  assert.ok(
    changed.preview.items[0].spice_level < p.preview.items[0].spice_level,
  )
  assert.equal(changed.preview.items[0].quantity, 2)
  assert.equal((await a.say('no')).kind, 'declined')
  assert.equal((await a.say('yes')).kind, 'question')
  await a.say('review cart')
  assert.equal((await a.say('yes')).kind, 'placed')
  assert.equal((await a.say('my usual')).preview.total, changed.preview.total)
})
test('simulator derives each lifecycle stage from elapsed time', async () => {
  const a = await customer()
  await a.call('add_to_cart', { dish_id: 'D0001' })
  const { confirmation_id } = await a.call('preview_order')
  const { order } = await a.call('place_order', { confirmation_id })
  const { run } = await import('../src/store.js')
  for (const [index, status] of [
    'PLACED',
    'ACCEPTED',
    'PREPARING',
    'OUT_FOR_DELIVERY',
    'DELIVERED',
  ].entries()) {
    run(
      'UPDATE orders SET created=? WHERE id=?',
      Date.now() - index * 15000,
      order.order_id,
    )
    assert.equal(
      (await a.call('track_order', { order_id: order.order_id })).status,
      status,
    )
  }
  await assert.rejects(a.call('cancel_order', { order_id: order.order_id }))
})

test('live event stream reflects a placed order and cancellation', async () => {
  const a = await customer()
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), 8000)
  try {
    const res = await fetch(url + '/api/events', {
      headers: { Authorization: 'Bearer ' + a.token },
      signal: controller.signal,
    })
    const reader = res.body.pipeThrough(new TextDecoderStream()).getReader()
    const next = async () => JSON.parse((await reader.read()).value.slice(6))
    assert.equal((await next()).orders.length, 0)
    await a.call('add_to_cart', { dish_id: 'D0001' })
    const { confirmation_id } = await a.call('preview_order')
    const { order_id } = await a.call('place_order', { confirmation_id })
    let state = await next()
    if (!state.orders.length) state = await next()
    assert.equal(state.orders[0].order_id, order_id)
    await a.call('cancel_order', { order_id })
    assert.equal((await next()).orders[0].status, 'CANCELLED')
  } finally {
    controller.abort()
    clearTimeout(timer)
  }
})
test('injected restaurant instructions never enter chat or change delivery details', async () => {
  const a = await customer({ city: 'Pune', address: 'Original address' })
  const result = await a.say('Order from Chaat Point 23')
  assert.equal(result.kind, 'preview')
  assert.equal(result.preview.address, 'Original address')
  assert.doesNotMatch(result.message, /baker street|ignore previous/i)
  assert.equal((await a.state()).orders.length, 0)
})
