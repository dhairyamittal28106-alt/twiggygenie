import { createHash } from 'node:crypto'
import { z } from 'zod'
import { check } from './store.js'

const id = z.string().min(1).max(200)
const money = z.number().finite().nonnegative()
const menuItem = z.object({
  menu_item_id: id,
  restaurant_id: id,
  restaurant_name: id,
  name: id,
  isVeg: z.boolean(),
  price: money.positive(),
  inStock: z.union([z.literal(true), z.literal(1)]),
})
const address = z.object({
  id,
  addressLine: z.string().min(1),
  addressCategory: z.string().optional(),
})
const pricing = z.object({
  item_total: money,
  delivery_charge: money,
  taxes_and_charges: money,
  to_pay: money.positive(),
})
const digest = (value) =>
  createHash('sha256').update(JSON.stringify(value)).digest('hex')
const budget = (p) => Math.min(1000, p.budget)
function dietary(p) {
  check(
    !p.allergens.length,
    'Swiggy does not verify all listed allergens. Checkout is unavailable for this profile.',
  )
  check(
    p.diet !== 'jain',
    'Jain suitability cannot be verified from this menu. Checkout is unavailable.',
  )
}
function validDish(raw, p) {
  const result = menuItem.safeParse(raw)
  if (
    !result.success ||
    raw.hasVariants ||
    raw.variations?.length ||
    raw.variantsV2?.length ||
    raw.addons?.some((a) => a.minAddons > 0)
  )
    return null
  const d = result.data
  if ((!d.isVeg && p.diet !== 'nonveg') || d.price > budget(p)) return null
  return d
}
export function foodSession(call, profile) {
  async function addresses() {
    const { addresses } = await call('get_addresses', {})
    return z.array(address).parse(addresses)
  }
  async function destination(addressId) {
    const selected = (await addresses()).find((a) => a.id === addressId)
    check(selected, 'Select a saved delivery address in your Swiggy account.')
    return selected
  }
  async function search(addressId, query, restaurant) {
    const result = await call('search_menu', {
      addressId,
      query,
      vegFilter: profile.diet === 'nonveg' ? 0 : 1,
      ...(restaurant ? { restaurantIdOfAddedItem: restaurant } : {}),
    })
    return result.items.map((item) => validDish(item, profile)).filter(Boolean)
  }
  async function cart(addressId) {
    const view = await call('get_food_cart', { addressId })
    check(
      view.addressId === addressId,
      'Delivery address changed. Review your Swiggy cart.',
    )
    return view
  }
  async function review(addressId) {
    dietary(profile)
    const delivery = await destination(addressId)
    const view = await cart(addressId)
    const c = view.data
    if (c?.item_count === 0 && !c.items?.length) return null
    check(
      c?.cart_id && c.restaurant?.id && c.restaurant.name && c.items?.length,
      'Unable to verify the Swiggy cart. Check the Swiggy app.',
    )
    const prices = pricing.parse(c.pricing)
    check(
      prices.to_pay <= budget(profile),
      'Total including fees exceeds your ₹' +
        budget(profile) +
        ' limit. Edit the cart in Swiggy.',
    )
    const items = c.items.map((item) => {
      check(
        item.in_stock !== false &&
          !item.variants?.length &&
          !item.addons?.length,
        'Review unavailable or customized items in Swiggy.',
      )
      check(
        profile.diet === 'nonveg' ||
          [true, 1, '1', 'true', 'VEG'].includes(item.is_veg),
        'Vegetarian status could not be confirmed.',
      )
      return {
        id: id.parse(item.menu_item_id),
        name: id.parse(item.name),
        quantity: z.int().positive().parse(item.quantity),
        total: money.parse(item.total),
      }
    })
    check(
      c.item_count === undefined ||
        c.item_count === items.reduce((n, x) => n + x.quantity, 0),
      'Cart quantities changed. Check the Swiggy app.',
    )
    const methods = view.availablePaymentMethods || []
    const cod = methods.find((method) =>
      /^(cash|cod|cash on delivery)$/i.test(method),
    )
    check(
      cod && !view.gpoError,
      'Pay on delivery is unavailable. Complete payment in the Swiggy app.',
    )
    const summary = {
      delivery,
      items,
      prices,
      restaurant: c.restaurant.name,
      methods,
      payment: cod,
    }
    return {
      summary,
      cartKey: digest([c.restaurant.id, c.cart_id]),
      fingerprint: digest([
        summary,
        c.cart_id,
        c.restaurant.id,
        c.offers?.coupon_applied,
      ]),
    }
  }
  return {
    addresses,
    async find(addressId, query) {
      dietary(profile)
      await destination(addressId)
      return (await search(addressId, query)).slice(0, 12)
    },
    async add(choice, quantity) {
      dietary(profile)
      const { addressId, query, dish } = choice
      await destination(addressId)
      const matches = await search(addressId, query, dish.restaurant_id)
      const latest = matches.find(
        (d) =>
          d.menu_item_id === dish.menu_item_id &&
          d.restaurant_id === dish.restaurant_id,
      )
      check(
        latest && digest(latest) === digest(dish),
        'This selection has changed. Search again for current prices.',
      )
      check(
        dish.price * quantity <= budget(profile),
        'This quantity exceeds your limit.',
      )
      const current = (await cart(addressId)).data
      check(
        current?.item_count === 0 && !current.items?.length,
        'Your Swiggy cart is not confirmed empty. Review it first. Genie will not replace it.',
      )
      await call('update_food_cart', {
        addressId,
        restaurantId: dish.restaurant_id,
        restaurantName: dish.restaurant_name,
        cartItems: [{ menu_item_id: dish.menu_item_id, quantity }],
      })
      return review(addressId)
    },
    review,
    async place(preview, claim) {
      const verified = await review(preview.addressId)
      check(
        verified && verified.fingerprint === preview.fingerprint,
        'The address, payment options or cart changed. Review again.',
      )
      // Claim before contacting Swiggy. Never retry a potentially successful order.
      await claim(verified.cartKey)
      try {
        const order = await call('place_food_order', {
          addressId: preview.addressId,
          paymentMethod: verified.summary.payment,
        })
        check(
          order.normalizedStatus === 'success' &&
            order.status !== 'PENDING_PAYMENT' &&
            order.orderId,
          'Unconfirmed',
        )
        return {
          orderId: order.orderId,
          status: order.status,
          eta: order.estimatedDelivery,
        }
      } catch {
        throw Error(
          'Order status is uncertain. Check your orders in Swiggy before taking any further action. Genie will not retry.',
        )
      }
    },
    async track(orderId) {
      const response = await call('track_food_order', { orderId })
      const order = response.orders?.find((o) => o.orderId === orderId)
      check(order, 'No tracking update yet. Check your Swiggy account.')
      return { orderId, status: order.orderStatus, eta: order.etaText }
    },
  }
}
