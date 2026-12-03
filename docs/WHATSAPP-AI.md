# WhatsApp AI assistant

Replaces the n8n workflow "DriveX Bot" (drivexai.app.n8n.cloud). It lives in the customer app's server code and uses the same
booking, pricing, document and payment code as the app, so the AI can talk but never sets a price. The price summary and its
Confirm button are built by the server, and a booking needs that button (or a short clear "yes") as the customer's latest message.

## Files

| File | What it does |
|---|---|
| `apps/customer/api/_whatsapp-webhook.ts` | Meta webhook: saves each inbound message, then calls the assistant once per customer |
| `apps/customer/api/_wa-agent.ts` | The assistant: prompt, tool loop, sending the reply, conversation state |
| `apps/customer/api/_booking.ts` | Quote + booking + invoice, shared with `api/book.ts` |
| `apps/customer/api/_customer.ts` | Phone numbers and customer accounts, shared with `api/auth.ts` |
| `apps/customer/api/_doc-check.ts` | AI document check, shared with `api/doc-check.ts` |
| `apps/customer/e2e/api-whatsapp-agent.mjs` | Offline test (Supabase, AI and WhatsApp faked) |

## Tools the model can call

`search_cars`, `quote`, `customer_status`, `save_profile`, `save_document`, `create_booking`, `payment_link`, `handoff`.
They run on the production tables the panel (admin.drivex.ae) reads, so a WhatsApp booking shows up in the panel calendar,
the lead page and the invoices like an app booking (`reservations.source = 'whatsapp'`).

## What the n8n flow did, and where it is now

| n8n (DriveX Bot) | Now |
|---|---|
| Telegram trigger, normalise payload | Meta webhook (signed), WhatsApp only |
| Find or create lead + lead channel | Same lead lookup; an app customer with the same number keeps one history. `lead_channels` rows are not written (the panel reads `leads.whatsapp_number`) |
| Save inbound / outbound message | Same `messages` rows (`message_type = 'ai'` for bot replies) |
| Conversation state (`conversation_states.collected_fields`) | Same table; `booking.*` and `user.*` fields kept for the panel progress bar (language is not stored) |
| LLM Understand (intent + entities: car, date, duration, pickup, dropoff, name, phone, language) | One model with tools; dates resolved against today in Dubai |
| Decision Engine / Route Resolver (GREETING, FAQ, BROWSE, CAR_PRICE, BOOKING, MODIFICATION) | Rules in the prompt; modification / cancel goes to a person (`handoff`) |
| Retrieval Planner + FAQ / vehicles / reservations queries | `search_cars`, FAQ in the prompt, availability from `busyIds` (same as the app) |
| Booking/Browse/FAQ/Documents response builders, reply in the user's language | One reply in the customer's language (ar, en, fa, ...) |
| Confirm Reservation (summary + ask to confirm) | `quote`; the server sends the summary (every line, total, deposit, terms link) with Confirm/Change buttons in en/ar/fa; `create_booking` needs that button, or a typed yes that is the whole message and the first reply to the summary; it re-prices, and claims the quote once (two quick yes = one booking) |
| Licence photo -> storage + `customer_documents` | `save_document` for ID/passport/licence/visa, then the AI document check |
| Ready for handoff (no booking, no invoice) | **New:** `create_booking` creates the reservation and invoice; `payment_link` sends the Stripe link |
| — | **New:** urgent cases alert staff (once an hour per customer); a bot hand-off pauses it 12 h, a hand-off set only in the panel (lead stage `human_handoff`) pauses it until staff move the lead on; FAQ gaps alert staff without pausing; caps: 60 replies/day per customer and `WA_AI_DAILY_CAP` (default 1500) in total; AI-down fallback in the customer's language |

## Turn it on (needs Hossein's yes: production deploy + AI cost)

Vercel project `drivex-customer`, production env:

- `WA_AI_ENABLED=true` (the switch; without it the webhook only saves messages, as before)
- already there: `AI_API_KEY`, `AI_MODEL` (DriveX's own OpenAI key), `WHATSAPP_TOKEN`, `WHATSAPP_PHONE_NUMBER_ID`, `WHATSAPP_APP_SECRET`
- optional: `WA_AI_MODEL` (another model for WhatsApp only), `WA_AI_DAILY_CAP` (default 1500 replies/day), `APP_URL` (default `https://app.drivex.ae`), `WA_SECOND_HOURLY_CAP` (default 120 model second opinions per hour in the whole tenant; 6 per customer per hour is fixed in code)
- checked on 26 Nov 2026: all the required ones are set on production (`WA_AI_ENABLED` is not)

Then deploy the customer app. No database migration is needed. The n8n workflow stays off.

## Known limits

- Staff replies from the panel still open WhatsApp on the staff phone (wa.me link), which sends from another number. Replying
  through the Cloud API from the panel is a separate change.
- Voice notes are not transcribed; the bot asks the customer to type.
- Replies are answered inside the webhook call (a few seconds; `maxDuration` 60 s, AI calls must finish within 40 s). Meta retries are deduplicated. Two messages sent together can get two replies. Move to a queue if it gets slow.
- The functions run in `iad1` and Supabase is in `ap-south-1`, so each database call is slow; moving the function region near the database would speed replies up.
- Stripe payment pages now expire after 31 minutes (also in the app), so an old link in a chat cannot be paid next to a newer one.
- Changing or cancelling an existing booking is handed to a person.

## Emergency detection (round 7): lists + safety net + the model's second opinion

1. Word lists (`emergencyLevel` in `api/_wa-lang.ts`) decide the clear cases: a real report is `hard`, a plain sales or policy question or a denial ("accident free") is `null`.
2. Safety net (`safetyLevel`): any message with a danger word (broad vocabulary, typos, five languages) that the lists left at `null` is lifted to at least `soft` (staff are told, no pause, no 999). It stays `null` only when it is plainly a sales question (a real question mark with history in it, or an insurance question that starts as a question ("does insurance cover ...?"), or an "if" right in front of the word, and no "my / me / now / I did") or the word is denied right next to it.
3. Second opinion (`api/_wa-second.ts`): only for a `soft` message with a danger word. One short call (3 seconds, no tools, strict JSON `emergency | sales | unclear`) to the same model and gateway as the assistant (`AI_API_KEY`, `AI_BASE_URL`, `WA_AI_MODEL`). The customer's text is sent as a JSON field. `emergency` raises the level to `hard`; anything else (sales, unclear, error, timeout, invalid answer, cap) leaves it where it was: the model can only raise. Caps per hour: 6 per customer, `WA_SECOND_HOURLY_CAP` per tenant, counted on the inbound message row (`detected_intent = second:...`). Logs hold only the verdict.
4. A customer who is exempt from the staff-webhook flood ceiling has a reservation or has signed in with a confirmed code; a customers row made by the assistant, or a document, does not count.
