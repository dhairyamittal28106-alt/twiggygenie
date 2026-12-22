import { DatabaseSync } from 'node:sqlite'
import { randomBytes, createHash } from 'node:crypto'
import { z } from 'zod'
import restaurants from '../data/restaurants.json' with { type: 'json' }
import dishes from '../data/dishes.json' with { type: 'json' }

export const centers = {
  Bengaluru: [12.9716, 77.5946],
  Mumbai: [19.076, 72.8777],
  Delhi: [28.6139, 77.209],
  Hyderabad: [17.385, 78.4867],
  Chennai: [13.0827, 80.2707],
  Pune: [18.5204, 73.8567],
}
export const diet = z.enum(['veg', 'jain', 'eggetarian', 'nonveg'])
export const allergens = z
  .array(
    z.enum([
      'peanut',
      'tree_nut',
      'dairy',
      'egg',
      'shellfish',
      'soy',
      'gluten',
    ]),
  )
  .max(7)
export const profile = z
  .object({
    city: z.enum(Object.keys(centers)),
    diet,
    allergens,
    budget: z.int().min(1).max(100000).default(500),
    address: z.string().trim().min(1).max(200).default('City centre'),
    lat: z.number().min(-90).max(90).optional(),
    lng: z.number().min(-180).max(180).optional(),
  })
  .refine(
    (p) => (p.lat == null) === (p.lng == null),
    'Include both coordinates',
  )
export const shops = restaurants.map(({ description, ...shop }) => shop)
export const items = new Map(dishes.map((d) => [d.id, d]))
export const menus = new Map(
  shops.map((r) => [r.id, dishes.filter((d) => d.restaurant_id === r.id)]),
)
export const db = new DatabaseSync(process.env.DB_PATH || 'twiggy.sqlite')
db.exec(`
PRAGMA journal_mode=WAL;
PRAGMA busy_timeout=5000;
CREATE TABLE IF NOT EXISTS users(id INTEGER PRIMARY KEY,email TEXT UNIQUE,password TEXT,profile TEXT NOT NULL,cart TEXT DEFAULT '[]',version INTEGER DEFAULT 0,chat TEXT DEFAULT '{}');
CREATE TABLE IF NOT EXISTS sessions(hash TEXT PRIMARY KEY,uid INTEGER REFERENCES users(id),expires INTEGER);
CREATE TABLE IF NOT EXISTS previews(id TEXT PRIMARY KEY,uid INTEGER REFERENCES users(id),version INTEGER,expires INTEGER,second INTEGER);
CREATE TABLE IF NOT EXISTS orders(id TEXT PRIMARY KEY,uid INTEGER REFERENCES users(id),snapshot TEXT,created INTEGER,cancelled INTEGER DEFAULT 0);
CREATE INDEX IF NOT EXISTS user_orders ON orders(uid,created DESC);
`)
export const get = (sql, ...params) => db.prepare(sql).get(...params)
export const run = (sql, ...params) => db.prepare(sql).run(...params)
export function transaction(fn) {
  db.exec('BEGIN IMMEDIATE')
  try {
    const value = fn()
    db.exec('COMMIT')
    return value
  } catch (e) {
    db.exec('ROLLBACK')
    throw e
  }
}
export function check(ok, message) {
  if (!ok) throw new Error(message)
}
export const key = () => randomBytes(32).toString('base64url')
const digest = (t) => createHash('sha256').update(t).digest('hex')
export function session(uid) {
  const token = key()
  run('DELETE FROM sessions WHERE expires<=?', Date.now())
  run(
    'INSERT INTO sessions VALUES(?,?,?)',
    digest(token),
    uid,
    Date.now() + 7 * 86400000,
  )
  return { token }
}
export const logout = (t) => run('DELETE FROM sessions WHERE hash=?', digest(t))
export const identify = (t) =>
  t &&
  get(
    'SELECT uid FROM sessions WHERE hash=? AND expires>?',
    digest(t),
    Date.now(),
  )?.uid
export function user(uid) {
  const row = get(
    'SELECT email,profile,cart,version,chat FROM users WHERE id=?',
    uid,
  )
  return {
    ...row,
    profile: JSON.parse(row.profile),
    cart: JSON.parse(row.cart),
    chat: JSON.parse(row.chat),
  }
}
export function createUser(p, email = null, password = null) {
  const uid = run(
    'INSERT INTO users(profile,email,password) VALUES(?,?,?)',
    JSON.stringify(profile.parse(p)),
    email,
    password,
  ).lastInsertRowid
  return session(uid)
}
export function updateCart(uid, cart) {
  run(
    "UPDATE users SET cart=?,version=version+1,chat='{}' WHERE id=?",
    JSON.stringify(cart),
    uid,
  )
  run('DELETE FROM previews WHERE uid=? OR expires<=?', uid, Date.now())
}
export function updateProfile(uid, p) {
  transaction(() => {
    const old = user(uid)
    run(
      'UPDATE users SET profile=? WHERE id=?',
      JSON.stringify(profile.parse(p)),
      uid,
    )
    updateCart(uid, old.profile.city === p.city ? old.cart : [])
  })
}
