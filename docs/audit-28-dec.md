# Audit, 28 Dec: the platform as a customer, a brand and a courier

The app was run locally with the demo data. Every page was opened as the brand team (founder login), the courier partner app (a demo Delhivery contact) and the customer portal (phone sign-in). Page errors and failed API calls were recorded, and each screen was checked by eye. The ops agent was asked the questions the team asks every day.

## Found and fixed today

| # | Where | What was wrong | Fix |
|---|---|---|---|
| 1 | Brand: Home, Issues | The pages crashed ("This page couldn't load"): the case priority reason came as text, the screen expected a list. Only on the branch; the live site (main) was never affected. | The screens read it as text. |
| 2 | Brand: Issues; vendor and courier apps | A case with no reply yet showed "Waiting 0 m", even days later. | The wait counts from when the case opened. |
| 3 | Courier: case page | "What happened" was empty until someone replied, so the courier could not see why the case was opened. | The history starts with "Case opened" and the reason. |
| 4 | Brand: KPI page | Data quality said "no scans this week" for the demo couriers. | Demo courier scans count too. |
| 5 | Brand: Money | The COD payout file could not say which courier sent it, so the new courier + AWB matching was never used. | A courier picker on the form. |
| 6 | Customer: order page | The address showed the city twice ("Kolkata, Kolkata 700091"). | The city is added only when the address line lacks it. |
| 7 | Brand: agent | The badge read "EN", which means nothing to the team. | It reads "AI". |
| 8 | Agent | "Which courier is worst this week?" was not understood. | Courier ranking: open cases, failed deliveries and data score per parcel, worst first, each linking to the courier's report. |
| 9 | Agent | "How much COD is stuck?" answered about late parcels, which is wrong. | COD answer: owed, late and short amounts per courier. |
| 10 | Agent | Hinglish ("kitne parcel aaj deliver hue", "kya atka") was not understood. | Deliveries today, and Hindi words for stuck parcels. |
| 11 | Agent | "Refund order 18911" was read as a status question. | The agent refuses refunds and cancellations, says a person decides, logs the refusal in the decision log and links the order. |

Tests: `test/dec28-proof.e2e-spec.ts` (agent answers and the refusal log), and the full suite.

## Checked and fine

- Customer: sign-in by phone with a code, all my orders, order page with the 5-step tracker in English and Hindi, delivery day, address and map pin, another number, "my order is late", ask us. No courier names in cases, no backend workings.
- Courier: pickups with the executive's name, give a time / it's done / message, proof photo, cases split into "waiting on you" and "other open issues".
- Brand: orders with the next step on each row, pickups timeline, issues by group with owner and priority, money (payment check, COD by parcel, weight, invoices, advance COD), courier groups with the simulated WhatsApp room, incidents with courier health, agent oversight, KPI page.
- Jarvis briefing: one list of what is held up, with the money at risk and a link for each.

## Against the research standards

| Standard (build plan §4) | Where it stands |
|---|---|
| H: one incident per cause, impact score, health against each courier's own normal, drill-through to the courier's message | Built and tested (28 Dec). |
| J: agents write only through tools, risky actions need a person, abstain, random checks, circuit breaker, decision log | Built and tested; refunds and cancels refused by chat as well (today). |
| K9/K14/K15: tamper-proof history, data quality score, retention | Built and tested (28 Dec). |
| G: KPI page with plain definitions | Built (28 Dec). Most numbers fill in as the team marks cases right or wrong. |
| I: customer side (picture and listen first, "call me", one-tap links, risky-delivery offer) | 29 Dec. The portal has the tracker, Hindi and self-service today. |
| A: attempts and fake attempts (A1–A6) | 29 Dec. Fake-attempt proof and "did anyone come?" exist since 22 Dec. |
| D3–D8, E1–E4: RTO, COD, addresses, courier choice | 29 Dec. |
| L: UI second half (help in place, search everything, accessibility, brand logo on the portal) | 29 Dec. |

## Still open (next)

- The agent understands fixed phrases plus an AI fallback; questions outside them still get "I didn't get that" with examples. Keep adding the team's real questions from the chat log.
- Agent and KPI numbers are empty on a fresh account until the team judges cases and the agents act; the demo data does not include agent decisions.
- Courier health checks need the background jobs on (they are on in the live app).
