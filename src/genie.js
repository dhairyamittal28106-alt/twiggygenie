import { discover, mealFit } from './discovery.js'
import { items, shops, user, run } from './store.js'
import { history } from './commerce.js'

const names = [
  ...new Set(
    [...items.values()].map((d) => d.name.split(' (')[0].toLowerCase()),
  ),
].sort((a, b) => b.length - a.length)
const terms = [
  'chicken biryani',
  'fried rice',
  'masala dosa',
  'paneer',
  'biryani',
  'noodles',
  'dosa',
  'chicken',
  'prawn',
  'fish',
  'roll',
  'paratha',
  'salad',
  'rice',
  'thali',
  'vada',
  'idli',
  'egg',
  'mutton',
  'chole',
  'dal',
  'pav',
  'brownie',
  'chaat',
]
const cuisines = [...new Set(shops.map((r) => r.cuisine.toLowerCase()))]
const words = {
  one: 1,
  ek: 1,
  two: 2,
  do: 2,
  three: 3,
  teen: 3,
  four: 4,
  five: 5,
  six: 6,
  seven: 7,
  eight: 8,
  nine: 9,
  ten: 10,
}
const number = (s) => words[s] || Number(s)
const ask = (message) => ({ kind: 'question', message })
const refuse = (message) => ({ kind: 'refusal', message })
function remember(uid, data) {
  run('UPDATE users SET chat=? WHERE id=?', JSON.stringify(data), uid)
}
function summary(uid, p, second = false, preferences = {}) {
  const { confirmation_id, ...preview } = p
  remember(uid, { confirmation_id, preferences })
  const list = p.items.map((d) => d.quantity + ' × ' + d.name).join(', ')
  return {
    kind: second ? 'second' : 'preview',
    preview,
    message:
      (second ? 'Please confirm again. ' : '') +
      list +
      ' from ' +
      p.restaurant.name +
      ' comes to ₹' +
      p.total +
      '. ' +
      (p.total > 2000 ? 'This is over ₹2,000. ' : '') +
      'Delivery to ' +
      p.address +
      ', ' +
      p.city +
      ' in about ' +
      p.eta_minutes +
      ' min. ' +
      (second ? 'Say yes again to place the order?' : 'Place this order?'),
  }
}
function constraints(t) {
  const f = {}
  const limit =
    t.match(
      /(?:under|below|within|budget(?: of)?|up to|max(?:imum)?|less than|₹|rs\.?)\s*(?:₹|rs\.?)?\s*(\d+)/,
    ) || t.match(/(\d+)\s*(?:rupees|rs|ke andar)/)
  if (limit) f.max_price = Number(limit[1])
  const eta = t.match(/(\d+)\s*(?:min|minute)/)
  if (eta) f.max_eta = Number(eta[1])
  const stars = t.match(/(\d(?:\.\d)?)\+?\s*(?:star|rated)/)
  if (stars) f.min_rating = Number(stars[1])
  if (/mild|less spicy|not spicy|kam teekha/.test(t)) f.max_spice = 2
  else if (/spicy|teekha|tikha|masaledar/.test(t)) f.min_spice = 4
  if (t.includes('jain')) f.diet = 'jain'
  else if (/\bveg(etarian)?\b/.test(t) && !/non[ -]?veg/.test(t)) f.veg = true
  const exclude = []
  for (const [word, a] of Object.entries({
    peanut: 'peanut',
    'tree nut': 'tree_nut',
    milk: 'dairy',
    dairy: 'dairy',
    gluten: 'gluten',
    soy: 'soy',
    egg: 'egg',
    shellfish: 'shellfish',
  })) {
    if (
      new RegExp(
        '(?:no |avoid |without |allergic to |allergy to |bina )' +
          word +
          '|' +
          word +
          's?[ -]?(free|allergy|nahi)',
      ).test(t)
    )
      exclude.push(a)
  }
  if (/\b(no|without|avoid) nuts?\b|nut[ -]free/.test(t))
    exclude.push('tree_nut', 'peanut')
  if (exclude.length) f.exclude_allergens = [...new Set(exclude)]
  return f
}
function food(t) {
  const cleaned = t
    .replace(/(?:no |without |avoid |allergic to )eggs?|egg[ -]free/g, '')
    .replace(/biryanis/g, 'biryani')
    .replace(/dosas/g, 'dosa')
  return (
    names.find((n) => cleaned.includes(n)) ||
    terms.find((n) => new RegExp('\\b' + n + 's?\\b').test(cleaned))
  )
}
function count(t) {
  const m =
    t.match(
      /\b(?:for |make it |make that |quantity |order |get |add |^)(\d+|one|two|three|four|five|six|seven|eight|nine|ten|ek|do|teen)\b(?!\s*(min|rupee|rs|star|ke andar))/,
    ) ||
    t.match(
      /\b(\d+|one|two|three|four|five|ek|do|teen)\s+(?:paneer|chicken|dosa|biryani|portions|plates)/,
    )
  return m ? number(m[1]) : 1
}
export async function reply(uid, raw, call) {
  const t = raw
    .toLowerCase()
    .trim()
    .replace(/(\d),(\d{3})/g, '$1$2')
    .replace(/[!.?]+$/, '')
  const { profile: p, chat, cart } = user(uid)
  const prev = chat.preferences || {}
  remember(uid, { preferences: prev })
  if (
    /^(yes|yes please|yes,? place (the )?order|haan|han|ha|ji haan)$/.test(t)
  ) {
    if (!chat.confirmation_id)
      return ask(
        'I need a fresh preview first. Would you like to review your cart?',
      )
    const result = await call('place_order', {
      confirmation_id: chat.confirmation_id,
    })
    if (result.second_preview)
      return summary(uid, result.second_preview, true, prev)
    return {
      kind: 'placed',
      order: result.order,
      message:
        'Order ' +
        result.order.order_id +
        ' placed. I’ll post delivery updates here.',
    }
  }
  if (/^(no|no thanks|nahi|stop|cancel)$/.test(t))
    return {
      kind: 'declined',
      message: 'I haven’t placed anything. You can still edit your cart.',
    }
  if (/\b(track|status|cancel)\b/.test(t)) {
    const last = history(uid).find(
      (o) => !['CANCELLED', 'DELIVERED'].includes(o.status),
    )
    if (!last)
      return ask('There are no active orders. What would you like to eat?')
    if (
      t.includes('cancel') &&
      !/^(cancel (my |the )?(latest |last )?order)$/.test(t)
    )
      return ask('Which order would you like to cancel in the Orders tab?')
    const order = await call(
      t.includes('cancel') ? 'cancel_order' : 'track_order',
      { order_id: last.order_id },
    )
    return {
      kind: 'status',
      order,
      message:
        order.order_id +
        ' is ' +
        order.status.toLowerCase().replaceAll('_', ' ') +
        '.',
    }
  }
  const preview = async (preferences) =>
    summary(uid, await call('preview_order'), false, preferences)
  if (
    /^(review( cart)?|preview( order)?|view cart|checkout|check out|place order|place my order|order now)$/.test(
      t,
    )
  )
    return cart.length
      ? preview(prev)
      : ask('Your cart is empty. What dish should I look for?')
  const change =
    /make (it|that)|double it|swap|replace|less spicy|instead|remove|delete|hatao/.test(
      t,
    )
  if (change && !cart.length)
    return ask('Which dish would you like me to start with?')
  const current = cart.length ? await call('view_cart') : null
  let target
  if (change) {
    const match = current.items.filter(
      (d) =>
        t
          .split(/ for | with /)[0]
          .includes(d.name.toLowerCase().split(' ')[0]) ||
        d.name
          .toLowerCase()
          .split(' ')
          .some((w) => w.length > 3 && t.split(/ for | with /)[0].includes(w)),
    )
    target =
      current.items.length === 1
        ? current.items[0]
        : match.length === 1
          ? match[0]
          : null
    if (!target) return ask('Which item in your cart should I change?')
  }
  const qty = count(t)
  if (
    target &&
    /make (it|that)|double it|remove|delete|hatao/.test(t) &&
    !t.includes('spicy')
  ) {
    const quantity = /remove|delete|hatao/.test(t)
      ? 0
      : t.includes('double')
        ? target.quantity * 2
        : qty
    if (quantity && qty === 1 && !/\b(1|one|ek|double)\b/.test(t))
      return ask('How many portions should I set?')
    if (
      current.total + (quantity - target.quantity) * target.price >
      Math.min(prev.max_price || Infinity, p.budget)
    )
      return refuse('That quantity exceeds your budget. Try fewer portions.')
    const edited = await call('add_to_cart', {
      dish_id: target.id,
      quantity,
      mode: 'set',
    })
    return edited.items.length
      ? preview(prev)
      : { kind: 'removed', message: 'Removed. Your cart is now empty.' }
  }
  if (/usual|last meal|reorder|same again/.test(t)) {
    const last = history(uid).find((o) => o.status !== 'CANCELLED')
    if (!last) return ask('No past orders yet. What’s your favourite dish?')
    if (current)
      return ask('Please clear the cart first. Would you like to review it?')
    if (last.items.length > 1)
      return ask(
        'Your last order had several dishes. Which would you like again: ' +
          last.items.map((d) => d.name).join(', ') +
          '?',
      )
    const d = last.items[0]
    await call('add_to_cart', { dish_id: d.id, quantity: d.quantity })
    return preview({})
  }
  const latest = constraints(t)
  const preferences = { ...prev, ...latest }
  if (latest.exclude_allergens)
    preferences.exclude_allergens = [
      ...new Set([
        ...(prev.exclude_allergens || []),
        ...latest.exclude_allergens,
      ]),
    ]
  if (latest.max_spice != null) delete preferences.min_spice
  if (latest.min_spice != null) delete preferences.max_spice
  const f = { ...preferences }
  const request = target ? t.split(/ for | with /).at(-1) : t
  const shop = shops.find(
    (r) =>
      t.includes(r.name.toLowerCase()) ||
      new RegExp('\\b' + r.id.toLowerCase() + '\\b').test(t),
  )
  const cuisine =
    cuisines.find((c) => c !== 'biryani' && request.includes(c)) ||
    (/dessert|sweet|meetha/.test(request) ? 'desserts' : null)
  const query = food(
    shop ? request.replace(shop.name.toLowerCase(), '') : request,
  )
  if (query) f.query = query
  if (cuisine && !shop) f.cuisine = cuisine
  if (shop && !query) f.query = shop.id
  if (!shop && /\bfrom [a-z ]+ \d+/.test(t))
    return refuse(
      'I can’t find that restaurant in ' +
        p.city +
        '. Would you like to explore open restaurants?',
    )
  if (target && t.includes('less spicy')) {
    delete f.min_spice
    if (target.spice_level <= 1)
      return refuse('This dish is already at the lowest spice level.')
    f.max_spice = target.spice_level - 1
    if (!/ for | with /.test(t)) delete f.query
    delete preferences.min_spice
    preferences.max_spice = f.max_spice
  }
  let inferred = false
  if (
    !shop &&
    !query &&
    !cuisine &&
    !target &&
    !/spicy|mild|breakfast|nashta|lunch|dinner|snack|jain|vegetarian|surprise me|recommend|khaana|khana|teekha|tikha|anything|something under/.test(
      t,
    )
  ) {
    if (!/^(something nice|anything nice|hello|hi|hey)$/.test(t)) {
      const suggestion = await discover(raw, [...names, ...cuisines])
      if (suggestion) {
        inferred = true
        f.query = suggestion
      }
    }
    if (!inferred) {
      remember(uid, { preferences })
      return ask('What kind of food sounds good — a dosa, paneer or noodles?')
    }
  }
  const quantity = target?.quantity || qty
  const remaining =
    Math.min(p.budget, f.max_price ?? Infinity) -
    (current?.total || 0) +
    (target ? target.price * target.quantity : 0)
  f.max_price = Math.floor(remaining / quantity)
  if (f.max_price < 1)
    return refuse(
      'There’s no room in your budget. Change the cart or preferences first.',
    )
  const result = await call('search_restaurants', f)
  let matches = result.restaurants.flatMap((r) => r.matches)
  if (shop) matches = matches.filter((d) => d.restaurant_id === shop.id)
  if (current && (!target || current.items.length > 1))
    matches = matches.filter((d) => d.restaurant_id === current.restaurant.id)
  if (target)
    matches = matches.filter(
      (d) =>
        d.id !== target.id && (!t.includes('less spicy') || d.spice_level > 0),
    )
  const cheap = /cheap|light|budget|sasta/.test(t)
  const fast = /fast|quick|jaldi/.test(t)
  const timed =
    /recommend|breakfast|nashta|lunch|dinner|snack|surprise me/.test(t)
  matches.sort((a, b) =>
    cheap
      ? a.price - b.price
      : fast
        ? a.eta_minutes - b.eta_minutes
        : (timed ? mealFit(b, t) - mealFit(a, t) : 0) ||
          b.rating - a.rating ||
          a.price - b.price,
  )
  if (!matches.length) {
    remember(uid, { preferences })
    const possibleLargeOrder =
      quantity > 1 &&
      [...items.values()].some(
        (d) =>
          (!query || d.name.toLowerCase().includes(query)) &&
          d.price * quantity > 2000,
      )
    const warning = possibleLargeOrder
      ? 'Orders above ₹2,000 require two confirmations. '
      : ''
    if (query || cuisine) {
      const available = new Set(
        shops
          .filter(
            (r) =>
              r.is_open &&
              r.city === p.city &&
              (!cuisine || r.cuisine.toLowerCase() === cuisine),
          )
          .map((r) => r.id),
      )
      if (
        ![...items.values()].some(
          (d) =>
            available.has(d.restaurant_id) &&
            (!query || d.name.toLowerCase().includes(query)),
        )
      )
        return (possibleLargeOrder ? ask : refuse)(
          'No open restaurant in ' +
            p.city +
            ' serves ' +
            (query || cuisine) +
            '. ' +
            warning +
            'Would you like to explore another dish?',
        )
    }
    if (quantity > 1)
      return ask(
        'I couldn’t find ' +
          quantity +
          ' portions within ₹' +
          remaining +
          ' in ' +
          p.city +
          '. ' +
          warning +
          'Would you like fewer portions or another dish?',
      )
    return refuse(
      'No match in ' +
        p.city +
        ' fits your ' +
        (current ? 'restaurant, ' : '') +
        'diet, allergens, budget and delivery filters. Would you like to try a different dish?',
    )
  }
  if (
    inferred ||
    /^(show|find|suggest|recommend|browse|what|which|list)\b/.test(t)
  ) {
    remember(uid, { preferences })
    return {
      kind: 'suggestions',
      dishes: matches.slice(0, 3),
      message: 'Here are a few matches. Which would you like to add?',
    }
  }
  const d = matches[0]
  await call('add_to_cart', {
    dish_id: d.id,
    quantity,
    ...(target ? { replace_id: target.id } : {}),
  })
  return preview(preferences)
}
