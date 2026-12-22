import test from 'node:test'
import assert from 'node:assert/strict'
import { createHash, randomBytes } from 'node:crypto'

process.env.DB_PATH = ':memory:'
delete process.env.SWIGGY_MODE
delete process.env.VERCEL
const { launch } = await import('./harness.js')
const { foodSession } = await import('../src/swiggy-food.js')
const { readFoodResult } = await import('../src/swiggy.js')
const profile = { diet: 'veg', allergens: [], budget: 500, city: 'Bengaluru' }

function fixture() {
  const dish = {
    menu_item_id: 'D',
    restaurant_id: 'R',
    restaurant_name: 'Kitchen',
    name: 'Dosa',
    isVeg: true,
    price: 120,
    inStock: 1,
  }
  const address = {
    id: 'A',
    addressLine: 'First Road',
    phoneNumber: 'private',
  }
  const cart = {
    addressId: 'A',
    availablePaymentMethods: ['Cash'],
    data: {
      cart_id: 'cart01',
      restaurant: { id: 'R', name: 'Kitchen' },
      items: [
        { ...dish, quantity: 1, in_stock: true, is_veg: true, total: 120 },
      ],
      item_count: 1,
      pricing: {
        item_total: 120,
        delivery_charge: 20,
        taxes_and_charges: 5,
        to_pay: 145,
      },
    },
  }
  const state = { dish, address, cart, filled: false, orders: 0, updates: 0 }
  state.call = async (name, args) => {
    switch (name) {
      case 'get_addresses':
        return { addresses: [address] }
      case 'search_menu':
        return {
          items: [
            dish,
            { ...dish, isVeg: false },
            { ...dish, inStock: 0 },
            { ...dish, hasVariants: true },
            { ...dish, price: 1001 },
          ],
        }
      case 'get_food_cart':
        return state.filled
          ? cart
          : { addressId: 'A', data: { items: [], item_count: 0 } }
      case 'update_food_cart':
        assert.deepEqual(args.cartItems, [{ menu_item_id: 'D', quantity: 1 }])
        state.updates++
        state.filled = true
        return {}
      case 'place_food_order':
        assert.deepEqual(args, { addressId: 'A', paymentMethod: 'Cash' })
        state.orders++
        if (state.timeout) throw Error('timeout')
        return state.pending
          ? { normalizedStatus: 'pending', status: 'PENDING_PAYMENT' }
          : { normalizedStatus: 'success', status: 'CONFIRMED', orderId: 'O' }
      case 'track_food_order':
        return { orders: [{ orderId: 'O', orderStatus: 'ACCEPTED' }] }
      default:
        throw Error('Unexpected tool ' + name)
    }
  }
  state.food = foodSession(state.call, profile)
  return state
}
test('Unconfigured hosts keep Swiggy disconnected and reject all direct actions', async (t) => {
  const { request, close } = await launch()
  t.after(close)
  const { token } = await request('eval/token', profile)
  assert.deepEqual(await request('swiggy/status', {}, token), {
    mode: 'handoff',
    connected: false,
  })
  for (const action of ['connect', 'search', 'add', 'confirm'])
    await assert.rejects(
      request('swiggy/' + action, { confirm: true }, token),
      /not enabled/,
    )
})
test('MCP result unpacking rejects tool and provider errors', () => {
  assert.deepEqual(
    readFoodResult({
      content: [{ text: '{"success":true,"data":{"items":[]}}' }],
    }),
    { items: [] },
  )
  assert.throws(() => readFoodResult({ isError: true }))
  assert.throws(() => readFoodResult({ structuredContent: { success: false } }))
})
test('Swiggy checkout enforces dietary limits, stock, budget including fees and COD', async () => {
  const { call, cart, food, ...rest } = fixture()
  for (const override of [{ diet: 'jain' }, { allergens: ['egg'] }])
    await assert.rejects(
      foodSession(call, { ...profile, ...override }).find('A', 'dosa'),
      /Jain|allergen/,
    )
  assert.deepEqual(await food.find('A', 'dosa'), [rest.dish])
  const f = fixture()
  f.filled = true
  f.cart.data.pricing.to_pay = 501
  await assert.rejects(f.food.review('A'), /limit/)
  f.cart.data.pricing.to_pay = 1001
  await assert.rejects(
    foodSession(f.call, { ...profile, budget: 2400 }).review('A'),
    /limit/,
  )
  f.cart.data.pricing.to_pay = 145
  f.cart.data.items[0].is_veg = false
  await assert.rejects(f.food.review('A'), /Vegetarian/)
  f.cart.data.items[0].is_veg = true
  f.cart.availablePaymentMethods = ['UPI']
  await assert.rejects(f.food.review('A'), /delivery is unavailable/)
  assert.equal(f.orders, 0)
})
test('Recheck choices and never replace an existing Swiggy cart', async () => {
  const f = fixture()
  const [dish] = await f.food.find('A', 'dosa')
  const choice = { dish, addressId: 'A', query: 'dosa' }
  f.dish.price++
  await assert.rejects(f.food.add(choice, 1), /changed/)
  f.dish.price--
  f.filled = true
  await assert.rejects(f.food.add(choice, 1), /not confirmed empty/)
  assert.equal(f.updates, 0)
})
test('A changed address, price or cart invalidates the confirmation', async () => {
  for (const change of [
    (f) => (f.address.addressLine = 'New Road'),
    (f) => f.cart.data.pricing.to_pay++,
    (f) => (f.cart.data.cart_id = 'cart02'),
  ]) {
    const f = fixture()
    f.filled = true
    const { fingerprint } = await f.food.review('A')
    change(f)
    await assert.rejects(
      f.food.place({ addressId: 'A', fingerprint }, () => assert.fail()),
      /changed/,
    )
    assert.equal(f.orders, 0)
  }
})
test('No automatic retry or false success for pending payments and timeouts', async () => {
  for (const flag of ['pending', 'timeout']) {
    const f = fixture()
    f.filled = true
    f[flag] = true
    const { fingerprint } = await f.food.review('A')
    await assert.rejects(
      f.food.place({ addressId: 'A', fingerprint }, () => {}),
      /uncertain/,
    )
    assert.equal(f.orders, 1)
  }
})
test('Mock OAuth and Food MCP verify session isolation and one explicit checkout', async (t) => {
  const { url, request, close } = await launch()
  t.after(close)
  const origin = url.replace('http:', 'https:')
  Object.assign(process.env, {
    SWIGGY_MODE: 'staging',
    SWIGGY_ORIGIN: origin,
    SWIGGY_CLIENT_ID: 'fixture',
    SWIGGY_SESSION_KEY: randomBytes(32).toString('base64url'),
  })
  const { token } = await request('eval/token', profile)
  const other = (await request('eval/token', profile)).token
  const f = fixture()
  const fetchOriginal = globalThis.fetch
  let cookie = ''
  const post = (name, body = {}, auth = token) =>
    fetch(url + '/api/swiggy/' + name, {
      method: 'POST',
      headers: {
        Origin: origin,
        Authorization: 'Bearer ' + auth,
        Cookie: cookie,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(body),
    })
  const api = async (...args) => {
    const r = await post(...args)
    const body = await r.json()
    assert.equal(r.status, 200, body.error)
    return body
  }
  const login = await post('connect')
  cookie = login.headers.getSetCookie()[0].split(';')[0]
  const auth = new URL((await login.json()).url)
  assert.equal(auth.origin, 'https://mcp-staging.swiggy.com')
  assert.equal(auth.searchParams.get('code_challenge_method'), 'S256')
  assert.equal(
    auth.searchParams.get('redirect_uri'),
    origin + '/api/swiggy/callback',
  )
  let exchanges = 0
  t.after(() => {
    globalThis.fetch = fetchOriginal
    delete process.env.SWIGGY_MODE
  })
  // All provider traffic is intercepted, including SDK requests.
  globalThis.fetch = async (input, options) => {
    const req = new Request(input, options)
    const target = new URL(req.url)
    if (target.origin === url) return fetchOriginal(req)
    assert.equal(target.origin, auth.origin)
    if (target.pathname === '/auth/token') {
      exchanges++
      const data = await req.json()
      assert.equal(
        createHash('sha256').update(data.code_verifier).digest('base64url'),
        auth.searchParams.get('code_challenge'),
      )
      return Response.json({
        access_token: 'mock-access-token',
        expires_in: 900,
      })
    }
    assert.equal(target.pathname, '/food')
    assert.equal(req.headers.get('authorization'), 'Bearer mock-access-token')
    if (req.method !== 'POST') return new Response(null, { status: 405 })
    const { id, method, params } = await req.json()
    if (method.startsWith('notifications/'))
      return new Response(null, { status: 202 })
    let result
    if (method === 'initialize')
      result = {
        protocolVersion: params.protocolVersion,
        capabilities: { tools: {} },
        serverInfo: { name: 'fixture', version: '1.0' },
      }
    else {
      assert.equal(method, 'tools/call')
      const data = await f.call(params.name, params.arguments)
      result = {
        structuredContent: { success: true, data },
        content: [{ type: 'text', text: 'ok' }],
      }
    }
    return Response.json({ jsonrpc: '2.0', id, result })
  }
  const callback = (state) =>
    fetch(url + '/api/swiggy/callback?code=test&state=' + state, {
      headers: { Cookie: cookie },
      redirect: 'manual',
    })
  assert.equal(
    (await callback('wrong')).headers.get('location'),
    '/#swiggy-error',
  )
  assert.equal(exchanges, 0)
  const callbackResult = await callback(auth.searchParams.get('state'))
  assert.equal(callbackResult.headers.get('location'), '/#swiggy')
  const session = callbackResult.headers
    .getSetCookie()
    .find((h) => h.startsWith('tg_swiggy_session='))
  assert.match(session, /HttpOnly/)
  assert.match(session, /Secure/)
  assert.ok(!session.includes('mock-access-token'))
  cookie = session.split(';')[0]
  assert.equal((await api('status')).connected, true)
  assert.equal((await api('status', {}, other)).connected, false)
  assert.equal((await post('addresses', {}, other)).ok, false)
  assert.deepEqual((await api('addresses')).addresses, [
    { id: 'A', addressLine: 'First Road' },
  ])
  const { items } = await api('search', { addressId: 'A', query: 'dosa' })
  const { ticket, summary } = await api('add', {
    ticket: items[0].ticket,
    quantity: 1,
  })
  assert.equal(summary.prices.to_pay, 145)
  assert.equal((await post('confirm', { ticket })).ok, false)
  assert.equal(
    (await post('confirm', { ticket: items[0].ticket, confirm: true })).ok,
    false,
  )
  assert.equal(f.orders, 0)
  const results = await Promise.all(
    [1, 2].map(() => post('confirm', { ticket, confirm: true })),
  )
  assert.equal(results.filter((r) => r.ok).length, 1)
  assert.equal(f.orders, 1)
  assert.equal((await api('track', { orderId: 'O' })).order.status, 'ACCEPTED')
  assert.equal((await api('disconnect')).connected, false)
})
