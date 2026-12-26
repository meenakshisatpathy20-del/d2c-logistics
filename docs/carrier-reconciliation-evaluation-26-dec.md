# Carrier event reconciliation: research-based evaluation of D2C Logistics

26 Dec 2026. This document covers how our platform takes in courier scans, decides what is true, and acts on it. It evaluates the code as it is today, compares it with 37 papers (all 20 from today's third Consensus export and all 17 new ones from the second), and sets out what we change and why. The build order is in [build-plan-26-29-dec.md](build-plan-26-29-dec.md) §4 K and §6.

**How to read it**
- **Research says** marks what a paper reports.
- **We recommend** marks our own design choice.
- Numbers such as weights and thresholds that no paper gives are starting values, to be tuned from our own data.
- A paper we could only read in abstract is used only for what its abstract says. §2 states how much of each paper was read.
- Every statement about our code names the file and function. Nothing here assumes a feature exists unless it is in the code.

---

## 1. Overall evaluation

**Verdict:** The platform reacts to courier events correctly on the happy path. It is not yet safe on the unhappy paths the research and our own courier chat describe: duplicate deliveries of the same scan, scans that arrive late or out of order, two sources disagreeing, and actions that move money while the facts are still in doubt. All four are fixable in the existing NestJS + Prisma + Postgres design without new infrastructure.

**What is already right**
- **A single place decides shipment state.** Both the courier webhook (`POST couriers/:code/webhook` → `InboundService.scans` → `TrackingService.push`) and the courier pull (`TrackingService.sync`) end in the same `apply()`.
- **Contradictions are detected and held.** `tracking/truth.ts statusConflict` checks three cases: delivered and also returned, delivered after a return started, and moving after delivery. Any of them sets the order to NEEDS_ATTENTION, stops the customer message and raises a case.
- **Booking is idempotent.** `Shipment.idempotencyKey @unique` and `@@unique([courierCode, awb])` mean a retried booking never creates a second shipment row.
- **Notifications dedupe.** `Notification.dedupeKey @unique` means the same alert is never sent twice.
- **Approvals are claimed before they run.** `agent.service.ts` moves an AgentApproval from PENDING to RUNNING with `updateMany`, so two people can't run the same approval. This is the claim fence that Andreakis 2026 calls for.
- **Incident causes use plain rules.** `incidents/rank.ts` scores the cause with plain rules and shows the evidence and a confidence (HIGH, MEDIUM, NOT_SURE). The AI only words the explanation.
- **The AI never writes on its own for intents.** `agent/llm.ts` only names the intent; the code acts with the same checks as a button.
- **Courier text is read by meaning, with a safe failure** (26 Dec work). Unreadable scans open a case instead of being guessed.

**What is weak or missing** (detail and evidence in §4)
- No raw courier message and no source on each event.
- Duplicate scans are caught only in memory.
- Late scans are thrown away.
- The shipment status is whatever the last scan said, even when the scans conflict.
- Money state (the COD advance) changes on a held order.
- Webhooks are checked with a fixed token only, with no signature or replay window.
- Courier time is read in the server's time zone.
- There is no per-courier lag or reliability measure, no confidence on a status change, and no nightly reconciliation.
- The bridge outbox is marked SENT before WhatsApp has accepted the message.

**Maturity by area**

| Area | Today | After §4 K |
|---|---|---|
| A. Reconciliation: duplicates, late, missing and contradictory events; ordering; who decides | 2 of 5: conflicts detected, but late events lost and state can move backwards | 4 of 5 |
| B. Provenance and reliability: source, timestamps, history, audit, authenticity | 1 of 5: only `receivedAt` is stored | 4 of 5 |
| C. Idempotency and dedupe | 2 of 5: booking and notifications safe; scans and outbox not | 5 of 5 |
| D. Time, confidence and escalation | 1 of 5: one time field trusted as given; no confidence | 4 of 5 |

(Scores are our own judgement, to make the gap visible. They are not from a paper.)

---

## 2. Papers and their contributions

How much was read is given on each entry: **Full** means the whole text, **Key parts** means the method and results sections, **Abstract** means only the abstract and the Consensus summary.

### 2.1 Idempotency, exactly-once and recovery

**Juluri & Nune 2023, "Semantic Idempotency for Exactly-Once Business Effects in At-Least-Once Distributed Messaging Systems"** (Full)
- **Problem:** at-least-once delivery means duplicates. How do you get each business effect exactly once?
- **Method:** conceptual framework and a literature synthesis.
- **Architecture:** a key registry between receiving a message and committing its effect: H(m) = apply if the key is new, else return the stored result. The registry must be unique, durable (the key is stored in the same transaction as the effect) and bounded (a retention window w of at least k × the longest resend gap).
- **Results:** P(duplicate | n) = 1 − (1 − q)ⁿ is above 50% after 4 resends at 15% ack loss. Its tables (content hash 99.8% duplicates caught, client id 99.4%, registry ~1 ms vs ~5 ms for two-phase commit) are, in the authors' words, approximations put together from other papers, not measurements.
- **Technology:** brokers, key stores, sagas, CRDTs.
- **Strengths:** a clear rule set we can test against.
- **Limits:** no experiment of its own.
- **Applies:** content-hash key for scans, stored in the same transaction as the status change; retention longer than any courier's resend window.
- **Unsuitable:** nothing; we only skip the broker and saga material because we have one database.

**Das 2026, "Order Systems That Do Not Lose Money: A Reference Design and Fault-Injection Evaluation of Consistency Patterns"** (Full)
- **Problem:** how orders, payments and refunds go wrong under retries, races and lost webhooks.
- **Method:** six failure types (F1–F6) with invariants (I1–I6), a naive design and a reference design, then fault injection.
- **Architecture:**
  - a state machine with an `order_transitions` audit table;
  - an idempotency key written with `INSERT … ON CONFLICT DO NOTHING RETURNING` inside the same transaction, with the request hash compared;
  - a conditional UPDATE for stock;
  - webhooks checked by HMAC with a constant-time compare, an inbox keyed by event id and monotone state;
  - an outbox claimed with `FOR UPDATE SKIP LOCKED`;
  - refunds behind a row lock, and a double-entry ledger `UNIQUE(ref, account)`;
  - a reconciliation job that turns differences into `recon:<ref>:<status>` events through the same handler.
- **Results:** the naive design gave 54% wrong final states, 452 duplicate captures and 9.5% of events lost. The reference design gave 0 violations, repaired 5% and 20% webhook loss, and ran at 2.7× latency (9.9 vs 3.7 ms).
- **Technology:** TypeScript + PostgreSQL, our exact stack.
- **Strengths:** concrete SQL patterns with measured results.
- **Limits:** a simulated workload, payments rather than courier scans.
- **Applies:** nearly all of it: inbox, unique key in the transaction, forward-only state with a transitions table, signed webhooks, outbox claims, reconciliation as events.
- **Unsuitable:** nothing.

**Andreakis 2026, "Machine-Checked Dual-Write Recovery from a Commit Log"** (Full)
- **Problem:** writing to our database and to an outside system (a courier, the WhatsApp bridge) can't be one transaction. How do we recover after a crash?
- **Method:** formal model and proofs, plus a practitioner guide.
- **Architecture:**
  - recovery from the sender's side alone is impossible; it needs the receiver's acceptance record;
  - a generation (arrival) fence for requests in flight and a claim fence for competing recoverers;
  - evidence must be kept for the whole recovery horizon;
  - the coordinates must rise in commit order (auto-increment ids can commit out of order).
  - It names three kinds of receiver: blind, queryable, and idempotency-key/fenced. A timeout has three outcomes: done, not done, unknown.
- **Results:** proofs, not benchmarks.
- **Strengths:** explains exactly why our audit findings #2 (orphan AWB) and #7 (outbox SENT on fetch) are real.
- **Limits:** theory-heavy; assumes a commit log.
- **Applies:** a booking timeout means asking the courier by our reference before booking again (the courier is a queryable receiver); the bridge outbox needs an acknowledgement and a generation number; keep dedupe evidence long enough.
- **Unsuitable:** nothing.

**Pandey 2026, "Mitigating Webhook Event Amplification in Multi-Tenant SaaS Integrations Using Delta-Validated Event Propagation"** (Full)
- **Problem:** one change produced 6.7–53 webhook notices (about 9–13× on average) with no dedupe token.
- **Method:** a production pipeline measured over 78 days.
- **Architecture:** four stages:
  1. drop stale (keep the latest per event id in a batch);
  2. collapse by partition key (tenant, client, event);
  3. check against the authoritative state;
  4. hash only the business fields, and pass the event on only if that hash changed.
- **Results:** volume −88%, volume cost −89%, total cost −68%.
- **Strengths:** real production data.
- **Limits:** one vendor (Microsoft Graph) and one company.
- **Applies:** collapse bursts of courier scans; send a customer message only when the status, expected date or attempt count changed.
- **Unsuitable:** nothing.

**Desai 2026, "Reliable Event-Driven Processing in Distributed Systems: Stage-Aware Retries, Idempotency, and Exactly-Once Semantics"** (Full)
- **Problem:** in asynchronous systems, a failure leaves you unsure which steps happened.
- **Method:** conceptual synthesis. The paper says it reports no measurements of its own.
- **Architecture:**
  - retry stages, usually 3, with the gap growing ×2 or more, kept off the main path;
  - a dead-letter store holding the source, position, time, failure reason and retry count;
  - idempotent replay, stage checkpoints and orchestration;
  - periodic reconciliation.
- **Results:** cites Kafka figures (about 50,000 messages a second at batch size 1 and about 400,000 at batch 50) from other sources.
- **Strengths:** a complete checklist.
- **Limits:** no evidence of its own; leans on Kafka.
- **Applies:** retry stages, dead letter with reason and replay, nightly reconciliation.
- **Unsuitable:** Kafka and stream engines at our volume (§12).

### 2.2 Provenance and verifiable history

**Pasquier et al. 2017, "Practical Whole-System Provenance Capture" (CamFlow, SoCC)** (Full)
- **Problem:** recording where data came from without a huge overhead.
- **Method:** a Linux security module that captures provenance in the kernel.
- **Architecture:** W3C PROV entities, activities and agents, with tailored capture to limit volume.
- **Results:** overhead measured per system call.
- **Strengths:** a standard vocabulary.
- **Limits:** works at operating-system level.
- **Applies:** the vocabulary. A courier message is an entity, our parse is an activity, the courier or a person is an agent. Capture at the moment of intake.
- **Unsuitable:** kernel capture.

**Srivastava 2026, "Building Trust in Autonomous Commerce: A Verifiable Global Event Timeline and AI-Ready Fraud Intelligence Layer"** (Key parts)
- **Problem:** parties dispute what happened and when.
- **Method:** a design with a benchmark.
- **Architecture:** event hash E = H(transaction id, event type, participant, timestamp, payload hash); fixed batches; a Merkle tree with 0x00 and 0x01 prefixes; anchoring.
- **Results:** 50,000 events hashed in 47 ms; checks 14.4× faster than a scan; proofs 320–512 bytes.
- **Strengths:** cheap and verifiable.
- **Limits:** the author's own benchmark.
- **Applies:** a hash chain per shipment and a daily root per brand, so an exported history can be shown not to have been changed (COD and delivered-after-RTO disputes).
- **Unsuitable:** blockchain anchoring. We are the only writer, and the courier is the other party, not a peer on a chain.

**Ramaki et al. 2026, "MultiChain Blockchain Data Provenance for Deterministic Stream Processing with Kafka Streams"** (Key parts)
- **Problem:** windows built on processing time give different answers on replay.
- **Method:** a weather-data case study.
- **Architecture:** event time, canonical JSON, a Merkle root per window, offsets anchored to MultiChain.
- **Strengths:** shows why ordering must use event time.
- **Limits:** one case study.
- **Applies:** order history by event time; canonical serialisation before hashing.
- **Unsuitable:** the blockchain.

**Lakshmikantha et al. 2026, "LineageSentinel"** (Abstract)
- Combines several signals to detect poisoned data in streaming pipelines.
- **Applies later:** once we train models on courier data, check the inputs.
- **Unsuitable now:** we have no trained model.

**Liu et al. 2026, "How to Effectively Trace Provenance on Windows Endpoint Detection & Response Telemetry"** (Abstract)
- Four heuristics cut the provenance graph by up to 98% against a baseline tracer.
- **Applies:** only the idea. On the drill-through screen, show first the scans that explain the current status.
- **Unsuitable:** the telemetry domain.

### 2.3 Ordering and clocks

**Lamport 1978, "Time, Clocks, and the Ordering of Events in a Distributed System"** (Known classic; ACM blocked the download)
- Happened-before; logical clocks give a total order consistent with causality; physical clocks need a bound on drift.
- **Applies:** a courier's timestamp is a claim from another clock, not an order. Our database is the one sequencer, so arrival order is exact for us but not for the courier's events.

**Haseeb et al. 2025, "Beyond Lamport, Towards Probabilistic Fair Ordering" (HotNets)** (Full)
- **Method:** learn each clock's offset distribution, then say "likely happened before" with probability p. The relation is intransitive.
- **Authors' own caveat:** when the time detail needed is much coarser than the clock error, simple ordering is enough.
- **Applies:** a simplified version. Per courier, the spread of (received − event) time tells us how far apart two scans must be before their timestamps can be trusted to order them.
- **Unsuitable:** the microsecond machinery.

**Haseeb et al. 2026, "Probabilistic Fair Ordering of Events" (arXiv 2602.09148)** (Abstract and method)
- The "Tommy" sequencer compares noisy timestamps with a statistical model of each clock's error, ranks events with a social-choice method (Smith sets), and outputs batches it can't order confidently.
- **Results:** fairer than a baseline in the style of Spanner's TrueTime.
- **Limits:** built for trading exchanges.
- **Applies:** the batch idea. Scans inside one uncertainty window are ordered by lifecycle step, not by clock.

**Ramabaja 2019, "The Bloom Clock"** (Abstract and introduction)
- A probabilistic partial order with no false negatives, for many nodes.
- **Unsuitable:** we have one sequencer.

**Zhou & Zhou 2025, "Chronolattice E: Temporal Lattice Extension of Lamport Clocks"** (Full)
- Theory only. The 62% and 15% claims in the export summary have no experiment behind them in the text.
- **Unsuitable**, and weak evidence. The Consensus summary overstated it.

### 2.4 Control tower, exception handling and oversight (from the second export)

**Pappula 2026, "A Practical Framework for Monitoring Large-Scale Data Pipelines and Recovering from Failures"** (Full)
- **Method:** six layers, with code.
  - Health rules check each item against its own baseline and alert only on a repeated breach, never inside a maintenance window.
  - Failures are grouped by dependency graph: the roots are failures with no failing source upstream.
  - Impact = criticality weight (100, 60, 20 or 5) + 3 × the number blocked, in four levels.
  - One notice per incident until its status changes.
  - Passing faults get 3 retries, 5 minutes apart; data and rule faults go to a person.
- **Results:** one deployment, before and after:
  - detection ~30 min → under 3 min;
  - recovery time −55%, manual effort −70%, duplicate alerts −65%;
  - SLA 92% → 98%.
  - A reference run turned 1,031 alerts into 299 incidents.
- **Limits:** one site, with no control group.
- **Applies:** per-courier health against its own baseline, grouping by cause, the impact score, tiered retry.

**Malik 2026, "Reducing Alert Fatigue in Cloud Operations"** (Abstract)
- Severity classification plus automation took critical alerts from 8–10 a day to about 1 a week and cut recovery time 80%.
- **Applies:** four levels; route by level.

**Puppala 2026, "Enterprise Process Control Tower for IT-Led Improvement"** (Full)
- A semantic layer turns status into business words with an action hint.
- A five-route classifier on 84,000 **synthetic** records: gradient boosting 0.883 macro-F1 vs rules 0.742.
- **Applies:** plain-language status with the next step. The model waits until we have labelled data.

**Odenike 2026, "AI-Powered Data Quality and Validation Systems for Industrial Operations"** (Full; conceptual)
- **Keep the source** record.
- **Rules:**
  - R1 range;
  - R2 duplicate (flag it, don't delete);
  - R3 completeness;
  - R4 cross-system agreement;
  - R5 timeliness.
- **Severity** by business impact.
- **Case life cycle:** New → Triaged → Under review → Resolved or Accepted → Closed.
- **Never quietly correct** a value.
- **AI tools** get least privilege and answer with the evidence first.
- **Applies:** almost directly to our scan rules and cases.

**George & Roshini 2026, "Human-in-the-Loop Intelligent Automation"** (Full; synthetic)

Results by review policy, on 10,000 synthetic decisions:

| Policy | Accuracy | High-impact errors |
|---|---|---|
| Automation only | 83.6% | 21.5% |
| Reviewing everything | little gain | — |
| Adaptive review of 37.1% of cases | 85.0% | 15.1% |
| Two-person control | 87.0% | 5.2% |

- Reviewers look at the case before seeing the model's answer.
- Every decision is logged with the model version, input, output, uncertainty, human action and time.
- Cases that were not escalated are audited at random.
- **Applies:** human-in-the-loop decisions on status and money (§8).

**Kao 2026, "Attention-Constrained Oversight for Agentic AI"** (Abstract)
- Approvals that arrive faster than people can judge reduce real control.
- Route by risk, reversibility, authority and the attention people have available.

**Zhu, Lu, Ding, Lee & Wang 2026, "Designing Meaningful Human Oversight in AI"** (Abstract)
- Make outputs easy to check and contest: structured reasons, confidence, the rule that applied, circuit breakers, appeal bundles.

**Zerilli, Bhatt & Weller 2022, "How Transparency Modulates Trust in Artificial Intelligence" (Patterns)** (Full)
- Errors cut trust more than successes rebuild it.
- Continuous performance feedback and confidence can do more than explanations.
- Keep people in the loop while they catch more machine errors than they add.

**Kostenko 2025, "Trust-by-Design in Proactive E-Commerce"** (Abstract)
- In a 12-month trial with 1,200 people, drafts, clear reasons and undo gave 72.5% vs 45.3% draft acceptance and 38% faster approvals.

### 2.5 India logistics (CSV 3)
- **Sahu et al. 2022**, freight traffic and logistics inefficiency in India (full text fetched; abstract and conclusions read). Road share is too high, carriers and receivers are fragmented, and B2C growth adds urban freight. We take from it that many small carriers will give us no API.
- **Chouhan et al. 2026**, AI in Indian logistics (abstract). The National Logistics Policy with AI is linked to 30.5% lower average transit time. It is policy-level and gives no method we can reuse.
- **Singh 2025**, last-mile challenges (abstract). AI routing, local hubs and partnerships.
- **Jain 2026**, GST and supply-chain visibility (title only). E-way bill context.
- **IJPREMS 2025**, last-mile efficiency (title only).

None of these five study carrier event data. We use them only for context in §9.

### 2.5b Failed deliveries and low-literacy design (the other 8 papers from the second export)

These don't deal with carrier events directly. They shape what the customer sees and which parcels get early attention, so they are written up in the same format.

**Lim et al. 2023, "Do It Right the First Time: Vehicle Routing with Home Delivery Attempt Predictors"** (Abstract only; the publisher's abstract was not in the lookup, so the Consensus summary is used)
- **Problem:** up to 20% of B2C deliveries fail on the first attempt.
- **Method:** add a predicted chance of finding the customer home to route planning.
- **Results:** about 10% fewer failed attempts, about $13 saved per route.
- **Limits:** a routing setting (one operator plans the routes). We don't route; the courier does.
- **Applies:** the prediction part. Score each parcel's chance of success and act before the courier goes out (plan A4, I5).
- **Unsuitable:** the route optimiser.

**KK 2026, "A Predict, Negotiate, and Incentivize Agent for Reducing Failed Last-Mile Deliveries"** (Full)
- **Problem:** risky deliveries fail because the window doesn't suit the customer.
- **Method:** a random forest on 5,000 synthetic rows scores 7 time windows.
- **Architecture:** the agent offers the best 3 windows, negotiates but never overrides the customer, and offers an incentive worth half the expected saved cost (₹150 in its example). It learns by area and hour.
- **Results:** 21 of 25 risky parcels moved to a better window; ₹300 spent against ₹600 saved.
- **Strengths:** a clear rule for the incentive cap.
- **Limits:** synthetic data and a tiny test.
- **Applies:** the evening-before offer of 3 windows, and the "half the expected saving" cap, lowered for us to at most ₹30 (plan I5).
- **Unsuitable:** its accuracy numbers.

**Pratama 2026, "Predictive Model for Last-Mile Delivery Failure Detection"** (Full abstract)
- **Problem:** predicting failures on real, heavily imbalanced data (5.6% fail).
- **Method:** a review of 22 studies, then XGBoost, random forest and a neural net on 100,000 real shipments from a national operator.
- **Results:** class-weighted random forest best: AUC-ROC 0.842, failure AUC-PR 0.499 (about 9× the base rate), balanced accuracy 0.756. Biggest friction factors: cash payment 0.196, regulated or stamp items 0.124–0.086, weekend 0.048, weight 0.041.
- **Strengths:** real data at scale.
- **Limits:** Indonesia, a postal operator; failure AUC-PR of 0.5 means many false alarms.
- **Applies:** COD as the top risk factor (plan I6 COD reminder, D4 risk score); class weighting when we train on our own data after 29 Dec.
- **Unsuitable:** using their model directly.

**Medhi et al. 2011, "Designing Mobile Interfaces for Novice and Low-Literacy Users" (ACM TOCHI)** (Abstract via the Consensus summary)
- **Problem:** text menus fail users who read little.
- **Method:** field comparisons of text, spoken and picture-based interfaces.
- **Results:** text-free and voice designs beat text menus; a live operator was the most accurate.
- **Applies:** icon plus listen button on customer screens (I1) and a "call me" option on every screen (I3).

**Thies 2017, SIGCHI Social Impact Award talk, "Designing for Low-Literate Users"** (Abstract via the Consensus summary)
- Low-literacy users avoid complex functions and use phones mainly for voice.
- **Applies:** voice first (I1, I3); one action per screen.
- **Limits:** a talk, not a study.

**Islam et al. 2023, "Designing User Interfaces for Illiterate and Semi-Literate Users: A Systematic Review"** (Full abstract)
- 45 studies from 527.
- 16 guidelines in five groups: text, interaction pattern, pictures, audio and video, and how information is arranged.
- **Applies:** the five groups are our checklist for every customer screen (I1, I2).
- **Limits:** calls for more field testing.

**Thakur & Chanana 2025, "Mapping Visual Affordance Frameworks for Designing Inclusive Smartphone Interfaces for Less-Literate Artisans"** (Full)
- **Method:** a cue framework built from 20 studies, then observation of 10 Maharashtra artisans using WhatsApp.
- **Results:** recognising icons works; multi-step tasks bring hesitation and drop-off; grey ticks and group admin labels were misread.
- **Rules:** strong emphasis, numbered steps and instant feedback for medium tasks; persistent step trackers and overlays for complex ones.
- **Limits:** 10 people in one state.
- **Applies:** step tracker on return, exchange, address change and reschedule (I2); one-tap links in WhatsApp messages instead of relying on ticks or menus (I4).

**Medhi & Thies 2015, "User Interface Design for Low-literate and Novice Users: Past, Present and Future" (Foundations and Trends in HCI)** (Abstract via the Consensus summary)
- A review of text-free, voice and video interfaces; voice phones are the reliable channel.
- **Applies:** I1. Hindi voice calls (IVR) after 29 Dec.

**Critical note on this group:** the low-literacy studies are mostly small field studies, and some are over ten years old, from before smartphones were common. We take the stable findings (pictures, voice, steps, a live person) and test them on our own customer screens: task completion and drop-off by step, in the plan's I section.

### 2.6 Where the papers' assumptions don't hold for us
- **Synthetic data:** George, Puppala and KK used synthetic data, so their accuracy numbers can't be carried over. We take their designs, not their numbers.
- **A different sender:** Das and Pandey assume a sender that resends faithfully. Couriers also **change** a past scan (a corrected location or a new remark) and re-send it as "new", so the fingerprint must leave out free-text remarks (§7 C1).
- **Time precision:** the Haseeb papers assume microsecond needs. Ours are minutes to hours, so their own caveat applies: a simple window is enough.
- **Blockchain:** Srivastava and Ramaki assume several writers who don't trust each other. We are one writer, so a hash chain is enough.
- **Infrastructure:** Desai assumes Kafka-scale volume. We have hundreds of orders a day (§12).
- **Labelled data:** Pappula's grouping assumes a known dependency graph. Ours has to be inferred from shared hub, PIN prefix and time window, so it will make mistakes. Grouping must therefore be a suggestion that a person can split.

---

## 3. Research-to-project mapping

| Research idea | Paper | Where in our code | Status |
|---|---|---|---|
| Inbox: store every incoming message before processing | Das 2026, Odenike 2026 | `inbound.controller.ts` webhook → `InboundService.scans`; nothing stored raw | Missing |
| Unique key stored with the effect | Juluri 2023, Das 2026 | `TrackingService.push`: `seen` Set in memory; `TrackingEvent` has no unique key | Missing |
| Forward-only state machine with a transitions table | Das 2026 | `apply()` sets `shipment.status = status` of the last fresh scan | Missing |
| Contradiction rules with severity | Odenike 2026 (R2, R4, R5) | `tracking/truth.ts statusConflict`, 3 rules | Partial |
| Keep the source, don't drop or overwrite | Odenike 2026 | `push()` and `sync()` drop scans with `occurredAt ≤ last` | Missing |
| Event-time ordering | Ramaki 2026, Lamport 1978 | events ordered by `occurredAt`; late ones dropped | Partial |
| Clock-uncertainty window | Haseeb 2025, 2026 | none | Missing |
| HMAC webhook with event-id inbox | Das 2026 | fixed `X-Courier-Token` compared with `same()` | Partial |
| Delta check before propagating | Pandey 2026 | customer message sent at certain statuses unless there is a conflict | Partial |
| Outbox claim plus acknowledgement | Andreakis 2026, Das 2026 | `room.service.ts:621` marks chat messages SENT when the bridge fetches them | Weak |
| Query before retrying a write after a timeout | Andreakis 2026 | booking: idempotency key on our side only (audit #2) | Partial |
| Reconciliation as events | Das 2026, Desai 2026 | `sync()` pulls active shipments, but keeps only newer scans | Partial |
| Hash-chained history | Srivastava 2026 | none | Missing |
| Group by root cause | Pappula 2026 | `incidents/*` for pickups and gateways only | Partial |
| Baseline health rules | Pappula 2026 | `NO_SCAN_48H`, `NOT_AT_HUB` fixed timers | Partial |
| Route by risk and reversibility; abstain; log | George 2026, Kao 2026, Zhu 2026 | AgentApproval for SWITCH_COURIER; Proof agent writes directly (`room.service.ts` → `pickups.postpone`) | Partial |
| Plain status with next step | Puppala 2026 | `scanStatusFromText` (26 Dec) reads; no action hint per status | Partial |

---

## 4. Gaps

Each gap has its evidence in the code (26 Dec working tree).

| # | Gap | Evidence | Effect |
|---|---|---|---|
| G1 | No raw message, no source, no courier code on events | `schema.prisma model TrackingEvent`: id, shipmentId, status, location, remark, occurredAt, receivedAt only | A COD or delivered-after-RTO dispute has no original to show |
| G2 | Duplicates caught only in memory | `tracking.service.ts push()`: `seen = new Set(status@time)`; no DB unique key | A webhook and the sync at the same time both insert |
| G3 | Same status and time at a different place is dropped as a duplicate | the `seen` key leaves out the location | A real second scan is lost |
| G4 | Late scans dropped | `push()` and `sync()` keep only `occurredAt > last.occurredAt` | A late NDR attempt never counts: wrong attempt count, wrong fake-attempt evidence |
| G5 | State is "last scan wins" | `apply()`: `shipment.update({ status })` even when `conflict` is set | The shipment moves backwards; screens and reports show a wrong status |
| G6 | Money moves on a held order | `apply()`: `settleAdvance(status)` runs before and regardless of the conflict check | The COD advance is marked ADJUSTED or FORFEITED on contradicting scans |
| G7 | Webhook authenticity is a fixed token | `inbound.controller.ts`: `X-Courier-Token` vs `COURIER_WEBHOOK_TOKEN_<CODE>`; no signature, timestamp or event id | A captured request can be replayed at any time |
| G8 | Unknown AWB goes to the home brand | `inbound.service.ts scans()`: `owner.get(s.awb) ?? home` | One brand's scan can open cases under another brand (audit #4) |
| G9 | Courier time read in the server's zone | `delhivery.adapter.ts track()`: `new Date(d.ScanDateTime)` with no zone; webhook `at: z.coerce.date()` | Right only because the Dockerfile sets `ENV TZ=Asia/Kolkata`; a host without it shifts every scan 5½ h |
| G10 | Courier detail dropped | `delhivery.adapter.ts`: StatusCode and coordinates not kept | Cannot use status codes for reasons, or locations for fake-attempt checks |
| G11 | One AWB per call, all events loaded | `sync()`: `track(awb)` per shipment; `events` fully loaded | Slower at hundreds of active shipments (audit #12) |
| G12 | No lag, reliability or confidence | none in schema or services | Every source is trusted equally |
| G13 | Outbox marked SENT on fetch | `room.service.ts:621` `updateMany … outbox: 'SENT'` when the bridge pulls | A bridge crash after the fetch loses the message silently (audit #7) |
| G14 | No nightly reconciliation | `sync()` runs on the job timer and keeps only newer scans | A webhook lost at the courier's end is never repaired if the pull also misses it |
| G15 | Alerts per parcel, not per cause, for scans | `issue-rules.ts`, `RedFlag` one per shipment | 40 parcels stuck at one hub give 40 cases |
| G16 | Two severity levels | `enum FlagSeverity { WARNING CRITICAL }` | Money, promise and volume don't set the order of work |
| G17 | Jobs locked in memory | `jobs.service.ts:40 private running = false` | Two app instances run the sync twice at once, which makes G2 worse (audit #10) |
| G18 | Agent writes outside a tool | `room.service.ts` Proof agent → `pickups.postpone` and red-flag updates | A wrong photo reading can change a pickup with no person seeing it |

---

## 5. Architecture improvements

### Before

```
Courier webhook ──token──► InboundService.scans ──(home brand fallback)──► TrackingService.push ─┐
Courier pull (1 AWB/call) ──────────────────────────────────────────────► TrackingService.sync ─┤
                                                                                                ▼
                                          keep only scans newer than last; in-memory dedupe
                                                                                                ▼
                                          apply(): createMany events → statusConflict →
                                          shipment.status = last scan; COD advance settled;
                                          order status; customer message unless conflict
```

### After

```mermaid
flowchart LR
  W[Courier webhook<br/>HMAC + timestamp] --> R[(CarrierEventRaw<br/>payload, hash, source,<br/>receivedAt, signature)]
  P[Courier pull<br/>batched AWBs] --> R
  C[Chat reading / manual entry] --> R
  N[Nightly reconciliation] --> R
  R --> Q[Parse + normalise<br/>status code, IST time, place]
  Q --> F{Fingerprint<br/>unique?}
  F -- duplicate --> D[count duplicate<br/>on raw row]
  F -- new --> T[(TrackingEvent<br/>+ source, rawId, lag,<br/>fingerprint, prevHash)]
  T --> S[Fold history<br/>event time + lifecycle rank<br/>forward-only]
  S --> X[Contradiction rules]
  X --> K[Confidence score]
  K --> E{Consequence?}
  E -- status only, high --> A[Apply + transition row]
  E -- medium --> M[Apply silently + case]
  E -- low or money --> H[Hold for a person]
  A --> O[(Outbox<br/>claim, ack, dead letter)]
  O --> B[WhatsApp bridge / customer]
```

**What changes and why**
1. **One door for every source** (webhook, pull, chat, manual, reconciliation) into a raw store. This follows Das 2026 (inbox), Odenike 2026 (keep the source) and Pasquier 2017 (capture provenance at intake).
2. **Dedupe in the database,** in the same transaction as the effect (Juluri 2023, Das 2026).
3. **State derived from the whole ordered history,** not from the last arrival (Ramaki 2026, Das 2026).
4. **Decisions weighted by evidence and by what they change.** Escalation by consequence (George 2026, Kao 2026) is our design built on their routing ideas.
5. **Outbox that knows the difference between sent and lost** (Andreakis 2026).

**Alternatives considered**

| Decision | Option 1 (chosen) | Option 2 | Option 3 |
|---|---|---|---|
| Where to dedupe | Unique fingerprint in Postgres, insert-or-skip in the transaction | Redis set with a time-to-live: fast, but a second store, and evidence expires (Andreakis 2026 warns of exactly this) | In-memory per instance (today): misses cross-instance races |
| How to order | Event time + lifecycle rank inside a per-courier lag window | Arrival order: simple, wrong for late scans | Full probabilistic sequencer (Haseeb 2026): accurate, far beyond our needs |
| Serialising per shipment | `SELECT … FOR UPDATE` on the shipment row inside the transaction | Optimistic `version` column with retry: no lock wait, but retries under bursts | Postgres advisory lock per shipment: works, but is held outside normal row semantics |
| Pipeline | Postgres tables + one job runner | Kafka or another queue: built for 100× our volume, with extra running cost | Serverless functions per event: hard to keep order |

We choose `FOR UPDATE` because a shipment gets a few scans a day, so contention is negligible. It also makes the hash chain's order match commit order, which Andreakis 2026 requires.

---

## 6. Reconciliation algorithms (area A)

Every improvement in §6–§8 has the same nine points: problem, papers, solution, why better, algorithm, schema, API, impact, complexity and trade-offs.

### A1. Forward-only state from ordered history
- **Problem:** gaps G4 and G5. Late scans are lost, and the last arrival sets the state, even backwards.
- **Papers:** Das 2026 (monotone state and an `order_transitions` audit table); Ramaki 2026 (order by event time, not processing time); Lamport 1978 (a remote clock's time is a claim).
- **Solution (we recommend):** store every scan. Sort by `(occurredAt, rank)`. Fold the history through allowed transitions. A terminal state changes only through a conflict rule and a person.
- **Why better:** a late scan corrects the timeline and the attempt count without moving the state backwards, and every state change has a row that explains it.
- **Algorithm:**

```text
RANK = { BOOKED:0, PICKUP_SCHEDULED:1, PICKED_UP:2, IN_TRANSIT:3,
         OUT_FOR_DELIVERY:4, NDR:4, RTO_INITIATED:5, DELIVERED:6, RTO_DELIVERED:7 }
TERMINAL = { DELIVERED, RTO_DELIVERED, CANCELLED }
ALLOWED(from, to) =
     RANK[to] > RANK[from]
  or (from = NDR and to = OUT_FOR_DELIVERY)            # reattempt loop
  or (from = OUT_FOR_DELIVERY and to = NDR)

fold(history):
  state = BOOKED; attempts = 0
  for e in sort(history, by (occurredAt, RANK[e.status])):
    if e.status = NDR: attempts += 1
    if state in TERMINAL: continue                     # later scans are evidence, not state
    if state = RTO_INITIATED and e.status in {IN_TRANSIT, OUT_FOR_DELIVERY, NDR}: continue   # return leg
    if ALLOWED(state, e.status): state = e.status
  return state, attempts
```

- **Schema:** new `ShipmentTransition(id, shipmentId, from, to, eventId, confidence, decision, actor, at)`.
- **API:** `GET /shipments/:id/timeline` gains `transitions[]` and an `attempts` count. Nothing else changes for callers.
- **Impact:** zero status reversals, complete attempt counts, and fake-attempt checks (plan A1) that see every attempt.
- **Complexity and trade-offs:** about 150 lines plus tests. The fold reads the last 50 events per shipment. A delivered parcel that later "moves" stays DELIVERED on screen; the conflict rule still raises the case.

### A2. Contradiction rules with a level
- **Problem:** G5 and G16. Only 3 contradiction rules, and two levels of severity.
- **Papers:** Odenike 2026 (R1 range, R2 duplicate, R4 cross-system, R5 timeliness; severity by business impact); Pappula 2026 (impact-weighted levels).
- **Solution:** add these rules, each with a level P1–P4:
  - duplicate (R2): counted, no case;
  - impossible order, e.g. delivered before picked up (R1): P2;
  - place jump between states faster than the service allows: P3;
  - event time more than 10 minutes in the future or over 30 days old (R5): P3;
  - courier says delivered but the customer taps "not received" (R4): P1 for COD, P2 for prepaid;
  - COD collected ≠ COD remitted (R4, built in COD reconciliation): P1.
- **Why better:** each class of courier data fault is named, counted per courier (B3) and routed by what it puts at risk.
- **Algorithm:** pure functions `rule(history, order, signals) → Conflict | null`, run in a fixed order. The first P1 wins for the case title; all hits are listed in the evidence.
- **Schema:** `Conflict` type gains `code` and `level`. `RedFlag.severity` moves to P1–P4 (migration maps CRITICAL → P1 and WARNING → P3).
- **API:** case lists accept `?level=P1`; the timeline shows rule hits per event.
- **Impact:** more true holds and fewer silent errors. Grouping by cause (plan H1) keeps the case count down.
- **Complexity and trade-offs:** about 120 lines, with unit tests per rule. The place-jump rule starts at state level until we have a city table, so it misses jumps within a state.

### A3. Nightly reconciliation through the same path
- **Problem:** G14. A webhook lost at the courier's end is repaired only if a later pull happens to bring a newer scan.
- **Papers:** Das 2026 (reconciliation produces `recon:` events through the same handler; repaired 5% and 20% webhook loss in fault injection); Desai 2026 (periodic reconciliation as the last layer).
- **Solution:** at 02:00 IST, for every non-terminal shipment, pull the courier's full history in batches. Each scan goes through normal ingest with `source = RECON`. The fingerprint makes known scans a no-op.
- **Why better:** one code path, so there is no second set of rules to drift out of step, and gaps close within a day.
- **Algorithm:**

```text
for batch in chunks(activeShipments(courier), BATCH):
  payload = adapter.track(batch.awbs)            # retries: 3 × 5 min, then health alert
  ingest(source=RECON, courier, payload)         # same path as webhooks
record ReconRun(courier, checked, added, failed, startedAt, endedAt)
```

- **Schema:** `EventSource` gains RECON. New `ReconRun(id, courierCode, checked, added, failed, startedAt, endedAt)` for the KPI page.
- **API:** `POST /admin/reconcile?courier=` runs it by hand. `GET /reports/reconciliation` lists runs.
- **Impact:** missing scans found within 24 h. The "added" count per night measures how reliable each courier's push is.
- **Complexity and trade-offs:** about 80 lines on top of the batched adapter. It costs one API call per batch per night. It cannot repair a scan the courier never recorded.

### A4. Who decides: automatic vs person
- **Problem:** G6. Every fresh scan is applied, and money follows it.
- **Papers:** George 2026 (adaptive review and two-person control cut high-impact errors from 21.5% to 15.1% to 5.2%, on synthetic data); Kao 2026 (route by risk, reversibility and attention); Zerilli 2022 (show confidence and a track record).
- **Solution:** decide by confidence (D3) and by consequence (D4):

| Change | Confidence ≥ 0.85, no conflict | 0.60–0.85 | < 0.60 or conflict |
|---|---|---|---|
| Status only (timeline, ETA) | Apply, notify the customer | Apply, no customer message, P3 case | Hold the status, P2 case |
| Customer-visible promise (delivered, failed attempt) | Apply, notify | Apply; notify after a second source or 2 h | Hold, P2 case |
| Money (COD advance, RTO charge, refund case, courier claim) | Apply only at ≥ 0.90 and no conflict | Person | Person; two people above ₹5,000 |

- **Why better:** the facts we are sure of move at once, and the doubtful ones go to a person. Money never moves on a contradiction.
- **Algorithm:**

```text
decide(change, c, conflicts):
  kind = MONEY if change touches advance/charge/refund/claim
         else PROMISE if change.to in {DELIVERED, NDR, RTO_DELIVERED} else STATUS
  if conflicts:                        return HOLD
  if kind = MONEY:   return c >= 0.90 ? APPLY : PERSON
  if c >= 0.85:      return APPLY
  if c >= 0.60:      return kind = PROMISE ? APPLY_DELAYED_NOTICE : APPLY_SILENT
  return HOLD
```

- **Schema:** `ShipmentTransition.decision` (APPLIED, APPLIED_SILENT, HELD, PERSON). `AgentApproval` is reused for PERSON decisions, with `kind = MONEY_CHANGE` and the evidence bundle.
- **API:** `POST /approvals/:id/approve|reject` (exists); the card shows confidence, sources and rule hits.
- **Impact:** zero money changes on held orders.
- **Complexity and trade-offs:** about 100 lines. People see more holds in the first weeks until D3 is tuned; the attention budget and grouping (plan J3, H1) keep that bounded.

---

## 7. Provenance and idempotency (areas B and C)

### B1. Raw message store
- **Problem:** G1. We keep no original courier message and no source, so disputes have nothing to show.
- **Papers:** Das 2026 (inbox before processing); Odenike 2026 (keep the source; flag, don't overwrite); Pasquier 2017 (capture provenance at the moment of intake).
- **Solution:** write every incoming message (webhook, pull, reconciliation, chat reading, manual entry) to `CarrierEventRaw` before parsing it. One row per unique payload; repeats increase `seenCount`.
- **Why better:** every scan can be traced to the bytes the courier sent and the channel it came through. A parse bug can be fixed and the raw rows replayed.
- **Algorithm:**

```sql
INSERT INTO "CarrierEventRaw" ("courierCode", source, payload, "payloadHash", "signatureOk", "externalId")
VALUES ($1, $2, $3, sha256(canonical_json($3)), $4, $5)
ON CONFLICT ("courierCode", "payloadHash") DO UPDATE SET "seenCount" = "CarrierEventRaw"."seenCount" + 1
RETURNING id, (xmax = 0) AS inserted;          -- inserted=false → duplicate delivery, parse skipped
```

- **Schema:**

```prisma
model CarrierEventRaw {
  id           String      @id @default(cuid())
  brandId      String?                // set after AWB lookup; never the home brand by default
  courierCode  String
  source       EventSource
  externalId   String?                // courier's event id, if sent
  payload      Json
  payloadHash  String                 // sha256 of canonical JSON
  signatureOk  Boolean?
  receivedAt   DateTime    @default(now())
  seenCount    Int         @default(1)
  error        String?                // parse failure (dead letter)
  replayedAt   DateTime?
  @@unique([courierCode, payloadHash])
  @@index([courierCode, receivedAt])
}
```

- **API:** `GET /admin/raw-events?courier=&error=true` (dead-letter list) and `POST /admin/raw-events/:id/replay`.
- **Impact:** 100% of scans traceable; disputes answered with the original message.
- **Complexity and trade-offs:** about 120 lines. Storage is about 10 MB a day at our volume (§12). Raw rows are dropped after 180 days; the provenance on the event rows stays.

### B2. Provenance on each event and a hash chain
- **Problem:** G1. There is also no way to prove a history was not edited afterwards.
- **Papers:** Srivastava 2026 (event hash over its key fields and payload hash; batch roots; 50,000 events hashed in 47 ms); Ramaki 2026 (canonical JSON before hashing); Pasquier 2017 (PROV entity, activity, agent).
- **Solution:** each `TrackingEvent` gets `courierCode, source, rawId, statusCode, lat, lng, lagMs, fingerprint, prevHash, hash`. A daily root per brand goes into `EventDayRoot`.
- **Why better:** an exported timeline can be checked by anyone holding the hashes, and each event says which message produced it (entity), which parse made it (activity) and who sent it (agent).
- **Algorithm:**

```text
inside the per-shipment transaction (row locked):
  prev = last event of this shipment by insertion
  hash = sha256(prev.hash ‖ fingerprint ‖ occurredAtISO ‖ source ‖ raw.payloadHash)
nightly: root(brand, day) = sha256(concat(sorted last hash of each shipment touched that day))
verify(shipment): recompute the chain from the first event; any break names the first bad row
```

- **Schema:** the `TrackingEvent` fields above, plus `EventDayRoot(brandId, day, root)`.
- **API:** `GET /shipments/:id/evidence` returns the timeline, raw messages, the chain and that day's root, as JSON or PDF.
- **Impact:** dispute packs for COD shortfalls, delivered-after-RTO and fake attempts (plan E3) that a courier can't wave away.
- **Complexity and trade-offs:** about 90 lines. It must be written in commit order, which the row lock gives (Andreakis 2026). It proves we didn't change our record, not that the courier told the truth.

### B3. Source reliability per courier
- **Problem:** G12. Every courier's data is trusted the same, however messy it is.
- **Papers:** Pappula 2026 (rule health measured against each item's own baseline); Odenike 2026 (quality metrics per source); Lakshmikantha 2026 (source trust as one signal of a risk score, abstract).
- **Solution:** a weekly quality row per courier. Its factor q lowers confidence for messy sources, and the same numbers appear on the courier scorecard.
- **Why better:** confidence reflects what each courier actually sends, and couriers with bad data are visible in numbers we can take to them.
- **Algorithm:**

```text
weekly per courier, over events received that week:
  lateRate          = late events / events            # lag > 3 × p95 of previous 4 weeks
  duplicateRate     = Σ(seenCount − 1) / raw rows
  contradictionRate = events with a rule hit / events
  unreadableRate    = unread-scan cases / raw rows
  p50LagMin, p95LagMin = percentiles of lagMs / 60000
  q = 1 − min(0.20, contradictionRate + unreadableRate)
```

- **Schema:** `CourierDataQuality(courierCode, week, lateRate, duplicateRate, contradictionRate, unreadableRate, p50LagMin, p95LagMin, q)` with `@@id([courierCode, week])`.
- **API:** `GET /reports/courier-data-quality?weeks=8`, shown on the KPI page and the courier scorecard.
- **Impact:** a measured reason for holds per courier, and evidence for contract talks (plan E3).
- **Complexity and trade-offs:** about 70 lines and one weekly job. New couriers have no history, so q starts at 0.9 until there are 4 weeks of data.

### C1. Scan fingerprint stored with the effect
- **Problem:** G2 and G3. Duplicates are caught only in memory, and the key ignores the place.
- **Papers:** Juluri 2023 (content-hash key stored in the same transaction as the effect); Das 2026 (`ON CONFLICT DO NOTHING RETURNING` in the transaction); Pandey 2026 (collapse by a business key).
- **Solution:** a fingerprint on each normalised scan, unique in the database, written in the same transaction as the state change.
- **Why better:** a race between the webhook and the pull, or between two app instances, can't insert twice. A different place in the same minute is a different scan.
- **Algorithm:**

```text
fingerprint = sha256( courierCode | awb | (statusCode ?? normalisedStatus)
                    | floorToMinute(occurredAtUTC) | normalise(location) )
# the remark is left out: couriers re-send a scan with an edited remark (§2.6)
# if the courier sends its own scan id: fingerprint = sha256(courierCode | externalId)
```

```sql
INSERT INTO "TrackingEvent" (..., fingerprint) VALUES (...)
ON CONFLICT (fingerprint) DO NOTHING
RETURNING id;   -- no row: duplicate → stop; the raw row's seenCount already counted it
```

- **Schema:** `TrackingEvent.fingerprint String @unique`, back-filled for existing rows (§11).
- **API:** none; `push` responses report `duplicates: n` per AWB.
- **Impact:** zero duplicate event rows under concurrent webhook and pull.
- **Complexity and trade-offs:** about 60 lines. Two true scans with the same status, minute and place merge, which is harmless. Normalising place names wrongly could split a duplicate, so the normaliser is kept simple (lower case, trimmed, spaces collapsed).

### C2. Signed webhooks with an event inbox
- **Problem:** G7 and G8. A fixed token only, no replay window, and unknown AWBs fall back to the home brand.
- **Papers:** Das 2026 (HMAC with a constant-time compare and an inbox keyed by event id).
- **Solution:**
  - An HMAC over the raw body, with a timestamp and a 5-minute window.
  - The event id, or the payload hash, is deduped through B1's unique key.
  - The brand comes only from the AWB lookup.
  - Couriers that can only send a fixed token stay accepted as `WEBHOOK_TOKEN`, at lower confidence.
- **Why better:** a captured request can't be replayed later, a forged body fails the signature, and one brand's scans can't land in another brand.
- **Algorithm:**

```text
header X-Signature: t=<unix>,v1=<hex>
reject if |now − t| > 300 s
expected = hmac_sha256(secret[courier], t + "." + rawBody)
reject unless timingSafeEqual(expected, v1)
raw = B1 insert (source = WEBHOOK_SIGNED, externalId = body.eventId)
for scan: brand = shipment(courier, awb).brandId
          if none: keep raw with brandId = null, case for the platform admin (never the home brand)
```

- **Schema:** none beyond B1. Per-courier secrets stay in environment settings (`COURIER_WEBHOOK_SECRET_<CODE>`), never in the repo.
- **API:** same path, `POST /couriers/:code/webhook`. NestJS keeps the raw body for this route (`rawBody: true`). Responses: 401 bad signature, 409 outside the window, 200 with counts.
- **Impact:** replay and the cross-brand leak are closed (audit #4, #22).
- **Complexity and trade-offs:** about 80 lines. Each courier must agree to sign; until then the token path works at confidence 0.85 instead of 0.95.

### C3. Outbox with claim, acknowledgement and dead letter
- **Problem:** G13. Messages are marked SENT when the bridge fetches them, and two fetches at once can take the same rows.
- **Papers:** Andreakis 2026 (the receiver's acceptance record; generation fence); Das 2026 (`FOR UPDATE SKIP LOCKED` claims); Desai 2026 (retry stages, dead letter with the reason, idempotent replay).
- **Solution:** claim with a generation number, mark SENT only on the bridge's acknowledgement, return timed-out claims to the queue, and dead-letter after 3 tries.
- **Why better:** a crash between fetch and send no longer loses a message, two bridges can't send the same row, and a stale bridge can't acknowledge a newer claim.
- **Algorithm:**

```sql
-- claim
UPDATE "ChatMessage" SET outbox='CLAIMED', generation=generation+1, "claimedAt"=now()
WHERE id IN (SELECT id FROM "ChatMessage" WHERE outbox='PENDING' AND "brandId"=$1
             ORDER BY "sentAt" LIMIT 20 FOR UPDATE SKIP LOCKED)
RETURNING id, generation, "brandId", ...;
-- acknowledge
UPDATE "ChatMessage" SET outbox='SENT', "ackId"=$3
WHERE id=$1 AND generation=$2 AND outbox='CLAIMED';
-- sweeper, every minute
UPDATE "ChatMessage" SET outbox = CASE WHEN attempts >= 3 THEN 'DEAD' ELSE 'PENDING' END,
       attempts = attempts + 1
WHERE outbox='CLAIMED' AND "claimedAt" < now() - interval '5 minutes';
```

- **Schema:** `ChatMessage` gains `generation Int @default(0)`, `claimedAt DateTime?`, `ackId String?`, `attempts Int @default(0)` and `deadReason String?`. Outbox values: PENDING, CLAIMED, SENT, DEAD, PANEL.
- **API:** the bridge fetch returns `brandId` and `generation` (audit #8). New `POST /bridge/ack` with `[{id, generation, waId}]`, and `POST /admin/outbox/:id/replay` for dead rows.
- **Impact:** zero messages lost or doubled; stuck rows visible on the health screen.
- **Complexity and trade-offs:** about 100 lines, plus a small bridge change to send acknowledgements. A message can still be sent twice if WhatsApp accepted it but the acknowledgement was lost. That is at-least-once on the last hop, which is acceptable for chat, and the generation check stops the bridge acting on a stale claim.

### C4. A booking timeout is "unknown": ask before rebooking
- **Problem:** audit #2. Booking again after a timeout can leave a second, live AWB at the courier.
- **Papers:** Andreakis 2026 (a timeout has three outcomes; a queryable receiver must be asked before retrying the write).
- **Solution:** on a timeout, mark the booking unknown, ask the courier by our order reference, and adopt or rebook accordingly. Any AWB found later with no shipment opens a case to cancel it.
- **Why better:** no orphan AWBs, no double manifest charge, and no courier picking up a parcel we think is unbooked.
- **Algorithm:**

```text
book(order):
  try   r = adapter.create(order, ref = order.idempotencyKey)       # timeout 20 s
  on timeout:
    mark shipment BOOKING_UNKNOWN
    found = adapter.findByRef(order.idempotencyKey)                  # where the courier supports it
    if found: adopt(found.awb)
    elif adapter.supportsRefLookup: rebook with the same key
    else: case P2 "Check the courier panel before rebooking"
nightly: courier manifests vs our shipments → AWBs with no shipment → cancel case
```

- **Schema:** a `BOOKING_UNKNOWN` value for the booking state on `Shipment` (a field, not a new shipment status, so tracking is untouched).
- **API:** `POST /shipments/:id/resolve-booking` for the person's choice when lookup isn't supported.
- **Impact:** zero orphan AWBs.
- **Complexity and trade-offs:** about 70 lines per adapter. It relies on each courier offering a lookup by reference. Where one doesn't, a person decides, which is slower but safe.

---

## 8. Timestamps, confidence and escalation (area D)

### D1. Two clocks, read explicitly
- **Problem:** G9. Courier times without a zone are read in the server's zone, which is correct only because the Docker image sets `TZ=Asia/Kolkata`.
- **Papers:** Lamport 1978 (keep a remote clock's claim apart from local order); Ramaki 2026 (event time and processing time are different fields with different uses).
- **Solution:** keep `occurredAt` (the courier's claim, read as +05:30 when no zone is given), `receivedAt` (our clock) and `lagMs` (the difference). The parser is one pure function used by every adapter and the webhook schema.
- **Why better:** times are right on any host, and the lag becomes data for D2 and B3.
- **Algorithm:**

```ts
const IST = '+05:30';
export const courierTime = (s: string) =>
  /[zZ]|[+-]\d\d:?\d\d$/.test(s) ? new Date(s) : new Date(s.replace(' ', 'T') + IST);
// lagMs = receivedAt − occurredAt (negative beyond 10 min → R5 "future time" rule)
```

- **Schema:** `TrackingEvent.lagMs Int?`; no change to the existing time fields.
- **API:** `PushScanSchema.at` becomes a string read with `courierTime()` instead of `z.coerce.date()`. A time that already has a zone works as before.
- **Impact:** removes a hidden dependency on deployment settings.
- **Complexity and trade-offs:** about 20 lines, plus the whole test suite run once with `TZ=UTC`. A courier sending times in another zone without saying so would be misread, so each adapter's tests pin a sample from that courier.

### D2. Per-courier lag window
- **Problem:** scans a few minutes apart may arrive in either order, and riders often upload at the end of the day. Clock time alone can't order them.
- **Papers:** Haseeb 2025 and 2026 (order only events the clocks can tell apart; batch the rest). Used in a simplified form, which their own caveat supports, because our precision need is minutes, not microseconds.
- **Solution:** keep the daily p50 and p95 of lag per courier. Scans closer together than that courier's window are ordered by lifecycle rank. A scan with lag above 3 × p95 is flagged late: it is kept, and its confidence is lowered.
- **Why better:** fewer false "moved backwards" readings, and late uploads are labelled instead of lost.
- **Algorithm:**

```text
w(courier) = clamp(p95LagMin(courier, last 14 days) − p50LagMin, 2 min, 30 min)
order(a, b):
  if |a.occurredAt − b.occurredAt| < w: compare RANK[a.status], RANK[b.status]
  else: compare occurredAt
late(e) = e.lagMs > 3 × p95Lag(courier)
```

- **Schema:** `TrackingEvent.late Boolean`. The daily percentiles are kept in `CourierLagDay(courierCode, day, p50LagMin, p95LagMin, n)` and rolled up weekly into B3.
- **API:** `GET /reports/courier-lag?days=14`, plus a "late" badge on timeline events.
- **Impact:** correct order for near-simultaneous scans, and a measured picture of each courier's delays.
- **Complexity and trade-offs:** about 60 lines and a daily job. The window mixes upload delay with clock skew, which is fine at minute precision. A courier whose lag changes suddenly (a hub outage) is caught by the health rule (plan H3).

### D3. Confidence score (our design, starting weights)
- **Problem:** G12. A signed webhook, an API pull, a chat message and a manual entry all count the same.
- **Papers:** source-weighted confidence and escalation by consequence come from the fifth Consensus answer, which builds on Odenike 2026 (quality by source) and George 2026 (routing by uncertainty). **No paper gives these weights.** They are starting values to tune from our own decisions.
- **Solution:** a score per status change from the source, the courier's data quality, agreement between independent sources, lag and rule hits.
- **Why better:** it gives the medium band that plain rules lack, so doubtful facts can be applied without telling the customer, rather than either trusted fully or blocked.
- **Algorithm:**

```text
base = { WEBHOOK_SIGNED: 0.95, API_PULL: 0.90, RECON: 0.90, WEBHOOK_TOKEN: 0.85,
         MANUAL_WITH_PROOF: 0.80, CHAT: 0.60, CUSTOMER: 0.50 }[source]
c = base × q(courier)                                    # B3, 0.8–1.0
if another independent source agrees within 24 h: c = min(0.99, c + 0.05)
if late(e):                                       c -= 0.10
if e.occurredAt > now + 10 min:                   c -= 0.30
if any contradiction rule fires for this change:  c -= 0.30
tuning (after 4 weeks): compare bands with what people decided on held cases;
  move a source's base by ±0.05 where its agreement with people is off by > 10 points
```

- **Schema:** `TrackingEvent.confidence Float?` and `ShipmentTransition.confidence Float?`. Weights live in a `ConfidenceWeights` settings row per platform, so tuning needs no code change.
- **API:** confidence appears on the timeline and approval cards. `GET /reports/confidence-calibration` shows people's agreement by band.
- **Impact:** fewer full holds than rules alone (to be measured on our data), and a clear gate for money decisions.
- **Complexity and trade-offs:** about 80 lines. Hand-set weights can be wrong at first, so the calibration report is built at the same time.
- **Alternatives:**
  - plain rules with no score: simpler, but no medium band;
  - a logistic regression on source, lag, courier and rule hits, once we have about 1,000 labelled decisions. It would replace the hand weights and stay explainable.

### D4. Escalation by consequence
- **Problem:** G6 and G18. Money moves on doubtful facts, and agent actions are treated alike whatever they change.
- **Papers:** George 2026 (modes by risk; two-person control had the fewest high-impact errors); Kao 2026 (risk, reversibility, authority, attention budget); Zhu 2026 (outputs a person can check and contest; circuit breakers); Zerilli 2022 (confidence and a track record help people stay alert).
- **Solution:** the table in §6 A4 for facts, and the same idea for agent actions (plan J2). Every hold creates a case with an evidence bundle: raw messages, sources, confidence and rules. Cases are grouped by cause and limited by each person's attention budget.
- **Why better:** a person's attention goes to what can lose money or harm a customer, and they get what they need to decide in one view.
- **Algorithm:**

```text
escalate(hold):
  level = MONEY ? P1 : PROMISE ? P2 : P3
  incident = groupByCause(hold) or new
  approver = next person with budget(hour) > 0 for that level
  if none: raise to the ops manager (never auto-approve)
  card = { evidence, confidence, rule, draft decision, undo }
  above ₹5,000 money: needs two different approvers
```

- **Schema:** `AgentApproval` gains `level`, `incidentId`, `evidence Json` and `secondApproverId String?`. New `ApprovalBudget(userId, hour, used)`.
- **API:** `GET /approvals?level=` (by budget), `POST /approvals/:id/approve` (records the second approver when needed), `POST /approvals/:id/appeal` (the courier-side appeal bundle).
- **Impact:** zero money changes without the right evidence or the right people; time per approval tracked.
- **Complexity and trade-offs:** about 150 lines across approvals and the control tower. Two-person approval slows large write-offs, on purpose. The budget can delay P3 items on busy days.

### Before and after, with three real situations

| Situation | Today | After |
|---|---|---|
| Delhivery webhook and the 15-minute pull bring the same "Out for delivery" at once | Both may insert; two rows | One row; the second is counted as a duplicate on the raw store |
| A rider's "Customer not available" attempt is uploaded 6 hours late, after a newer "In transit" | Dropped forever; attempt count 0 | Saved; attempt count 1; status unchanged; fake-attempt check runs |
| "Delivered" then a late "RTO delivered" scan | Order held, but the shipment shows RTO_DELIVERED and the COD advance is marked forfeited | Order held, the shipment stays DELIVERED, the advance unchanged, a P1 case with both raw messages |

---

## 9. India

| Carrier | What exists | Status for us |
|---|---|---|
| Delhivery | Public developer documentation; tracking by waybill (several waybills per call; confirm the limit in their docs), order creation, pickup; push on contract | Live (pull). Webhook path built; signing to be agreed |
| Blue Dart, DTDC, Xpressbees, Ekart, Shadowfax, Ecom Express, Amazon Shipping | APIs offered to contract customers; we have not seen their documentation | Demo adapters. Each needs its key, docs and test AWBs. Treat each field as unknown until then |
| India Post | Public tracking by article number on its website; business integrations are arranged with the department | No adapter. Scans by manual entry or reading the tracking page, at lower confidence |
| Regional transporters | Usually no API; updates by phone or WhatsApp | Chat reading and manual entry (source CHAT or MANUAL), lower weight, more holds |
| E-way bill (GST) | Government system for goods movement above the value limit; API for registered users and their providers | Built 24 Dec: the e-way bill number is required on parcels over ₹50,000 |
| ULIP (Unified Logistics Interface Platform) | Government platform that links logistics data sources such as vehicle records and FASTag, after registration | Not in scope by 29 Dec. Useful later for B2B truck lanes, not for parcels |
| FASTag | Toll-plaza passage records for trucks, reachable through ULIP | Same as ULIP |

The table separates what is publicly known from what we would have to build. Statements about other couriers' APIs are kept general, because we have not seen their documentation.

**India-specific handling in the design**
- **Manual and late scans:** these are common where hubs have weak connectivity and riders upload in batches. Hence keeping late scans (A1), the lag window (D2) and the "late" flag instead of dropping.
- **Mixed-language remarks:** "Cust not avail", "ghar pe nahi", "address galat". These are read by `scanStatusFromText` (26 Dec, 18 phrases). Unreadable remarks open a case, counted in B3.
- **Zone-less times:** the IST default (D1).
- **Inter-state and multimodal:** air and surface legs from the same courier (Blue Dart air vs surface in our chat) may report through different systems. The fingerprint includes the status code, so an air and a surface scan don't merge. The place-jump rule allows faster movement on air services.
- **Fragmented carriers** (Sahu 2022): many will never sign webhooks. The design does not depend on signatures; it lowers confidence instead.

---

## 10. Advanced features, ranked

Rank = value for our problems ÷ effort, given the data we have now.

| Rank | Feature | Value | Data needed | When | Alternatives considered |
|---|---|---|---|---|---|
| 1 | Exception management with grouping by cause and four levels | High: stops alert floods (Pappula: −65% duplicates) | None | 28 Dec (H1–H7) | Per-parcel cases (today); a full graph engine (overkill) |
| 2 | Human-in-the-loop routing by consequence | High: no money moves on doubt | None | 27–28 Dec (A4, D4, J) | Review everything (George: little gain); automate everything (21.5% high-impact errors, synthetic) |
| 3 | Reliability scoring per courier (data quality and lag) | High: feeds confidence and the scorecard | 1–2 weeks of events | 27–28 Dec (B3, D2) | Static weights only |
| 4 | Real-time visibility with a plain-language status and next step | High for ops and customers | None | 28 Dec (H4) | Raw courier text (today) |
| 5 | Provenance graph and hash chain | Medium-high: disputes, trust | None | 28 Dec (B2) | Raw store only; blockchain (unneeded) |
| 6 | Probabilistic reconciliation (confidence score) | Medium-high | Weights tuned after 4 weeks | 27 Dec start, tune later (D3) | Rules only; learned model later |
| 7 | Dispute resolution packs (COD, delivered-after-RTO, fake attempt) | Medium-high: recovers money | B1, B2 | 28 Dec (with E3) | Screenshots from chat (today) |
| 8 | Adaptive thresholds (alerts against own baseline) | Medium | 2 weeks | 28 Dec, tuned after (H3) | Fixed timers (today: 48 h) |
| 9 | Anomaly detection (lag spikes, contradiction bursts per hub) | Medium | 4 weeks | After 29 Dec | Simple baseline rules first (H3) |
| 10 | Delay prediction (ETA risk per courier and lane) | Medium | Months of deliveries | After 29 Dec | Spread of delivery days per lane (E1) as the first step |

---

## 11. Database, API and backend changes

### Schema (Prisma, new and changed)

```prisma
enum EventSource { WEBHOOK_SIGNED WEBHOOK_TOKEN API_PULL RECON CHAT MANUAL CUSTOMER }

model CarrierEventRaw { /* §7 B1 */ }

model TrackingEvent {
  id          String   @id @default(cuid())
  shipmentId  String
  shipment    Shipment @relation(fields: [shipmentId], references: [id])
  status      ShipmentStatus
  statusCode  String?            // courier's own code, e.g. Delhivery StatusCode
  location    String?
  lat         Float?
  lng         Float?
  remark      String?
  occurredAt  DateTime           // courier's claim, parsed as IST if no zone
  receivedAt  DateTime @default(now())
  lagMs       Int?
  courierCode String
  source      EventSource
  rawId       String?
  fingerprint String   @unique
  confidence  Float?
  late        Boolean  @default(false)
  duplicateOf String?            // only for rows found duplicated during the back-fill
  prevHash    String?
  hash        String?
  @@index([shipmentId, occurredAt])
}

model ShipmentTransition {
  id         String   @id @default(cuid())
  shipmentId String
  from       ShipmentStatus
  to         ShipmentStatus
  eventId    String?
  confidence Float?
  decision   String              // APPLIED | APPLIED_SILENT | HELD | PERSON
  actor      String              // system | user id
  at         DateTime @default(now())
  @@index([shipmentId, at])
}

model CourierDataQuality {
  courierCode String
  week        DateTime
  lateRate          Float
  duplicateRate     Float
  contradictionRate Float
  unreadableRate    Float
  p50LagMin         Float
  p95LagMin         Float
  @@id([courierCode, week])
}

model EventDayRoot {
  brandId String
  day     DateTime
  root    String
  @@id([brandId, day])
}

// ChatMessage: + generation Int @default(0), claimedAt DateTime?, ackId String?, attempts Int @default(0)
// enum FlagSeverity: P1 P2 P3 P4 (migration maps CRITICAL→P1, WARNING→P3)
// Shipment: + version Int @default(0) (optional, if the optimistic option is chosen later)
// Also new (detailed in §6–§8): ReconRun (A3), CourierLagDay (D2), CourierDataQuality.q (B3),
// ConfidenceWeights settings row (D3), ApprovalBudget and AgentApproval.level/incidentId/evidence/secondApproverId (D4),
// ChatMessage.deadReason (C3), Shipment booking state BOOKING_UNKNOWN (C4), CarrierEventRaw.replayedAt (B1)
```

**Migration of existing rows:**
- `fingerprint` is back-filled from the existing fields.
- `source = API_PULL` for old rows.
- `courierCode` is copied from the shipment.
- Duplicates found during the back-fill are kept: all but the first get `duplicateOf` set and their fingerprint suffixed `:dup:<id>`, so the unique key holds and nothing is deleted (Odenike: flag, don't delete). They are left out of the fold.

### API

| Change | Endpoint |
|---|---|
| Signed webhook (same path, raw body kept) | `POST /couriers/:code/webhook` |
| Bridge acknowledgement | `POST /bridge/ack` |
| Manual reconciliation run | `POST /admin/reconcile?courier=` |
| Timeline with sources, confidence, transitions, raw message link | `GET /shipments/:id/timeline` |
| Dispute export with the hash chain | `GET /shipments/:id/evidence` |
| Courier data quality | `GET /reports/courier-data-quality` |

### Backend services
- **`EventIngestService`** (new) is the single entry for every source:
  1. raw write;
  2. parse;
  3. fingerprint;
  4. a transaction per shipment with `FOR UPDATE`: insert-or-skip, fold, rules, confidence, decision, transition, hash, outbox.
- **`TrackingService.push/sync`** become thin callers of the ingest service. `apply()` moves into it. The customer-message logic stays and gains the delta check (Pandey 2026).
- **`DelhiveryAdapter.track`** takes an array of AWBs, keeps StatusCode and coordinates, and uses `courierTime()`.
- **`JobsService`** takes a Postgres advisory lock per job, so only one instance runs it (G17).
- **Proof agent:** writes through `AgentTools.postponePickup()` with its allow-list (G18).

---

## 12. Performance, reliability and scale

- **Volume:** 500 orders a day × about 10 scans each, counting duplicates = about 5,000 raw messages a day. Postgres handles this with headroom.
- **Write cost:** one extra insert (raw) and one transition row per real change. Das 2026 measured 3.7 → 9.9 ms for the full guarded path, acceptable for us.
- **Storage:**
  - raw messages at about 2 KB × 5,000 a day ≈ 10 MB a day, about 1.8 GB for 180 days;
  - events at about 0.5 KB.
  - Raw rows older than 180 days are dropped (fingerprints stay with the event rows, per Andreakis 2026's evidence-horizon rule).
- **Contention:** one row lock per shipment, held for a few milliseconds. Bursts for the same AWB queue behind each other, which is the point.
- **Pull efficiency:** batch AWBs per call, and load only the last 50 events per shipment for the fold. Older events are needed only for the timeline view.
- **Failure behaviour:**
  - a courier API down → 3 retries 5 minutes apart, then a P2 health alert for that courier (Pappula 2026);
  - a parse failure → raw row with `error`, shown in a dead-letter list with a replay button (Desai 2026);
  - the bridge down → the outbox keeps PENDING rows, and claims time out back to PENDING.
- **Tests that prove it:**
  - concurrent webhook and pull for the same scan → one row;
  - a 50-copy burst of one webhook → one row and one customer message;
  - the late-scan, reversal and money-on-hold cases;
  - the suite run with `TZ=UTC`;
  - a bridge crash after claim → message sent once after the timeout.

---

## 13. Prioritised roadmap

Matches the locked plan [build-plan-26-29-dec.md](build-plan-26-29-dec.md) §6.

| When | Items | Why first |
|---|---|---|
| 26 Dec | B1 raw store, C1 fingerprint, A1 forward-only state, the G6 money fix, C2 signed webhooks and brand from AWB, D1 IST parsing, the G17 job lock, C4 booking timeout | They stop data loss, wrong state and wrong money now |
| 27 Dec | D2 lag window, D3 confidence, A4/D4 escalation by consequence, A2 more rules, A3 nightly reconciliation, C3 outbox ack and dead letter, batched pull, the delta check | Build on the 26 Dec base |
| 28 Dec | B2 hash chain and evidence export, B3 courier data quality, control tower grouping and four levels, the agent tool allow-list | Visibility and trust on top of correct data |
| 29 Dec | Full run with bursts, late scans and a crash test | Proof before publishing |
| After 29 Dec | Tune weights from held cases; anomaly detection; delay prediction; learned confidence; ULIP/FASTag for truck lanes | Need weeks of our own data |

---

## 14. Metrics

| Metric | Definition | Target by 29 Dec | Source |
|---|---|---|---|
| Duplicate event rows | Events sharing a fingerprint | 0 | C1 |
| Late scans kept | Late-flagged events ÷ events | Counted (no loss) | A1, D2 |
| Status reversals | Transitions with RANK(to) < RANK(from), outside allowed loops | 0 | A1 |
| Money changes on held orders | Advance or charge changes while the order is NEEDS_ATTENTION without a person | 0 | D4 |
| Replayed webhooks accepted | Requests outside the 5-minute window or with a reused id | 0 | C2 |
| Cross-brand scans | Events whose brand ≠ the shipment's brand | 0 | C2 |
| Raw coverage | Events with a raw message ÷ events | 100% from 26 Dec | B1 |
| Lag p50 and p95 per courier | receivedAt − occurredAt | Shown per courier | D2 |
| Data quality per courier | Late, duplicate, contradiction and unreadable rates | Shown weekly | B3 |
| Hold rate and person agreement | Holds ÷ changes; % of holds where the person agreed with the hold | Tracked; used to tune D3 | A4, D3 |
| Reconciliation repairs | Events added by RECON per night | Tracked; falls as webhooks improve | A3 |
| Outbox stuck | Rows CLAIMED or PENDING > 1 h | 0 | C3 |
| Customer messages per delivered order | Sent ÷ delivered | Fewer than today, with no missed steps | Delta check |
| Cases per incident | Cases attached ÷ incidents | > 1 on busy days | Control tower |

---

## 15. Final architecture

```mermaid
flowchart TB
  subgraph Sources
    W[Courier webhooks]:::src
    P[Courier pull, batched]:::src
    R[Nightly reconciliation]:::src
    C[Chat reading]:::src
    M[Manual entry with proof]:::src
  end
  Sources --> I[EventIngestService<br/>raw store · parse · IST time · fingerprint]
  I --> TX[Per-shipment transaction FOR UPDATE<br/>insert-or-skip · fold forward-only · rules · confidence · hash chain · transition]
  TX --> D{Consequence}
  D -->|status, high| AP[Apply + delta-checked customer message]
  D -->|medium| SI[Apply silently + case]
  D -->|low / money| HO[Hold + evidence bundle]
  HO --> CT[Control tower<br/>grouped by cause · P1–P4 · attention budget]
  SI --> CT
  CT --> PE[Person decides · two people above ₹5,000]
  AP --> OB[Outbox · claim · ack · dead letter]
  PE --> OB
  OB --> BR[WhatsApp bridge / customer portal]
  TX --> Q[Courier data quality · lag stats]
  Q --> TX
  classDef src fill:#eef,stroke:#88a
```

**In one paragraph:**
1. Every courier fact enters by one door and is kept as it came, with its source.
2. It is stored once by its fingerprint, placed in the history by the time it happened, and allowed to move the shipment only forward.
3. It is checked against named rules and scored by how far its source and its courier can be trusted.
4. It acts automatically only when the fact is sure and the action is reversible. Anything that moves money, or rests on doubtful evidence, goes to a person with the evidence in front of them.
5. Every step leaves a record that can be shown to a courier, a customer or an auditor.

The design keeps the existing NestJS services, Prisma models and job runner. It adds tables and one ingest service; nothing is rewritten from scratch.
