# Event seat booking

My solution to the Cookspace take-home task. The original brief is in
[`TASK.md`](./TASK.md).

Both tests pass on my machine (Windows, Docker Desktop, Node 20):

```
npm run test:seats   ->  PASS  (5 x 201, 15 x 409, 5 rows in the database)
npm run test:speed   ->  PASS  (booking p95 ~70 ms, /health p95 ~2 ms, max ~8 ms)
```

`src/tickets/ticket.generator.ts` is unchanged.

---

## How do I run your project?

You need Docker and Node 20+.

```bash
npm install
npm run setup     # starts Postgres + Redis in Docker, creates tables, adds event 1 (5 seats)
npm run dev       # starts the API (cyan) and the worker (magenta)
```

In a second terminal:

```bash
npm run test:seats
npm run test:speed
```

Try it by hand:

```bash
curl -X POST http://localhost:3030/events/1/book \
  -H 'Content-Type: application/json' \
  -d '{"name":"Rafi Ahmed","email":"rafi@example.com"}'
# 201 {"id":1,"status":"pending",...}

curl http://localhost:3030/bookings/1
# "pending" with ticketCode null, then about 3 s later "confirmed" with a ticket code
```

| Request | Result |
|---|---|
| `POST /events/:id/book` | `201` booked (status `pending`) · `409` event full or email already booked · `404` no such event · `400` bad input |
| `GET /bookings/:id` | `200` booking with `status` and `ticketCode` · `404` not found · `400` bad id |

**What changed in `db/schema.sql`:** one line was added, a unique index on
`bookings (event_id, email)`. Emails are trimmed and lowercased before they
are saved, so `Rafi@Example.com` and `rafi@example.com` count as the same
person.

---

## How do you stop more people booking than there are seats?

With **a row lock on the event (`SELECT ... FOR UPDATE`) inside a
transaction.** The booking endpoint does this in one transaction:

1. `SELECT id, capacity FROM events WHERE id = $1 FOR UPDATE` locks the event row.
2. Checks whether this email already booked.
3. Counts the existing bookings for the event. If the count is at or above
   capacity, it returns `409 full`.
4. Inserts the booking as `pending`.
5. Commits, which releases the lock.

When 20 requests arrive together, only one of them can hold the lock on event
1 at a time. The other 19 wait at step 1 until it commits, so they all see the
updated count. Steps 3 and 4 ("count, then insert") can never interleave
between two requests. Each transaction takes a few milliseconds, so the waiting
requests clear quickly: all 20 answer in under 0.1 s.

**What goes wrong if you remove it:** without `FOR UPDATE`, `test:seats`
booked **10, 11 and 7 people** into 5 seats over three runs. Many requests run
the `COUNT(*)` at the same moment, all see "fewer than 5", and all insert.

For duplicate emails, the **unique index** does the same job. Two requests with
the same email at the same moment cannot both insert, because Postgres rejects
the second one (error `23505`), which the code turns into a `409`. Without the
index, the email check in step 2 would still catch most duplicates, because it
runs under the same lock. But the database would no longer guarantee it, and
any other code path that inserts bookings could create duplicates.

---

## Why can the ticket generator not run inside the booking endpoint? What exactly is it holding up?

`generateTicket()` does not wait on anything. It is a synchronous loop that
keeps the CPU busy for 3 seconds. Node runs all JavaScript in a process on
**one thread (the event loop)**. While that loop runs, the API process cannot
do anything else: it cannot accept a new request, answer `/health`, or even
finish sending a response that is already prepared.

So it would not only hold up the person booking. It would hold up **every
request to the whole API**. With the call moved inside the endpoint,
`test:speed` failed badly:

| | Inline in the API | In the worker (this solution) |
|---|---|---|
| Booking p95 | 15,163 ms | ~70 ms |
| `/health` p95 | 2,905 ms | ~2 ms |
| `/health` slowest | 2,996 ms | ~8 ms |

The 20 bookings queued up behind each other's 3-second tickets (5 tickets × 3 s
≈ 15 s), and `/health` froze for about 3 seconds at a time.

Inside the transaction it would be even worse: it would hold the event's row
lock and one of the pool's 10 database connections for 3 seconds per booking.

So the endpoint only saves the booking as `pending` and adds a small job
(`{ bookingId }`) to the Redis queue, which takes about a millisecond. The
**worker**, a separate Node process with its own thread, runs
`generateTicket()`, saves the code, and sets the booking to `confirmed`. While
the worker is busy, the API's thread stays free.

---

## If ticket generation fails or the server restarts halfway through, what does your code do right now?

- **`generateTicket()` throws an error:** BullMQ retries the job (the queue is
  configured with `attempts: 3` and exponential backoff of 1 s, then 2 s). If
  all 3 attempts fail, the job moves to the failed list. **The booking stays
  `pending` with no ticket forever.** The seat is still taken, and nothing
  alerts anyone or tries again.
- **The worker crashes or restarts in the middle of a ticket:** the job stays
  "active" in Redis until its 30-second lock expires. BullMQ's stalled-job
  check then moves it back to the queue, and the restarted worker makes the
  ticket. In a test that killed the worker mid-ticket, the booking became
  `confirmed` about **2 minutes** later. Nobody has to do anything, but it is
  slow. The worker checks the status before generating, and the `UPDATE` only
  touches `pending` rows, so a retry will not overwrite an existing ticket. If
  the crash happens after `generateTicket()` finishes but before the `UPDATE`,
  the ticket is generated twice and the second code is the one saved.
- **The API crashes after the transaction commits but before the job is added
  to Redis** (or Redis is down at that moment): the booking is saved, but no
  job exists. The code catches the queue error and still returns `201`,
  because the seat really is booked. **That booking stays `pending` forever**,
  and nothing will ever pick it up.
- **Redis loses its data:** any jobs not yet processed are gone, with the same
  result: `pending` forever.

How I would fix this with more time: a small "sweeper" that re-queues any
booking still `pending` after, say, 1 minute, using `jobId: ticket-<bookingId>`
so a booking can never have two jobs. That covers every case above, because
the database becomes the source of truth instead of Redis. A `failed` status
plus an alert would cover tickets that can never be generated.

---

## Where did you use AI, and name one thing it gave you that you changed, and why

I used Claude (Anthropic's AI) as a pair programmer and tutor throughout. It
drafted the code (the booking endpoint, the booking lookup, the worker's
ticket job and the unique index), ran the experiments described above, and
drafted this README. I worked through each concept with it separately (the
HTTP API and NestJS controllers, transactions, the `FOR UPDATE` row lock, the
unique index, Node's single thread, and the queue and worker) until I could
explain them in my own words, then went through the code line by line and ran
both tests on my own machine.

One thing it gave me that I changed: the first README draft said "I tried it"
for experiments Claude ran, and used numbers from Claude's machine. I rewrote
those parts and used my own test results, because the README should describe
my submission honestly.