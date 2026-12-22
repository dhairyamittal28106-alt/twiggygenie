# Twiggy Genie architecture

```mermaid
flowchart TD
    UI[React chat] -->|POST /api/chat| Agent[Genie dialogue policy]
    Agent -->|Unrecognized requests only| Model[Optional search suggestion]
    Agent --> Client[Official MCP client]
    Client -->|Local HTTP or in-memory transport| MCP[Streamable HTTP /mcp]
    External[External MCP client] --> MCP
    MCP --> Core[Typed commerce handlers]
    UI -->|Menu and cart controls| API[HTTP commerce endpoints]
    API --> Core
    Core --> Data[Read-only catalogue]
    Core --> DB[(SQLite)]
    DB <-->|Vercel only| Blob[Private per-account snapshots]
    DB --> Events[Status and cart feed]
    Events -->|Authenticated SSE| UI
    Tab[Swiggy tab] -->|Default link| Search[Swiggy search website]
    Tab -->|Configured hosts| Routes[Swiggy API routes]
    Routes --> OAuth[Swiggy OAuth with PKCE]
    Routes --> Food[Swiggy Food MCP]
```

## Code map

- [server.js](server.js) serves the compiled website, authenticates bearer tokens, handles profiles, and streams chat and order events.
- [src/store.js](src/store.js) opens the database and indexes the JSON catalogue. Restaurant descriptions are discarded before indexing. The source files retain their original IDs.
- [src/commerce.js](src/commerce.js) defines the eight tool schemas, shared business rules and transactions. Each invocation resolves the owner from the session. Callers cannot pass an owner, price, total or status.
- [src/mcp.js](src/mcp.js) registers the same handlers with the official SDK. The server uses a stateless transport per request. All user state lives outside the transport.
- [src/genie.js](src/genie.js) parses a turn, retrieves cart context, chooses a safe action, calls tools and formats a reply. [src/discovery.js](src/discovery.js) ranks meals by Indian local time and restricts optional model output to a single allowlisted search term.
- [src/main.jsx](src/main.jsx) renders the conversation, trace, preferences, restaurant browser, cart and orders. The client keeps its bearer token in local storage. The conversation transcript is tab memory only.

## Swiggy session and checkout

[Swiggy.jsx](src/Swiggy.jsx) has its own page, account connection, checkout and tracking. The demo provides optional dish names. A chat message, model suggestion or call to the demo MCP server cannot invoke Swiggy. With no direct configuration, only the connection status endpoint is available and checkout happens on Swiggy.

[swiggy.js](src/swiggy.js) handles OAuth with PKCE, a ten-minute state cookie and an encrypted, HTTP-only access cookie bound to the initiating Twiggy bearer session. The cookie expires within an hour. Local mode uses a process key, so restarting disconnects users. Hosted mode requires a stable server secret and HTTPS. Disconnect clears the browser cookies. The application discards refresh tokens. Saved addresses are read for the connected session and kept out of chat, model prompts and the demo database.

[swiggy-food.js](src/swiggy-food.js) checks live menu results against the profile and rechecks selection and cart before adding. An encrypted ticket binds the choice to its session and profile for five minutes. The review ticket lasts two minutes and covers the cart, bill, payment methods, address and restaurant. Confirmation requires a separate explicit action. The server rereads the cart and address, checks the fingerprint and reserves a hash of the service, restaurant and cart ID before requesting placement. A unique SQLite key or a private create-only Blob blocks repeat submissions. A failed or ambiguous placement leaves the reservation in place. Check Swiggy directly before doing anything else. External cart changes between the last read and the provider call remain possible.

[Swiggy tests](tests/swiggy.test.js) use an isolated database and simulated OAuth and MCP responses, including concurrent confirmations. They never place real orders. The public smoke test checks Swiggy status and places only a simulated demo order.

## Hosting

On Vercel, each request has a separate in-memory SQLite database scoped with AsyncLocalStorage. A guest gets a random account locator and a registered user gets a locator derived from their normalized email. A locator alone never authenticates the user. A bearer token also carries a random session secret checked against the stored token digest. The server reads private account snapshots from Vercel Blob without CDN caching. It requests uncompressed content to preserve the storage version identifier on large responses.

Changes are persisted before success is returned. An existing snapshot requires an exact ETag match and initial creation disallows overwriting. Concurrent writers cannot both persist a checkout from the same preview. A losing request has to reload current state and review again. The hosted chat runs the official SDK over paired in-memory transports so all calls in a turn share the same private snapshot. External assistants use Streamable HTTP at /mcp. The live deployment test exercises this boundary.

This design suits a small demo. The snapshot grows with the order history and is read as a whole. Storage operations and active event streams consume free-tier quotas. A larger installation should move to transactional shared storage.

## Data model

| Store | Key and relationships | Contents |
| --- | --- | --- |
| Catalogue | Restaurant ID and dish ID | 120 restaurants, 25 dishes each. Names are display data |
| users | Integer ID, optional unique email | Salted scrypt password hash for accounts, profile, cart lines, version, pending dialogue state |
| sessions | Token digest → user | Expiry. Logout removes that session |
| previews | Random confirmation ID → user, cart version | Expiry and second-approval flag |
| orders | Order ID → user | Immutable checkout snapshot, creation time, cancellation flag |

Guest profiles and registered accounts use the same ownership checks. Profile updates invalidate previews. City changes clear the cart. Within a city, a conflicting profile update is rejected until incompatible items are removed.

## Why confirmation belongs in code

1. Every cart edit goes through a synchronous SQLite transaction. The server looks up dish metadata, validates one local restaurant, checks diet, listed allergens and budget, then increments the cart version. A swap is a single write.
2. Preview rechecks the cart, discards any older preview for the user and creates a random 256-bit ID tied to the current version. The default lifetime is five minutes.
3. Chat records that ID server-side and requires an affirmative reply. A denial or unrelated message drops the pending approval. The browser sees the summary without the ID. An external client must show the preview and ask the user itself. The server cannot independently verify what a third-party assistant displayed.
4. Placement checks owner, version, expiry and current cart under BEGIN IMMEDIATE. Above ₹2,000 the first placement request rotates the ID and returns another preview. The next approval must use that second ID.
5. Insertion, cart clearing and preview invalidation commit together. A repeated or concurrent placement cannot reuse the ID. The tests exercise both replay and simultaneous calls.

## Ask, suggest or act

A missing edit target or vague intent prompts one question. Explicit dish or constrained meal requests search open restaurants. The saved diet, allergens and hard budget apply even if the message omits them. Turn-specific exclusions further restrict matching. Quantity uses the remaining budget divided by portions. Discovery questions return options. Failed searches leave the cart untouched. Selection and edits lead to a preview, never direct checkout.

The optional language model receives no address from the profile, credentials, restaurant descriptions or tool results. A user's free text might itself contain personal information. The parser only accepts a search function with a known term. Any timeout, invalid action or unrecognized term falls back to clarification. The application runs without that service.

## ETA, simulation and operations

The Haversine distance uses the restaurant and profile coordinates, with a city-centre fallback. Travel minutes equal distance in km multiplied by 2.5 and rounded up (24 km/h). Dish ETA adds prep_minutes. One kitchen prepares items in parallel, so the cart uses its slowest ETA. Search uses restaurant rating and per-dish price and ETA. The dataset's is_open flag is authoritative.

Status is computed from elapsed time since creation. Every ORDER_STEP_MS the order moves from PLACED to ACCEPTED, PREPARING, OUT_FOR_DELIVERY and DELIVERED. Cancellation is possible in the first two stages only. The local event stream checks every 1.2 seconds. On Vercel it computes status every five seconds, refreshes the shared snapshot about every 15 seconds and reconnects after 49 seconds. This accelerated clock is independent of the estimate shown to a diner.

For local development a single write-serialized SQLite process and a small in-memory catalogue keep setup simple. Multiple replicas would require a shared database and coordinated event delivery. Before broader use, add guest retention limits, production rate limiting at the trusted proxy, hardened browser sessions and a geocoder. Menu metadata alone cannot guarantee the absence of cross-contact.

## Walkthrough exercise

Start with intent 15, “chicken biryani for two” in Delhi. Trace the search response to the open restaurants in that city. The failed cart remains a measured miss. The handling now distinguishes a missing local dish from a budget conflict and asks before a substitution. Compare the same request in Mumbai. Then run the concurrent-placement test in [tests/commerce.test.js](tests/commerce.test.js) and explain why at most one insert commits.

## Three-line submission draft

Twiggy Genie turns food requests into a live cart, checks diet, allergens and budget, and waits for confirmation before simulated checkout.<br>
React and Express share a SQLite commerce layer with eight authenticated MCP tools, live tracking and a 40-intent evaluation.<br>
Next I’d improve multi-dish conversations and add address geocoding for more accurate delivery estimates.
