import { persist } from './store.js'
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js'
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js'
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js'
import { tools, execute } from './commerce.js'

function createServer(uid, external = false) {
  const server = new McpServer({ name: 'twiggy', version: '1.0.0' })
  for (const [
    name,
    { description, inputSchema, outputSchema },
  ] of Object.entries(tools)) {
    server.registerTool(
      name,
      { description, inputSchema, outputSchema },
      async (args) => {
        try {
          const value = execute(uid, name, args)
          if (external) await persist(value)
          return {
            content: [{ type: 'text', text: JSON.stringify(value) }],
            structuredContent: value,
          }
        } catch (e) {
          return {
            isError: true,
            content: [{ type: 'text', text: e.message }],
          }
        }
      },
    )
  }
  return server
}
// An internal MCP transport avoids calling another serverless instance for every chat tool.
export async function internalClient(uid) {
  const [front, back] = InMemoryTransport.createLinkedPair()
  const server = createServer(uid)
  const client = new Client({ name: 'genie', version: '1.0.0' })
  await server.connect(back)
  await client.connect(front)
  return client
}
export async function endpoint(req, res) {
  const server = createServer(req.uid, true)
  const transport = new StreamableHTTPServerTransport({
    sessionIdGenerator: undefined,
    enableJsonResponse: true,
  })
  res.on('close', () => server.close().catch(() => {}))
  await server.connect(transport)
  await transport.handleRequest(req, res, req.body)
}
export async function connect(url, token) {
  const client = new Client({ name: 'genie', version: '1.0.0' })
  await client.connect(
    new StreamableHTTPClientTransport(new URL(url), {
      requestInit: {
        redirect: 'error',
        headers: { Authorization: 'Bearer ' + token },
      },
    }),
  )
  return client
}
