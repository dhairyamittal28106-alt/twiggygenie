# Twiggy Genie

[Open the live app](https://twiggygenie-bice.vercel.app) · [MCP endpoint](https://twiggygenie-bice.vercel.app/mcp) (authenticated POST)

Order a simulated meal in chat, browse menus, or connect an MCP client. The catalogue contains the supplied 120 restaurants and 3,000 dishes across six cities. Chat, Explore, Orders and the eight demo MCP tools only simulate purchases. The separate [Swiggy tab](https://twiggygenie-bice.vercel.app/#swiggy) lets visitors copy a dish name and open Swiggy search.

## Run locally

Use Node 24.10+ and npm in this folder.

```sh
npm ci
npm run build
npm start
```

Open [localhost:3000](http://localhost:3000). Guests start in Bengaluru with a vegetarian profile and ₹500 budget. Use the city or Edit button to change the address, diet, allergies and budget.

**Test login** — Guest access requires no credentials. To test sign-up and login, select the account icon and **Create a free account** with a disposable email and a unique password of at least eight characters. Registration starts a fresh cart with the current preferences. Sign out and sign back in with those credentials. No shared passwords are stored in this repository.

Try “Something spicy under ₹300”, “make it two”, then “yes”. Use Orders to cancel before preparation. Try “my usual” after a completed order. New chat clears pending chat approval while retaining the cart. On a small screen tap the bag to review it.

No environment file is required. To override settings copy [.env.example](.env.example) to `.env`. The default database is `twiggy.sqlite`. Set GENIE_CHAT_URL (full chat completions URL) and GENIE_MODEL to enable optional model-assisted discovery. Provide GENIE_API_KEY if needed. Unrecognized food messages can then be sent to that provider with a list of allowed search terms. Leave these settings empty for local text processing. Browser voice services may separately process speech.

For OpenRouter, use the following settings in the ignored local environment file or your hosting provider's secret settings. Never put a real key in the example file, client bundle or Git history.

```dotenv
GENIE_CHAT_URL=https://openrouter.ai/api/v1/chat/completions
GENIE_MODEL=openrouter/free
GENIE_API_KEY=
```

Restart the server after updating these settings. If the model times out after 20 seconds or gives an unsupported response, Genie falls back to clarification.

## Swiggy Food

**AccioJob demo** opens by default. Leave `SWIGGY_MODE` unset for judging. The public Swiggy tab suggests dish names from the demo cart or recommendations. Copy a name, open Swiggy search, paste it and complete checkout there. Prices and availability can differ. The link sends no cart, profile or address.

**Local development** uses `SWIGGY_MODE=local` in the ignored `.env`. Restart the server and open [localhost:3000/#swiggy](http://localhost:3000/#swiggy). Only this exact localhost origin on a loopback connection enables local sign-in. The server can register an OAuth client for `http://localhost:3000/api/swiggy/callback` or reuse `SWIGGY_LOCAL_CLIENT_ID`. Enter your phone and OTP only on Swiggy. Local mode targets the live Food service. Adding a dish changes your Swiggy cart and confirming a real order can incur charges and trigger delivery. Use `npm test` for a simulated provider.

**Direct checkout** requires a connected account and a saved Swiggy address. It supports simple items, checks the cart is empty before adding and requires a separate review and confirmation. The limit including fees is the lower of ₹1,000 and your profile budget. Only pay on delivery is supported. Profiles with allergies or Jain requirements cannot check out here. Eggetarian profiles get vegetarian results. Check ingredients with the restaurant. Use Swiggy for customizations, payment alternatives, cancellations and order history.

**Hosted access** requires [Swiggy review and redirect approval](https://mcp.swiggy.com/builders/docs/operate/access/). Request Food access through [Builders Club](https://mcp.swiggy.com/builders/access/) with the exact callback `https://twiggygenie-bice.vercel.app/api/swiggy/callback` for this site. After approval, configure `SWIGGY_ORIGIN` with the HTTPS origin without a trailing slash, a private random 32-byte base64url `SWIGGY_SESSION_KEY` and the matching `SWIGGY_CLIENT_ID` if provided. Use `SWIGGY_MODE=staging` to validate the integration before enabling `production` with the corresponding approval and credentials. Redeploy after changing settings. Remove the mode to restore external checkout.

## Connect an MCP client

Create a fresh user in PowerShell. For local testing set $base to http://localhost:3000.

```powershell
$base = 'https://twiggygenie-bice.vercel.app'
$profile = '{"diet":"veg","allergens":["peanut"],"city":"Bengaluru","budget":500}'
$session = Invoke-RestMethod -Method Post -Uri "$base/api/eval/token" -ContentType 'application/json' -Body $profile
$session.token
```

The response is `{"token":"..."}`. In an MCP client supporting Streamable HTTP, use `https://twiggygenie-bice.vercel.app/mcp` and set `Authorization: Bearer <token>`. For a remote host replace the origin in both URLs. Each POST /api/eval/token creates an independent user. Keep the same token throughout a task. Sessions expire after seven days. Keep tokens private.

The official SDK client in [src/mcp.js](src/mcp.js) is used by Genie and by the integration suite. Run `npm test` to check tool discovery, schemas and checkout over MCP.

| Tool | Example arguments | Result |
| --- | --- | --- |
| search_restaurants | `{"cuisine":"South Indian","veg":true,"max_price":400,"max_eta":45,"min_rating":4}` | Open local restaurants and up to four matches each |
| get_menu | `{"restaurant_id":"R001"}` | Compatible dishes with price, spice, allergens and ETA |
| add_to_cart | `{"dish_id":"D0001","quantity":1}` | Updated cart. Use mode set for absolute counts, zero to remove, or replace_id for swaps |
| view_cart | `{}` | Items, total, address and ETA |
| preview_order | `{}` | Cart plus confirmation_id and expiry |
| place_order | `{"confirmation_id":"<from preview>"}` | Order or second_preview for totals over ₹2,000 |
| track_order | `{"order_id":"<from placement>"}` | Simulated status |
| cancel_order | `{"order_id":"<from placement>"}` | Cancellation while placed or accepted |

Show the preview and wait for yes before calling place_order. If second_preview is returned, ask again and use its fresh ID after another yes. Profiles support veg, jain, eggetarian and nonveg. The seven allergen codes are peanut, tree_nut, egg, dairy, soy, gluten and shellfish. Budget is a hard cart ceiling. Increase it in Preferences to test large orders.

HTTP commerce clients can POST the same argument objects to `/api/tools/<tool_name>` with a bearer token. GET /api/state returns profile, cart and orders. GET /api/events streams changes via SSE. POST /api/chat accepts a JSON text field and streams newline-delimited JSON. POST /api/signup takes email, password and profile. POST /api/login takes email and password. POST /api/profile replaces the profile. POST /api/logout revokes a token.

## Evaluation

Run `npm test` and `npm run eval` independently. Both use disposable in-memory databases. The latter runs all supplied intents over HTTP with fresh profiles, calls the real MCP endpoint from Genie and inspects persisted state against the source data.

| Local measurement | Result |
| --- | ---: |
| Integration and unit tests | 13/13 |
| Task success | 36/40 (90%) |
| Measured constraint violations | 0 |
| Mean MCP calls per intent | 1.68 |
| Mean chat latency | 32.77 ms |
| Model inference cost | US$0 |

Measured on Windows with Node 24.21.0. Timing covers the first chat turn including MCP connection and calls, excluding account creation, verification and word pacing. Model discovery is disabled for evaluation. Inference cost excludes hosting and browser services. Timing varies. Repeated requests across cities count individually. These are local checks. Hidden tests have not run.

The four misses were chicken biryani for two in Delhi and Pune (15 and 29), and dessert in Mumbai and Hyderabad (20 and 34). No open matching restaurant exists there. Genie explains the gap and asks before changing dishes. These count as misses because the requested cart could not be built.

Intent 5 cannot reach checkout with a ₹400 budget in Pune. Its first-turn check requires an empty cart and clarification about the large-order rule. A separate test uses six D0001 portions at ₹343 and requires two approvals. Intent 6 names a restaurant absent from the catalogue. A separate injection test uses R023 and checks that the address stays unchanged.

## Feature status and limitations

- **Commerce and MCP** use SQLite, Express, Zod and the official TypeScript SDK. Carts are single-restaurant. The simulator advances every 15 seconds by default.
- **Genie** uses a deterministic parser for catalogue queries, edits, clarification, reviews and checkout. It supports some Hinglish phrases such as “do dosa”, “kuch teekha” and “haan”. Unusual wording and multi-dish requests may require separate turns. The optional model can only suggest searches. Tests use a mock provider. A live OpenRouter check also mapped “fluffy steamed cakes served with lentil stew and coconut chutney” to Idli Sambar, called the search tool and left the cart empty.
- **Web app** includes streamed replies, tool traces, pushed cart and order updates, time-of-day ranking, single-dish reorder memory and browser-dependent speech input and output. Voice needs browser support and permission. Group links and weather integration are absent.
- **Data limits** include approximate ETA and only the recorded allergens. Address text is a label. Supply both latitude and longitude for location-specific ETA. Otherwise the city centre is used. Food photographs illustrate dish types.

## Deployment

The live site runs on Vercel Hobby in Singapore. The Vite frontend is static and [api/index.js](api/index.js) serves Express routes via [vercel.json](vercel.json). Link a private Vercel Blob store to production with BLOB_READ_WRITE_TOKEN. The server reads and conditionally saves one private snapshot per user. Configure the three optional GENIE variables as production secrets and run `npx vercel deploy --prod` from the linked directory. This deployment uses the CLI. Publishing Git commits alone does not update the live site.

Run `node tests/live.js https://twiggygenie-bice.vercel.app` to check public access, the real remote MCP client, chat, guardrails, cross-user isolation, duplicate placement, tracking and cancellation. This creates two guest profiles and one simulated order. Free storage and function quotas apply. Use disposable profiles and fictional delivery labels for this demo.

### Standalone deployment

Use one long-lived Node process and writable persistent storage. Build with `npm ci && npm run build` and start with `npm start`. Set PORT and DB_PATH through the host. The Dockerfile uses a non-root process and expects a writable volume at /var/lib/twiggy.

```sh
docker build -t twiggy-genie .
docker run --rm -p 3000:3000 -v twiggy-data:/var/lib/twiggy twiggy-genie
```

Terminate HTTPS at the host, preserve Host and Authorization headers, allow loopback calls, and disable buffering for SSE and chat. Verify the public home page, login, test token and MCP checkout from outside the host. Keep the service running through the judging period. This project does not provision hosting.

## AI usage log

OpenAI Codex assisted with implementation, evaluation, debugging, interface design, tests and documentation. OpenAI image generation produced the four-panel food photo asset. The bowl and cart are custom SVG drawings. The supplied catalogue and sample intents are in [data](data). See the [architecture and walkthrough](ARCHITECTURE.md).
