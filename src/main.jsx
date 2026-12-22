import React, { useState, useEffect, useRef } from 'react'
import { createRoot } from 'react-dom/client'
import {
  ArrowUp,
  AudioLines,
  ChevronDown,
  Check,
  Clock3,
  Compass,
  History,
  Leaf,
  MapPin,
  MessageCircle,
  Mic,
  Minus,
  Plus,
  RotateCw,
  ShoppingBag,
  SlidersHorizontal,
  Star,
  UserRound,
  Volume2,
  VolumeX,
  X,
  ReceiptText,
  Wallet,
  ShieldCheck,
  Flame,
  IceCreamBowl,
  Utensils,
  SquarePen,
  Terminal,
  Trash2,
  ChevronRight,
  Bike,
} from 'lucide-react'
import '@fontsource-variable/dm-sans'
import '@fontsource-variable/bricolage-grotesque'
import './style.css'
import Swiggy from './Swiggy.jsx'

const diets = {
  veg: 'Vegetarian',
  jain: 'Jain',
  nonveg: 'Non-veg',
  eggetarian: 'Eggetarian',
}
const cities = ['Bengaluru', 'Mumbai', 'Delhi', 'Hyderabad', 'Pune', 'Chennai']
const allergies = [
  'dairy',
  'egg',
  'gluten',
  'peanut',
  'shellfish',
  'soy',
  'tree_nut',
]
const defaults = {
  city: 'Bengaluru',
  address: 'City centre',
  diet: 'veg',
  budget: 500,
  allergens: [],
}
const photos = [
  'Paneer Butter Masala',
  'Masala Dosa',
  'Veg Hakka Noodles',
  'Gulab Jamun',
]
const total = (c) => c.items.reduce((s, x) => s + x.quantity, 0)
const clean = (s) => s.replaceAll('_', ' ')
const bowl = <img className="logo" src="/bowl.svg" alt="" />
let token = localStorage.getItem('twiggy') || ''
async function api(path, body, auth = token) {
  const r = await fetch('/api/' + path, {
    method: body ? 'POST' : 'GET',
    headers: {
      Authorization: 'Bearer ' + auth,
      'Content-Type': 'application/json',
    },
    body: body ? JSON.stringify(body) : undefined,
  })
  const data = await r.json()
  if (!r.ok) throw Error(data.error || 'Request failed')
  return data
}
const tool = (name, args = {}) => api('tools/' + name, args)
async function stream(path, signal, receive, text) {
  const r = await fetch('/api/' + path, {
    method: text ? 'POST' : 'GET',
    headers: {
      Authorization: 'Bearer ' + token,
      'Content-Type': 'application/json',
    },
    body: text ? JSON.stringify({ text }) : undefined,
    signal,
  })
  if (!r.ok) throw Error('Please reconnect and try again.')
  let buffer = ''
  for await (const chunk of r.body.pipeThrough(new TextDecoderStream())) {
    buffer += chunk
    const lines = buffer.split('\n')
    buffer = lines.pop()
    for (const line of lines)
      if (line && !line.startsWith(':'))
        receive(JSON.parse(line.replace(/^data: /, '')))
  }
}
function Modal({ title, close, children }) {
  const ref = useRef()
  useEffect(() => {
    ref.current.showModal()
  }, [])
  return (
    <dialog
      ref={ref}
      onCancel={close}
      onClick={(e) => {
        if (e.target === ref.current) close()
      }}
    >
      <section>
        <div className="row">
          <h2>{title}</h2>
          <button aria-label="Close" onClick={close}>
            <X />
          </button>
        </div>
        {children}
      </section>
    </dialog>
  )
}
function Preferences({ profile, save }) {
  const [p, set] = useState(profile)
  const edit = (field, value) => set({ ...p, [field]: value })
  return (
    <form
      onSubmit={(e) => {
        e.preventDefault()
        save(p)
      }}
    >
      <label>
        Delivery city
        <select
          value={p.city}
          onChange={(e) =>
            set({
              ...p,
              city: e.target.value,
              address: 'City centre',
              lat: undefined,
              lng: undefined,
            })
          }
        >
          {cities.map((c) => (
            <option key={c}>{c}</option>
          ))}
        </select>
      </label>
      {p.city !== profile.city && (
        <small>Changing cities clears your cart.</small>
      )}
      <label>
        Delivery address
        <input
          value={p.address}
          onChange={(e) => edit('address', e.target.value)}
          required
          maxLength="200"
        />
      </label>
      <details>
        <summary>Delivery coordinates (optional)</summary>
        <small>ETA uses the city centre unless both are set.</small>
        <div className="pair">
          {['lat', 'lng'].map((k) => (
            <label key={k}>
              {k === 'lat' ? 'Latitude' : 'Longitude'}
              <input
                type="number"
                step="any"
                value={p[k] ?? ''}
                onChange={(e) =>
                  edit(
                    k,
                    e.target.value === '' ? undefined : Number(e.target.value),
                  )
                }
              />
            </label>
          ))}
        </div>
      </details>
      <div className="pair">
        <label>
          Diet
          <select value={p.diet} onChange={(e) => edit('diet', e.target.value)}>
            {Object.entries(diets).map(([k, d]) => (
              <option key={k} value={k}>
                {d}
              </option>
            ))}
          </select>
        </label>
        <label>
          Budget (₹)
          <input
            required
            type="number"
            min="1"
            max="100000"
            value={p.budget || ''}
            onChange={(e) => edit('budget', Number(e.target.value))}
          />
        </label>
      </div>
      <label>Allergens to avoid</label>
      <div className="wrap">
        {allergies.map((a) => (
          <button
            key={a}
            type="button"
            aria-pressed={p.allergens.includes(a)}
            className="pill"
            onClick={() =>
              edit(
                'allergens',
                p.allergens.includes(a)
                  ? p.allergens.filter((v) => v !== a)
                  : [...p.allergens, a],
              )
            }
          >
            {clean(a)}
          </button>
        ))}
      </div>
      <button className="primary">Save preferences</button>
    </form>
  )
}
function Account({ email, authorize }) {
  const [signup, set] = useState(false)
  return email ? (
    <>
      <p>Signed in as {email}</p>
      <button className="primary" onClick={() => authorize('logout', {})}>
        Sign out
      </button>
    </>
  ) : (
    <form
      onSubmit={(e) => {
        e.preventDefault()
        authorize(
          signup ? 'signup' : 'login',
          Object.fromEntries(new FormData(e.target)),
        )
      }}
    >
      <p>
        {signup
          ? 'Create an account with your current preferences and a fresh cart.'
          : 'Sign in to access your saved preferences and past orders.'}
      </p>
      <label>
        Email
        <input type="email" name="email" required autoComplete="email" />
      </label>
      <label>
        Password
        <input
          name="password"
          type="password"
          minLength={8}
          required
          placeholder="At least 8 characters"
          autoComplete={signup ? 'new-password' : 'current-password'}
        />
      </label>
      <button className="primary">
        {signup ? 'Create account' : 'Sign in'}
      </button>
      <button className="link" type="button" onClick={() => set(!signup)}>
        {signup ? 'Already registered? Sign in' : 'Create a free account'}
      </button>
    </form>
  )
}
function Dish({ d, onAdd, compact = false }) {
  const index = photos.findIndex((n) => d.name.includes(n))
  return (
    <button
      className={'dish ' + (compact ? 'compact' : '')}
      onClick={() => onAdd(d)}
      aria-label={'Add ' + d.name + ' for ₹' + d.price}
    >
      {!compact && (
        <div className={'photo food' + index}>
          {index < 0 && <Utensils />}
          <span className="rating">
            <Star size={12} fill="currentColor" />
            {d.rating.toFixed(1)}
          </span>
        </div>
      )}
      <div className="dishinfo">
        <b>
          <i className={'mark ' + d.veg_type} />
          {compact ? d.name : d.name.split(' (')[0]}
        </b>
        <div className="meta">
          <strong>₹{d.price}</strong> · <Clock3 size={13} />
          {d.eta_minutes} min
        </div>
        {compact && (
          <small>
            Spice {d.spice_level}/5 ·{' '}
            {d.allergens.length
              ? d.allergens.map(clean).join(', ')
              : 'No listed allergens'}
          </small>
        )}
      </div>
      <span className="plus">
        <Plus size={17} />
      </span>
    </button>
  )
}
function Explore({ add }) {
  const [q, set] = useState('')
  const [list, show] = useState(null)
  const [menu, open] = useState(null)
  useEffect(() => {
    let live = true
    const id = setTimeout(
      () =>
        tool('search_restaurants', { query: q }).then((r) => {
          if (live) show(r.restaurants)
        }),
      180,
    )
    return () => {
      live = false
      clearTimeout(id)
    }
  }, [q])
  return (
    <div className="scroll explore">
      <h2>Explore restaurants</h2>
      <input
        type="search"
        maxLength={100}
        placeholder="Search dishes, restaurants or cuisines"
        value={q}
        onChange={(e) => {
          set(e.target.value)
          open(null)
        }}
      />
      {menu ? (
        <>
          <button className="link" onClick={() => open(null)}>
            ← Back to results
          </button>
          <h3>{menu.restaurant.name}</h3>
          {menu.dishes.map((d) => (
            <Dish key={d.id} compact d={d} onAdd={add} />
          ))}
        </>
      ) : list?.length ? (
        list.map((r) => (
          <button
            key={r.id}
            className="row shop"
            onClick={async () =>
              open(await tool('get_menu', { restaurant_id: r.id }))
            }
          >
            <span>
              <b>{r.name}</b>
              <small>
                {r.cuisine} · From ₹{r.min_price} · {r.eta_minutes}+ min
              </small>
            </span>
            <span>
              <Star size={14} fill="currentColor" /> {r.rating}
              <ChevronRight size={15} />
            </span>
          </button>
        ))
      ) : (
        <p>
          {list
            ? 'No matches for your preferences.'
            : 'Looking for restaurants…'}
        </p>
      )}
    </div>
  )
}
function Orders({ orders, cancel }) {
  return (
    <div className="scroll explore">
      <h2>Demo orders</h2>
      {orders.length ? (
        orders.map((o) => (
          <div className="order" key={o.order_id}>
            <div className="row">
              <b>{o.restaurant.name}</b>
              <span className="status">{clean(o.status)}</span>
            </div>
            <small>
              {o.order_id} · {new Date(o.created_at).toLocaleString()}
            </small>
            <p>
              {o.items.map((d) => d.quantity + ' × ' + d.name).join(', ')} · ₹
              {o.total}
            </p>
            {['PLACED', 'ACCEPTED'].includes(o.status) && (
              <button className="link" onClick={() => cancel(o.order_id)}>
                Cancel order
              </button>
            )}
          </div>
        ))
      ) : (
        <p>Your order history will appear here after checkout.</p>
      )}
    </div>
  )
}
function Cart({ cart, edit, review, busy }) {
  const n = total(cart)
  return (
    <div className="cart panel">
      <div className="bar">
        <ShoppingBag />
        <h2>Demo cart</h2>
        <span className="badge">{n}</span>
      </div>
      {!n ? (
        <div className="empty">
          <img src="/cart.svg" alt="" />
          <h3>Your cart is empty</h3>
          <p>
            Ask Genie for a recommendation
            <br />
            or explore restaurants nearby.
          </p>
        </div>
      ) : (
        <div className="contents">
          <b>{cart.restaurant.name}</b>
          <small>
            <Bike size={16} /> {cart.eta_minutes} min · {cart.city}
          </small>
          {cart.items.map((d) => (
            <div className="line" key={d.id}>
              <b>{d.name}</b>
              <div className="row">
                <div className="qty">
                  <button
                    disabled={busy}
                    aria-label="Decrease quantity"
                    onClick={() => edit(d, -1)}
                  >
                    {d.quantity > 1 ? <Minus /> : <Trash2 />}
                  </button>
                  {d.quantity}
                  <button
                    disabled={busy}
                    aria-label="Increase quantity"
                    onClick={() => edit(d, 1)}
                  >
                    <Plus />
                  </button>
                </div>
                ₹{d.price * d.quantity}
              </div>
            </div>
          ))}
          <div className="row sum">
            Total <strong>₹{cart.total}</strong>
          </div>
          <button disabled={busy} className="primary" onClick={review}>
            Review demo order <ChevronRight />
          </button>
        </div>
      )}
    </div>
  )
}
function Welcome({ picks, add, shuffle }) {
  return (
    <div className="welcome">
      <div className="greeting">
        <img className="hero" src="/bowl.svg" alt="" />
        <h1>
          What are you <em>craving?</em>
        </h1>
        <p>Tell me what sounds good. I’ll find it and build your cart.</p>
      </div>
      <div className="picked">
        <div className="row">
          <h3>Picked for you</h3>
          <button className="link" onClick={shuffle}>
            <RotateCw size={14} />
            Refresh
          </button>
        </div>
        <div className="cards">
          {picks.map((d) => (
            <Dish key={d.id} d={d} onAdd={add} />
          ))}
        </div>
        {!picks.length && (
          <p>Try adjusting your preferences to see more dishes.</p>
        )}
      </div>
    </div>
  )
}
function Messages({ messages, send, busy, add }) {
  const end = useRef()
  useEffect(() => {
    end.current?.scrollIntoView({ block: 'nearest' })
  }, [messages])
  return (
    <div className="scroll messages" aria-live="polite">
      {messages.map((m, i) => (
        <div className={m.mine ? 'mine' : 'genie'} key={i}>
          {!m.mine && bowl}
          <div>
            {m.calls?.length > 0 && (
              <details className="trace">
                <summary>
                  <Terminal size={14} />
                  {m.calls.length} tool call{m.calls.length > 1 ? 's' : ''}{' '}
                  <ChevronDown size={13} />
                </summary>
                {m.calls.map((c, j) => (
                  <code key={j}>
                    {c.ok ? '✓' : '×'} {c.tool} {JSON.stringify(c.args)} ·{' '}
                    {c.ms}ms
                  </code>
                ))}
              </details>
            )}
            <div className="bubble">{m.text || 'Thinking…'}</div>
            {m.result?.dishes?.map((d) => (
              <Dish key={d.id} compact d={d} onAdd={add} />
            ))}
            {m.result?.preview && i === messages.length - 1 && !busy && (
              <div className="wrap actions">
                <button className="primary" onClick={() => send('Yes')}>
                  <Check />
                  {m.result.kind === 'second'
                    ? 'Yes, confirm again'
                    : 'Yes, place order'}
                </button>
                <button className="pill" onClick={() => send('No')}>
                  No, thanks
                </button>
              </div>
            )}
          </div>
        </div>
      ))}
      <div ref={end} />
    </div>
  )
}
function App() {
  const [state, set] = useState(null),
    [page, go] = useState(() =>
      location.hash.startsWith('#swiggy') ? 'Swiggy' : 'Chat',
    ),
    [modal, popup] = useState(''),
    [error, warn] = useState(''),
    [busy, lock] = useState(false),
    [messages, log] = useState([]),
    [input, type] = useState(''),
    [picks, display] = useState([]),
    [speak, audio] = useState(false),
    [listening, listen] = useState(false),
    [generation, reset] = useState(0)
  const prev = useRef({}),
    voice = useRef(null)
  const fail = (e) => warn(e.message)
  function changePage(name) {
    if (name !== 'Swiggy' && location.hash.startsWith('#swiggy'))
      window.history.replaceState(null, '', location.pathname)
    go(name)
    popup('')
    warn('')
  }
  async function authorize(path, data) {
    try {
      const next = await api(path, { ...data, profile: state.profile })
      token = next.token || ''
      localStorage.setItem('twiggy', token)
      set(null)
      log([])
      prev.current = {}
      changePage('Chat')
      reset((v) => v + 1)
    } catch (e) {
      fail(e)
    }
  }
  useEffect(() => {
    const ctrl = new AbortController()
    async function init() {
      if (token) {
        try {
          set(await api('state'))
        } catch {
          token = ''
        }
      }
      if (!token) {
        token = (await api('eval/token', defaults)).token
        localStorage.setItem('twiggy', token)
        set(await api('state'))
      }
      while (!ctrl.signal.aborted) {
        try {
          await stream('events', ctrl.signal, (s) => {
            for (const o of s.orders) {
              if (
                prev.current[o.order_id] &&
                prev.current[o.order_id] !== o.status
              )
                log((a) => [
                  ...a,
                  {
                    text:
                      o.restaurant.name +
                      ' · ' +
                      clean(o.status).toLowerCase() +
                      ' (' +
                      o.order_id +
                      ')',
                  },
                ])
              prev.current[o.order_id] = o.status
            }
            set((old) => ({ ...old, ...s }))
          })
        } catch {
          if (!ctrl.signal.aborted)
            await new Promise((r) => setTimeout(r, 2500))
        }
      }
    }
    init().catch(fail)
    return () => ctrl.abort()
  }, [generation])
  const profile = state?.profile
  const profileKey = JSON.stringify(profile)
  useEffect(() => {
    if (!profile) return
    let live = true
    Promise.all(photos.map((query) => tool('search_restaurants', { query })))
      .then(async (results) => {
        const pool = results
          .map((r) => r.restaurants[0]?.matches[0])
          .filter(Boolean)
        if (pool.length < 4) {
          const r = await tool('search_restaurants')
          for (const d of r.restaurants.flatMap((s) => s.matches))
            if (
              !pool.some(
                (other) => other.name.split(' (')[0] === d.name.split(' (')[0],
              )
            )
              pool.push(d)
        }
        if (live) display(pool)
      })
      .catch(fail)
    return () => {
      live = false
    }
  }, [profileKey])
  async function act(fn) {
    if (busy) return
    lock(true)
    warn('')
    try {
      await fn()
      set(await api('state'))
    } catch (e) {
      fail(e)
    } finally {
      lock(false)
    }
  }
  function send(text) {
    if (!text.trim() || busy) return
    type('')
    changePage('Chat')
    log((a) => [...a, { mine: true, text }, { text: '', calls: [] }])
    act(async () => {
      const msg = { text: '', calls: [] }
      await stream(
        'chat',
        undefined,
        (e) => {
          if (e.tool) msg.calls = [...msg.calls, e]
          if (e.word) msg.text += e.word
          if (e.result) {
            msg.result = e.result
            if (speak && window.speechSynthesis)
              window.speechSynthesis.speak(
                new SpeechSynthesisUtterance(msg.text),
              )
          }
          if (e.error) msg.text = e.error
          log((a) => [...a.slice(0, -1), { ...msg }])
        },
        text,
      )
    })
  }
  function mic() {
    if (listening) {
      voice.current?.stop()
      return
    }
    const Recognition =
      window.SpeechRecognition || window.webkitSpeechRecognition
    if (!Recognition)
      return warn(
        'Voice input needs a browser with speech recognition. You can still type here.',
      )
    const r = new Recognition()
    voice.current = r
    r.lang = 'en-IN'
    r.onresult = (e) => type(e.results[0][0].transcript)
    r.onerror = () =>
      warn('Voice input unavailable. Check your microphone permission.')
    r.onend = () => listen(false)
    r.start()
    listen(true)
  }
  function add(d) {
    act(async () => {
      await tool('add_to_cart', { dish_id: d.id })
      changePage('Chat')
      log((a) => [
        ...a,
        {
          text:
            'Added ' +
            d.name +
            ' to your cart. Review your order when you’re ready.',
        },
      ])
    })
  }
  if (!state)
    return (
      <div className="loading">
        {bowl}
        {error || 'Getting your table ready…'}
      </div>
    )
  const { cart, orders, email } = state
  const cartPanel = (
    <Cart
      cart={cart}
      busy={busy}
      review={() => send('Review cart')}
      edit={(d, diff) =>
        act(async () => {
          await tool('add_to_cart', {
            dish_id: d.id,
            quantity: d.quantity + diff,
            mode: 'set',
          })
          log((a) => [
            ...a,
            { text: 'Cart updated. Review it again before ordering.' },
          ])
        })
      }
    />
  )
  const close = () => {
    warn('')
    popup('')
  }
  const alert = error && (
    <div role="alert">
      {error}
      <button onClick={() => warn('')}>
        <X size={16} />
      </button>
    </div>
  )
  return (
    <>
      <header>
        <div className="top">
          <button className="brand" onClick={() => changePage('Chat')}>
            {bowl}Twiggy<span>Genie</span>
          </button>
          <nav>
            {[
              ['Chat', MessageCircle],
              ['Explore', Compass],
              ['Orders', ReceiptText],
              ['Swiggy', Bike],
            ].map(([name, Icon]) => (
              <button
                key={name}
                aria-current={page === name ? 'page' : undefined}
                disabled={busy && name === 'Swiggy'}
                className={page === name ? 'active' : ''}
                onClick={() => changePage(name)}
              >
                <Icon />
                {name}
              </button>
            ))}
          </nav>
          <div className="right">
            <button className="location" onClick={() => popup('Preferences')}>
              <MapPin />
              {page === 'Swiggy' ? 'Preferences' : profile.city}
              <ChevronDown size={14} />
            </button>
            <button
              className="avatar"
              aria-label={email ? 'My account' : 'Sign in'}
              title={email || 'Sign in'}
              onClick={() => popup('Account')}
            >
              {email ? email[0].toUpperCase() : <UserRound />}
            </button>
            {page !== 'Swiggy' && (
              <button
                aria-label={'Cart, ' + total(cart) + ' items'}
                className="mobilecart"
                onClick={() => popup('Cart')}
              >
                <ShoppingBag />
                {total(cart)}
              </button>
            )}
          </div>
        </div>
      </header>
      {page === 'Swiggy' ? (
        <Swiggy
          key={profileKey}
          api={api}
          cart={cart}
          picks={picks.slice(0, 3)}
          profile={profile}
          back={() => changePage('Chat')}
        />
      ) : (
        <main>
          <article className="panel">
            {page === 'Chat' ? (
              <>
                <div className="bar chatbar">
                  <span className="dot" />
                  AccioJob demo
                  <div className="right">
                    <button
                      title={speak ? 'Mute Genie' : 'Read replies aloud'}
                      aria-label="Read replies aloud"
                      aria-pressed={speak}
                      onClick={() => {
                        window.speechSynthesis?.cancel()
                        audio(!speak)
                      }}
                    >
                      {speak ? <Volume2 /> : <VolumeX />}
                    </button>
                    <button
                      disabled={busy}
                      className="new"
                      onClick={() =>
                        act(async () => {
                          await api('reset', {})
                          log([])
                          type('')
                        })
                      }
                    >
                      <SquarePen />
                      New chat
                    </button>
                  </div>
                </div>
                {messages.length ? (
                  <Messages
                    messages={messages}
                    send={send}
                    busy={busy}
                    add={add}
                  />
                ) : (
                  <Welcome
                    add={add}
                    picks={picks.slice(0, 3)}
                    shuffle={() =>
                      display((p) => [...p.slice(1), p[0]].filter(Boolean))
                    }
                  />
                )}
                <div className="bottom">
                  <div className="suggestions">
                    {[
                      [Flame, 'Spicy under ₹300', 'Something spicy under ₹300'],
                      [
                        Clock3,
                        'In 30 min',
                        'Recommend something in 30 minutes',
                      ],
                      [IceCreamBowl, 'Something sweet', 'A dessert under ₹200'],
                      [History, 'My usual', 'My usual'],
                    ].map(([Icon, label, t]) => (
                      <button
                        className="pill"
                        key={label}
                        disabled={busy}
                        onClick={() => send(t)}
                      >
                        <Icon />
                        {label}
                      </button>
                    ))}
                  </div>
                  <form
                    className="composer"
                    onSubmit={(e) => {
                      e.preventDefault()
                      send(input)
                    }}
                  >
                    <input
                      aria-label="Message Genie"
                      placeholder={
                        listening
                          ? 'Listening…'
                          : 'Ask Genie to find your next meal…'
                      }
                      maxLength={500}
                      value={input}
                      onChange={(e) => type(e.target.value)}
                    />
                    <button
                      type="button"
                      aria-label="Voice input"
                      aria-pressed={listening}
                      onClick={mic}
                    >
                      {listening ? <AudioLines /> : <Mic />}
                    </button>
                    <button
                      className="send"
                      aria-label="Send message"
                      disabled={busy || !input.trim()}
                    >
                      <ArrowUp />
                    </button>
                  </form>
                </div>
              </>
            ) : page === 'Explore' ? (
              <Explore key={profileKey} add={add} />
            ) : (
              <Orders
                orders={orders}
                cancel={(order_id) =>
                  act(() => tool('cancel_order', { order_id }))
                }
              />
            )}
          </article>
          <aside>
            {cartPanel}
            <div className="panel prefs">
              <div className="row">
                <h3>
                  <SlidersHorizontal />
                  Preferences
                </h3>
                <button className="link" onClick={() => popup('Preferences')}>
                  Edit
                </button>
              </div>
              <div className="row">
                <span>
                  <Leaf />
                  Diet
                </span>
                <b>{diets[profile.diet]}</b>
              </div>
              <div className="row">
                <span>
                  <ShieldCheck />
                  Allergens
                </span>
                <b>{profile.allergens.map(clean).join(', ') || 'None'}</b>
              </div>
              <div className="row">
                <span>
                  <Wallet />
                  Budget
                </span>
                <b>₹{profile.budget}</b>
              </div>
            </div>
          </aside>
        </main>
      )}
      {modal ? (
        <Modal
          title={modal === 'Account' && !email ? 'Welcome to Twiggy' : modal}
          close={close}
        >
          {modal === 'Preferences' ? (
            <Preferences
              profile={profile}
              save={(p) =>
                act(async () => {
                  await api('profile', p)
                  close()
                  log([])
                })
              }
            />
          ) : modal === 'Account' ? (
            <Account email={email} authorize={authorize} />
          ) : (
            cartPanel
          )}
          {alert}
        </Modal>
      ) : (
        alert
      )}
    </>
  )
}
createRoot(document.getElementById('root')).render(<App />)
