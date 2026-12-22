import React, { useEffect, useState } from 'react'
import {
  ArrowLeft,
  ArrowUpRight,
  Bike,
  Check,
  Copy,
  MapPin,
  Search,
  ShieldCheck,
  ShoppingBag,
} from 'lucide-react'
import './swiggy.css'

function OpenSearch() {
  return (
    <a
      className="primary sw-external"
      href="https://www.swiggy.com/search"
      target="_blank"
      rel="noreferrer"
    >
      Open Swiggy search <ArrowUpRight />
    </a>
  )
}

function Names({ cart, picks, select }) {
  const names = [
    ...new Set(
      (cart.items.length ? cart.items : picks).map(
        (d) => d.name.split(' (')[0],
      ),
    ),
  ]
  if (!names.length) return null
  return (
    <div>
      <small>
        {cart.items.length
          ? 'From your demo cart'
          : 'From your demo recommendations'}
      </small>
      <div className="wrap">
        {names.map((n) => (
          <button
            className="pill"
            key={n}
            type="button"
            onClick={() => select(n)}
          >
            {n}
          </button>
        ))}
      </div>
    </div>
  )
}
function Handoff({ cart, picks }) {
  const [term, set] = useState(cart.items[0]?.name.split(' (')[0] || '')
  const [note, notify] = useState('')
  function change(text) {
    set(text)
    notify('')
  }
  async function copy() {
    try {
      await navigator.clipboard.writeText(term.trim())
      notify('Copied. Paste it into Swiggy search.')
    } catch {
      notify('Select the dish name and copy it manually.')
    }
  }
  return (
    <>
      <div className="sw-intro">
        <h1>
          Find it on <em>Swiggy</em>
        </h1>
        <p>
          Copy a dish name, then open Swiggy to check restaurants, prices and
          delivery times near you.
        </p>
      </div>
      <Names cart={cart} picks={picks} select={change} />
      <label>
        Dish name
        <div className="sw-input">
          <input
            type="text"
            value={term}
            maxLength={80}
            placeholder="Try masala dosa"
            onChange={(e) => change(e.target.value)}
          />
          <button className="new" onClick={copy} disabled={!term.trim()}>
            <Copy /> Copy
          </button>
        </div>
      </label>
      {note && <p role="status">{note}</p>}
      <OpenSearch />
      <p className="sw-note">
        Direct checkout on this site needs Swiggy approval. Your demo cart,
        address and preferences stay here. Check ingredients and the final bill
        on Swiggy before you order.
      </p>
    </>
  )
}

function Review({ preview, submit, cancel, staging }) {
  const [accepted, accept] = useState(false)
  const { delivery, restaurant, items, prices, methods } = preview.summary
  const adjustment = Number(
    (
      prices.to_pay -
      prices.item_total -
      prices.delivery_charge -
      prices.taxes_and_charges
    ).toFixed(2),
  )
  return (
    <div className="sw-review">
      <h2>Review your {staging ? 'test' : 'Swiggy'} order</h2>
      <b>{restaurant}</b>
      <p>
        <MapPin size={14} /> {delivery.addressCategory} · {delivery.addressLine}
      </p>
      {items.map((item, i) => (
        <div className="row" key={i}>
          <span>
            {item.quantity} × {item.name}
          </span>
          <b>₹{item.total}</b>
        </div>
      ))}
      <hr />
      <div className="row">
        Items <span>₹{prices.item_total}</span>
      </div>
      <div className="row">
        Delivery <span>₹{prices.delivery_charge}</span>
      </div>
      <div className="row">
        Taxes and charges <span>₹{prices.taxes_and_charges}</span>
      </div>
      {adjustment !== 0 && (
        <div className="row">
          Other adjustments{' '}
          <span>
            {adjustment < 0 ? '−' : ''}₹{Math.abs(adjustment)}
          </span>
        </div>
      )}
      <h3 className="row">
        Total <span>₹{prices.to_pay}</span>
      </h3>
      <small>Available on Swiggy · {methods.join(', ')}</small>
      <label className="sw-accept">
        <input
          type="checkbox"
          checked={accepted}
          onChange={(e) => accept(e.target.checked)}
        />
        I confirm the items, delivery address and ₹{prices.to_pay} total for
        this {staging ? 'test' : 'real'} order. I’ll pay on delivery.
      </label>
      <button className="primary" disabled={!accepted} onClick={submit}>
        <Check />
        {staging ? 'Submit test order' : 'Place real order'} · ₹{prices.to_pay}
      </button>
      <button onClick={cancel}>Back without ordering</button>
    </div>
  )
}

export default function Swiggy({ api, cart, picks, profile, back }) {
  const [state, status] = useState(null),
    [busy, setBusy] = useState(false),
    [error, warn] = useState(''),
    [addresses, setAddresses] = useState([]),
    [addressId, choose] = useState(''),
    [query, type] = useState(cart.items[0]?.name.split(' (')[0] || ''),
    [results, list] = useState(null),
    [quantity, count] = useState(1),
    [preview, review] = useState(null),
    [order, show] = useState(null),
    [notice, notify] = useState('')
  const call = (name, data = {}) => api('swiggy/' + name, data)
  const staging = state?.mode === 'staging'
  async function act(task) {
    if (busy) return
    setBusy(true)
    warn('')
    notify('')
    try {
      await task()
    } catch (e) {
      warn(e.message)
      if (/reconnect|session expired/i.test(e.message)) {
        review(null)
        list(null)
        show(null)
        setAddresses([])
        choose('')
        status((s) => s && { ...s, connected: false })
      }
    } finally {
      setBusy(false)
    }
  }
  async function load() {
    const info = await call('status')
    status(info)
    if (info.connected) setAddresses((await call('addresses')).addresses)
  }
  useEffect(() => {
    const failed = location.hash === '#swiggy-error'
    if (location.hash.startsWith('#swiggy'))
      window.history.replaceState(null, '', location.pathname)
    act(async () => {
      await load()
      if (failed) warn('Swiggy sign-in did not finish. Try connecting again.')
    })
  }, [])
  function change(q) {
    type(q)
    list(null)
    warn('')
    notify('')
  }
  function display(r) {
    review(r.summary ? r : null)
    if (r.empty) notify('Your Swiggy cart is empty.')
  }
  function confirm() {
    const ticket = preview.ticket
    review(null)
    list(null)
    act(async () => {
      const r = await call('confirm', { ticket, confirm: true })
      show(r.order)
    })
  }
  const protectedDiet = profile.diet === 'jain' || profile.allergens.length > 0
  return (
    <main className="sw-page">
      <article className="panel">
        <div className="bar">
          <Bike />
          <h2>Swiggy Food</h2>
          <span className="sw-tag">
            {!state
              ? 'Checking access'
              : state.mode === 'handoff'
                ? 'External checkout'
                : staging
                  ? 'Staging'
                  : 'Real orders'}
          </span>
        </div>
        <div className="sw-body">
          <button className="link" onClick={back} disabled={busy}>
            <ArrowLeft /> Back to AccioJob demo
          </button>
          {busy && <p role="status">Working on your request…</p>}
          {error && (
            <p className="sw-error" role="status">
              {error}
            </p>
          )}
          {notice && <p role="status">{notice}</p>}
          {!state && !busy && (
            <button className="new" onClick={() => act(load)}>
              Retry
            </button>
          )}
          <fieldset disabled={busy}>
            {state?.mode === 'handoff' ? (
              <Handoff cart={cart} picks={picks} />
            ) : state && !state.connected ? (
              <>
                <div className="sw-intro">
                  <h1>
                    Connect to <em>Swiggy</em>
                  </h1>
                  <p>
                    {staging
                      ? 'This staging account uses test orders.'
                      : 'This mode uses your real Swiggy account. An order placed here costs money and can trigger a delivery.'}
                  </p>
                </div>
                <p>
                  Sign in on Swiggy to select a saved address, search dishes,
                  review your cart and track an order. Your demo cart stays
                  separate.
                </p>
                <p className="sw-note">
                  <ShieldCheck /> Only enter your phone number and OTP on
                  Swiggy. Genie uses a temporary session for up to one hour.
                  Swiggy account details are kept out of AI requests.
                </p>
                <button
                  className="primary"
                  onClick={() =>
                    act(async () => {
                      const r = await call('connect')
                      location.assign(r.url)
                    })
                  }
                >
                  Sign in on Swiggy <ArrowUpRight />
                </button>
              </>
            ) : state?.connected ? (
              <>
                <div className="row">
                  <b>Swiggy connected</b>
                  <button
                    className="link"
                    onClick={() =>
                      act(async () => {
                        await call('disconnect')
                        status({ ...state, connected: false })
                        setAddresses([])
                        choose('')
                        review(null)
                        show(null)
                        list(null)
                      })
                    }
                  >
                    Disconnect
                  </button>
                </div>
                {order ? (
                  <>
                    <h2>
                      {staging ? 'Test order' : 'Swiggy order'} ·{' '}
                      {order.orderId}
                    </h2>
                    <p>
                      {order.status} {order.eta}
                    </p>
                    {!staging && (
                      <p>
                        Pay on delivery. You can also track this order in the
                        Swiggy app.
                      </p>
                    )}
                    <button
                      className="primary"
                      onClick={() =>
                        act(async () =>
                          show(
                            (await call('track', { orderId: order.orderId }))
                              .order,
                          ),
                        )
                      }
                    >
                      Refresh delivery status
                    </button>
                    <button onClick={() => show(null)}>Back to search</button>
                  </>
                ) : preview ? (
                  <Review
                    staging={staging}
                    preview={preview}
                    submit={confirm}
                    cancel={() => review(null)}
                  />
                ) : protectedDiet ? (
                  <p>
                    Swiggy menu data can’t verify all allergens or Jain
                    suitability. Genie has disabled ordering for this profile.
                  </p>
                ) : (
                  <>
                    {addresses.length ? (
                      <label>
                        Deliver to
                        <select
                          value={addressId}
                          onChange={(e) => {
                            choose(e.target.value)
                            list(null)
                            notify('')
                          }}
                        >
                          <option value="">Select your Swiggy address</option>
                          {addresses.map((a) => (
                            <option value={a.id} key={a.id}>
                              {a.addressCategory} · {a.addressLine}
                            </option>
                          ))}
                        </select>
                      </label>
                    ) : (
                      <p>Add a delivery address in Swiggy and refresh.</p>
                    )}
                    <div className="row">
                      <small>
                        {profile.diet === 'nonveg'
                          ? 'All diets'
                          : 'Vegetarian only'}{' '}
                        · Limit ₹{Math.min(1000, profile.budget)} including fees
                      </small>
                      <button className="link" onClick={() => act(load)}>
                        Refresh addresses
                      </button>
                    </div>
                    <button
                      className="new"
                      disabled={!addressId}
                      onClick={() =>
                        act(async () =>
                          display(await call('review', { addressId })),
                        )
                      }
                    >
                      <ShoppingBag /> Review Swiggy cart
                    </button>
                    <Names cart={cart} picks={picks} select={change} />
                    <form
                      className="sw-input"
                      onSubmit={(e) => {
                        e.preventDefault()
                        if (query.trim() && addressId)
                          act(async () =>
                            list(
                              (await call('search', { addressId, query }))
                                .items,
                            ),
                          )
                      }}
                    >
                      <input
                        type="search"
                        aria-label="Search Swiggy"
                        maxLength={80}
                        placeholder="Search for a dish"
                        value={query}
                        onChange={(e) => change(e.target.value)}
                      />
                      <button
                        className="new"
                        disabled={!query.trim() || !addressId}
                      >
                        <Search /> Search
                      </button>
                    </form>
                    {results &&
                      (!results.length ? (
                        <p>No eligible dishes. Try a different search.</p>
                      ) : (
                        <>
                          <label>
                            Portions
                            <select
                              value={quantity}
                              onChange={(e) => count(Number(e.target.value))}
                            >
                              {Array.from({ length: 10 }, (_, i) => (
                                <option key={i}>{i + 1}</option>
                              ))}
                            </select>
                          </label>
                          {results.map((d, i) => (
                            <div className="row sw-result" key={i}>
                              <div>
                                <b>{d.name}</b>
                                <p>
                                  {d.restaurant_name} · ₹{d.price} each
                                </p>
                              </div>
                              <button
                                className="new"
                                disabled={
                                  quantity * d.price >
                                  Math.min(1000, profile.budget)
                                }
                                onClick={() =>
                                  act(async () =>
                                    display(
                                      await call('add', {
                                        ticket: d.ticket,
                                        quantity,
                                      }),
                                    ),
                                  )
                                }
                              >
                                Add {quantity} to Swiggy
                              </button>
                            </div>
                          ))}
                        </>
                      ))}
                    <small>
                      Only simple dishes without required customizations are
                      shown. Adding changes your Swiggy cart. You’ll review the
                      full bill before confirming.
                    </small>
                  </>
                )}
              </>
            ) : null}
          </fieldset>
        </div>
      </article>
    </main>
  )
}
