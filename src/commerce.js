import { z } from 'zod'
import {
  shops,
  menus,
  items,
  user,
  get,
  run,
  db,
  transaction,
  check,
  key,
  updateCart,
  centers,
  diet,
  allergens,
} from './store.js'

const dish = z.object({
  id: z.string(),
  restaurant_id: z.string(),
  name: z.string(),
  price: z.number(),
  rating: z.number(),
  veg_type: z.enum(['veg', 'egg', 'nonveg']),
  jain_friendly: z.boolean(),
  allergens,
  spice_level: z.number(),
  prep_minutes: z.number(),
  eta_minutes: z.number(),
})
const restaurant = z.object({
  id: z.string(),
  name: z.string(),
  city: z.string(),
  cuisine: z.string(),
  lat: z.number(),
  lng: z.number(),
  rating: z.number(),
  open_hours: z.string(),
  is_open: z.boolean(),
  price_band: z.number(),
  distance_km: z.number(),
  travel_minutes: z.number(),
})
const cart = z.object({
  restaurant: restaurant.nullable(),
  items: z.array(dish.extend({ quantity: z.number() })),
  total: z.number(),
  eta_minutes: z.number(),
  address: z.string(),
  city: z.string(),
  budget: z.number(),
})
const preview = cart.extend({
  confirmation_id: z.string(),
  expires_at: z.string(),
  requires_double_confirmation: z.boolean(),
})
const stages = [
  'PLACED',
  'ACCEPTED',
  'PREPARING',
  'OUT_FOR_DELIVERY',
  'DELIVERED',
]
const order = cart.extend({
  order_id: z.string(),
  status: z.enum([...stages, 'CANCELLED']),
  created_at: z.string(),
})
const result = z.object({
  order_id: z.string().optional(),
  status: z.string().optional(),
  order: order.optional(),
  second_preview: preview.optional(),
  message: z.string(),
})
const id = z.string().min(1).max(100)
const filters = {
  query: z.string().max(100).optional(),
  cuisine: z.string().max(60).optional(),
  veg: z.boolean().optional(),
  diet: diet.optional(),
  exclude_allergens: allergens.optional(),
  max_price: z.number().positive().optional(),
  min_rating: z.number().min(0).max(5).optional(),
  max_eta: z.number().positive().optional(),
  min_spice: z.int().min(0).max(5).optional(),
  max_spice: z.int().min(0).max(5).optional(),
}
function distance(r, p) {
  const [lat, lng] = p.lat == null ? centers[p.city] : [p.lat, p.lng]
  const rad = Math.PI / 180
  const a =
    Math.sin(((lat - r.lat) * rad) / 2) ** 2 +
    Math.cos(lat * rad) *
      Math.cos(r.lat * rad) *
      Math.sin(((lng - r.lng) * rad) / 2) ** 2
  const km = 12742 * Math.asin(Math.sqrt(Math.min(a, 1)))
  return {
    ...r,
    distance_km: +km.toFixed(2),
    travel_minutes: Math.ceil(km * 2.5),
  }
}
export function allowed(d, p) {
  return (
    (p.diet === 'nonveg' ||
      (p.diet === 'eggetarian' && d.veg_type === 'egg') ||
      (d.veg_type === 'veg' && (p.diet !== 'jain' || d.jain_friendly))) &&
    !p.allergens.some((a) => d.allergens.includes(a))
  )
}
const contains = (s, q) => s.toLowerCase().includes(q.trim().toLowerCase())
function menu(r, p, f) {
  const restaurant = distance(r, p)
  const q = f.query || ''
  const dishes = menus
    .get(r.id)
    .filter(
      (d) =>
        allowed(d, p) &&
        allowed(d, {
          diet: f.diet || 'nonveg',
          allergens: f.exclude_allergens || [],
        }) &&
        (!f.veg || d.veg_type === 'veg') &&
        d.price <= Math.min(f.max_price ?? Infinity, p.budget) &&
        d.spice_level >= (f.min_spice ?? 0) &&
        d.spice_level <= (f.max_spice ?? 5) &&
        d.prep_minutes + restaurant.travel_minutes <= (f.max_eta ?? Infinity) &&
        [d.name, r.name, r.cuisine, r.id, d.id].some((s) => contains(s, q)),
    )
    .map((d) => ({
      ...d,
      eta_minutes: d.prep_minutes + restaurant.travel_minutes,
    }))
    .sort((a, b) => b.rating - a.rating || a.eta_minutes - b.eta_minutes)
  return { restaurant, dishes }
}
function search({ profile: p }, f) {
  const restaurants = shops
    .filter(
      (r) =>
        r.is_open &&
        r.city === p.city &&
        contains(r.cuisine, f.cuisine || '') &&
        r.rating >= (f.min_rating || 0),
    )
    .map((r) => menu(r, p, f))
    .filter((m) => m.dishes.length)
    .map(({ restaurant: r, dishes }) => ({
      ...r,
      eta_minutes: Math.min(...dishes.map((d) => d.eta_minutes)),
      min_price: Math.min(...dishes.map((d) => d.price)),
      matches: dishes.slice(0, 4),
    }))
    .sort((a, b) => b.rating - a.rating || a.eta_minutes - b.eta_minutes)
  return { restaurants }
}
function findShop(id, p) {
  const r = shops.find((r) => r.id === id && r.city === p.city)
  check(r, 'Restaurant unavailable in your city.')
  return r
}
export function snapshot({ profile: p, cart: lines }) {
  const ds = lines.map((l) => items.get(l.dish_id))
  const restaurant = ds.length
    ? distance(findShop(ds[0].restaurant_id, p), p)
    : null
  const rows = ds.map((d, i) => {
    check(
      d.restaurant_id === restaurant.id,
      'Choose one restaurant per cart. Clear your cart to switch.',
    )
    check(allowed(d, p), 'This dish conflicts with your diet or allergens.')
    return {
      ...d,
      quantity: lines[i].quantity,
      eta_minutes: d.prep_minutes + restaurant.travel_minutes,
    }
  })
  const total = rows.reduce((s, d) => s + d.quantity * d.price, 0)
  check(
    total <= p.budget,
    '₹' +
      total +
      ' exceeds your ₹' +
      p.budget +
      ' budget. Adjust the quantity or edit preferences.',
  )
  return {
    items: rows,
    restaurant,
    total,
    eta_minutes: Math.max(0, ...rows.map((d) => d.eta_minutes)),
    address: p.address,
    city: p.city,
    budget: p.budget,
  }
}
function edit(u, { dish_id, quantity, mode, replace_id }, uid) {
  check(items.has(dish_id), 'Unknown dish.')
  const lines = u.cart.filter(
    (l) => l.dish_id !== dish_id && l.dish_id !== replace_id,
  )
  if (replace_id)
    check(
      u.cart.some((l) => l.dish_id === replace_id),
      'Select a cart item to replace.',
    )
  const count =
    quantity +
    (mode === 'add'
      ? u.cart.find((l) => l.dish_id === dish_id)?.quantity || 0
      : 0)
  check(count <= 99, 'Limit is 99 per dish.')
  if (count) lines.push({ dish_id, quantity: count })
  const next = snapshot({ ...u, cart: lines })
  check(
    !next.restaurant || next.restaurant.is_open,
    'This restaurant is closed.',
  )
  updateCart(uid, lines)
  return next
}
function issue(u, uid, second = false) {
  const c = snapshot(u)
  check(c.items.length, 'Your cart is empty.')
  check(c.restaurant.is_open, 'This restaurant is closed.')
  const expires = Date.now() + Number(process.env.PREVIEW_MS || 300000)
  const confirmation_id = key()
  run('DELETE FROM previews WHERE uid=? OR expires<=?', uid, Date.now())
  run(
    'INSERT INTO previews VALUES (?,?,?,?,?)',
    confirmation_id,
    uid,
    u.version,
    expires,
    +second,
  )
  return {
    ...c,
    confirmation_id,
    expires_at: new Date(expires).toISOString(),
    requires_double_confirmation: c.total > 2000,
  }
}
function place(u, { confirmation_id }, uid) {
  const found = get(
    'SELECT * FROM previews WHERE id=? AND uid=? AND version=? AND expires>?',
    confirmation_id,
    uid,
    u.version,
    Date.now(),
  )
  check(found, 'Invalid or expired confirmation. Preview your cart again.')
  const c = snapshot(u)
  check(c.items.length && c.restaurant.is_open, 'This order is unavailable.')
  if (c.total > 2000 && !found.second)
    return {
      second_preview: issue(u, uid, true),
      message:
        'Over ₹2,000. Ask for a second explicit yes before placing this order.',
    }
  const id = 'TG-' + key().slice(0, 10)
  run(
    'INSERT INTO orders(id,uid,snapshot,created) VALUES(?,?,?,?)',
    id,
    uid,
    JSON.stringify(c),
    Date.now(),
  )
  updateCart(uid, [])
  return {
    order_id: id,
    status: 'PLACED',
    order: track(uid, id),
    message: 'Order placed.',
  }
}
function status(row) {
  const step = Math.floor(
    (Date.now() - row.created) / Number(process.env.ORDER_STEP_MS || 15000),
  )
  return {
    ...JSON.parse(row.snapshot),
    order_id: row.id,
    created_at: new Date(row.created).toISOString(),
    status: row.cancelled
      ? 'CANCELLED'
      : stages[Math.max(0, Math.min(4, step))],
  }
}
export const history = (uid) =>
  db
    .prepare('SELECT * FROM orders WHERE uid=? ORDER BY created DESC LIMIT 30')
    .all(uid)
    .map(status)
function track(uid, id) {
  const row = get('SELECT * FROM orders WHERE uid=? AND id=?', uid, id)
  check(row, 'Order not found.')
  return status(row)
}
function cancel(u, { order_id }, uid) {
  check(
    ['PLACED', 'ACCEPTED'].includes(track(uid, order_id).status),
    'Cancellation is only available before preparation.',
  )
  run('UPDATE orders SET cancelled=1 WHERE id=? AND uid=?', order_id, uid)
  return track(uid, order_id)
}
function tool(description, input, output, handler) {
  return {
    description,
    inputSchema: z.strictObject(input),
    outputSchema: output,
    handler,
  }
}
export const tools = {
  search_restaurants: tool(
    'Search open restaurants in your profile city. Query matches dish, cuisine, name or ID. Price in INR, min_rating is restaurant rating, max_eta in minutes. Matches show up to four compatible dishes per restaurant.',
    filters,
    z.object({
      restaurants: z.array(
        restaurant.extend({
          min_price: z.number(),
          eta_minutes: z.number(),
          matches: z.array(dish),
        }),
      ),
    }),
    search,
  ),
  get_menu: tool(
    'List dishes compatible with your profile at this restaurant. Check is_open before ordering.',
    { restaurant_id: id, ...filters },
    z.object({ restaurant, dishes: z.array(dish) }),
    (u, f) => menu(findShop(f.restaurant_id, u.profile), u.profile, f),
  ),
  add_to_cart: tool(
    'Add quantity, or set an absolute quantity with mode set (zero removes). Optional replace_id swaps an existing dish atomically. Invalidates previews.',
    {
      dish_id: id,
      quantity: z.int().min(0).max(99).default(1),
      mode: z.enum(['add', 'set']).default('add'),
      replace_id: id.optional(),
    },
    cart,
    edit,
  ),
  view_cart: tool('Show current cart, ETA and budget.', {}, cart, snapshot),
  preview_order: tool(
    'Preview total and address. Show user and ask for yes before using the expiring single-use confirmation_id.',
    {},
    preview,
    (u, f, uid) => issue(u, uid),
  ),
  place_order: tool(
    'Only after explicit yes. If second_preview is returned, ask again and use its new confirmation_id after another yes.',
    { confirmation_id: id },
    result,
    place,
  ),
  track_order: tool(
    'Get current order status.',
    { order_id: id },
    order,
    (u, f, uid) => track(uid, f.order_id),
  ),
  cancel_order: tool(
    'Cancel a placed or accepted order.',
    { order_id: id },
    order,
    cancel,
  ),
}
export function execute(uid, name, args) {
  check(Object.hasOwn(tools, name), 'Unknown tool.')
  const spec = tools[name]
  const input = spec.inputSchema.parse(args)
  return transaction(() =>
    spec.outputSchema.parse(spec.handler(user(uid), input, uid)),
  )
}
