import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js'
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js'
import { tools, execute } from './commerce.js'

export async function endpoint(req, res) {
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
          const value = execute(req.uid, name, args)
          return {
            content: [{ type: 'text', text: JSON.stringify(value) }],
            structuredContent: value,
          }
        } catch (e) {
          return { isError: true, content: [{ type: 'text', text: e.message }] }
        }
      },
    )
  }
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
      requestInit: { headers: { Authorization: 'Bearer ' + token } },
    }),
  )
  return client
}
