import { z } from 'zod'

// Optional tool-calling model. It can only request a catalogue search.
export async function discover(text, choices) {
  const GENIE_MODEL = process.env.GENIE_MODEL?.trim()
  const GENIE_CHAT_URL = process.env.GENIE_CHAT_URL?.trim()
  const GENIE_API_KEY = process.env.GENIE_API_KEY?.trim()
  if (!GENIE_MODEL || !GENIE_CHAT_URL) return
  const schema = z.strictObject({ query: z.enum(choices) })
  try {
    const response = await fetch(GENIE_CHAT_URL, {
      method: 'POST',
      signal: AbortSignal.timeout(20000),
      headers: {
        'Content-Type': 'application/json',
        ...(GENIE_API_KEY ? { Authorization: 'Bearer ' + GENIE_API_KEY } : {}),
      },
      body: JSON.stringify({
        model: GENIE_MODEL,
        max_tokens: 512,
        ...(GENIE_MODEL === 'openrouter/free'
          ? { reasoning: { effort: 'none' } }
          : {}),
        messages: [
          {
            role: 'system',
            content:
              'Suggest one relevant search only if a food craving matches the catalogue. If unclear or unrelated, ask a question instead. Never claim to place orders.',
          },
          { role: 'user', content: text },
        ],
        tools: [
          {
            type: 'function',
            function: {
              name: 'search_restaurants',
              description: 'Look up a food choice for the user to review.',
              parameters: z.toJSONSchema(schema),
            },
          },
        ],
      }),
    })
    if (!response.ok) return
    const fn = (await response.json()).choices[0].message.tool_calls?.[0]
      ?.function
    if (fn?.name === 'search_restaurants')
      return schema.parse(JSON.parse(fn.arguments)).query
  } catch {
    // Bad tool arguments, network failures and timeouts fall back to clarification.
  }
}
export function mealFit(d, text, date = new Date()) {
  const hour =
    (date.getUTCHours() + 5 + Math.floor((date.getUTCMinutes() + 30) / 60)) % 24
  const meal = /breakfast|nashta/.test(text)
    ? 'breakfast'
    : /snack/.test(text)
      ? 'snack'
      : /lunch|dinner/.test(text)
        ? 'meal'
        : hour >= 6 && hour < 11
          ? 'breakfast'
          : hour >= 16 && hour < 19
            ? 'snack'
            : 'meal'
  const patterns = {
    breakfast: /dosa|upma|idli|vada|paratha/i,
    snack: /puri|pav|roll|chaat|dabeli/i,
    meal: /biryani|rice|thali|paneer|dosa|noodles|dal|khichdi|chole|curry/i,
  }
  return patterns[meal].test(d.name) ? 1 : 0
}
