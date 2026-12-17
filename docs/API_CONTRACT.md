# Shared API and schema contract

## Rules
- API Gateway HTTP API v2, Authorization: Bearer Cognito access token.
- All existing routes are owner only. Agent-specific access must be introduced explicitly in Phase 4. Never rely on frontend role checks alone.
- Return JSON with an error field on failure, standard 400/403/404/409/500 status codes.
- date = YYYY-MM-DD, slotStart = HH:MM Asia/Kolkata. UTC ISO timestamps for createdAt/updatedAt/serverTime.
- Concurrency: version starts at 1. Future mutations require expected version and increment atomically. A create writes Order + Slot booking + OrderEvent in one DynamoDB transaction.

## Phase 1 routes
| Method | Endpoint | Request | Success |
|---|---|---|---|
| POST | /orders | name, contact, address, lat, lng, date, slotStart; optional sample boolean | 201 order |
| POST | /orders/import | {csv: string, sample: boolean} | 200 {created,orderIds,errors} |
| GET | /orders?date=YYYY-MM-DD | - | 200 {items,counts:{total,delivered}} |
| GET | /orders/{id} | - | 200 order |

CSV header names exactly: name,contact,address,lat,lng,date,slotStart. Coordinates must be decimal numeric in appropriate bounds. Maximum 50 data rows. CSV validation rejects entire upload before writing; runtime failures can be partial.

## DynamoDB
- Orders: PK orderId string; GSI DateSlotIndex (date HASH, slotStart RANGE); fields name, contact, address, lat, lng, date, slotStart, status, riskScore, risk, riskReason (list of strings), failedAttempts, customerConfirmed, version, isSample, createdAt, updatedAt. Future fields: rescheduleTokenHash, tokenExpiry, agentId, incompleteAddress, rescheduledAt, forecastFetchedAt, forecastSource.
- Slots: PK date, SK slotStart, capacity, booked. Starter lazily provisions a slot at capacity 8. Define slot schedule explicitly for Phase 3 and recommend only eligible slots.
- OrderEvents: PK orderId, SK eventId, type, actor, deviceTime, serverTime. Phase 4 dedupe by condition on exactly this key and transaction with mutation. Generated create eventIds are UUIDs.
- Forecasts: PK locationCell, SK hour, visibilityM, source (live/simulated), ttl epoch seconds, fetchedAt. Phase 2 must specify cell rounding/hour format and override-versus-live retention.

Never rename existing keys or break existing payloads. Use separate idempotency state or outbox resources only after both teammates agree to schema and review IAM.

## Planned contract (proposals; confirm before implementation)
- POST /simulate (owner): {locationCell,hour,visibilityM,clear}; response {updatedOrders,...}. Validate range, require explicit simulated source.
- GET /reschedule/{id}?token=... and POST /reschedule/{id} (public only with verified expiring token): whitelist minimal public fields, no bearer required. Same-slot confirm is a distinct operation, no extra booking. Atomic new/old slot and version guard. Coordinates required for a changed address.
- GET /agent/orders?date=... (agent): assigned deliveries only; decide assignment strategy with teammate (e.g. owner assigns agentId by Cognito sub).
- POST /sync (agent): {events:[{eventId,orderId,expectedVersion,type,reason,deviceTime}]}; check assignment, deduplicate, process device order, conflicts explicit.
- POST /routes/plan (owner): {date,agentId,...}; outputs ordered stops, distanceKm, source, warnings. Preserve slots first, distinguish fallback.
- Implement notification publishing/consumption via durable outbox or order stream; dedupe / retries discussed in Phase 5.

## Coordination
Person 1 owns backend/src and template.yaml; Person 2 owns frontend/src and amplify.yml. Review contract together before changing route or schema. Person 2 mocks proposed responses until Person 1 delivers endpoints. Do not implement the same file in separate branches simultaneously.
