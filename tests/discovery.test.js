import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createServer } from 'node:http'
import { discover, mealFit } from '../src/discovery.js'
test('optional model can suggest a known search but cannot place orders or invent dishes', async () => {
  let fn = { name: 'search_restaurants', arguments: '{"query":"idli"}' }
  const mock = createServer((req, res) => {
    req.resume()
    res.end(
      JSON.stringify({
        choices: [{ message: { tool_calls: [{ function: fn }] } }],
      }),
    )
  })
  await new Promise((done) => mock.listen(0, '127.0.0.1', done))
  process.env.GENIE_MODEL = 'fixture'
  process.env.GENIE_CHAT_URL = 'http://127.0.0.1:' + mock.address().port
  try {
    assert.equal(await discover('steamed rice cakes', ['idli']), 'idli')
    fn.name = 'place_order'
    assert.equal(await discover('yes', ['idli']), undefined)
    fn = { name: 'search_restaurants', arguments: '{"query":"sushi"}' }
    assert.equal(await discover('sushi', ['idli']), undefined)
  } finally {
    mock.close()
  }
})
test('time-of-day suggestions use Indian local time', () => {
  assert.equal(
    mealFit(
      { name: 'Idli Sambar' },
      'recommend something',
      new Date('2026-01-01T03:00Z'),
    ),
    1,
  )
  assert.equal(
    mealFit(
      { name: 'Vada Pav' },
      'recommend something',
      new Date('2026-01-01T12:00Z'),
    ),
    1,
  )
})
