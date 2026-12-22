import { once } from 'node:events'
import { app } from '../server.js'
export async function launch() {
  const server = app.listen(0, '127.0.0.1')
  await once(server, 'listening')
  const url = 'http://127.0.0.1:' + server.address().port
  async function request(path, body, token) {
    const response = await fetch(url + '/api/' + path, {
      method: body ? 'POST' : 'GET',
      body: body ? JSON.stringify(body) : undefined,
      headers: {
        'Content-Type': 'application/json',
        Authorization: 'Bearer ' + token,
      },
    })
    if (path === 'chat' && response.ok) {
      const events = (await response.text())
        .trim()
        .split('\n')
        .map((s) => JSON.parse(s))
      return {
        ...events.at(-1).result,
        error: events.at(-1).error,
        calls: events.filter((e) => e.tool),
      }
    }
    const data = await response.json()
    if (!response.ok) throw Error(data.error)
    return data
  }
  return {
    url,
    request,
    close: () => {
      server.close()
      server.closeAllConnections()
    },
  }
}
