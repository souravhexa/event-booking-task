# Take-home task: Event seat booking

Hi, thanks for applying to Cookspace Technologies. Here is a small project we
would like you to build.

Everything you need is in this repo. Read the whole file before you start, it
is short.

---

## The situation

We have an event page where people can book a seat. The event has a limited
number of seats. When someone books successfully, the system generates a
confirmation ticket for them.

The ticket generator is slow. It takes about 3 seconds to run. You cannot
change it.

---

## Setup

You need Docker and Node 20 or newer.

```bash
npm install
npm run setup     # starts Postgres and Redis, creates the tables, adds one event
npm run dev       # starts the app
```

`npm run dev` starts two things at once: the API, and a background worker.
You will see their output side by side, the API in cyan and the worker in
magenta. Leave it running in its own terminal.

Check it is alive:

```bash
curl http://localhost:3030/health
```

The database starts with one event: **5 seats**, id **1**.

To wipe the database and start fresh at any time: `npm run db:reset`

If setup does not work for you, email us. Do not spend an hour on it.

---

## What to build

Two endpoints. Both are already routed and have a comment where your code
goes.

**1. Book a seat** - `src/events/events.controller.ts`

```
POST /events/:id/book
Body: { "name": "Rafi Ahmed", "email": "rafi@example.com" }
```

**2. Check a booking** - `src/bookings/bookings.controller.ts`

```
GET /bookings/:id
```

Returns the booking with its status and ticket code once the ticket is ready.

---

## The rules

1. **Never book more people than there are seats.** The event has 5 seats, so
   exactly 5 people get in, no matter how many people try at the same time.

2. **The same email cannot book the same event twice.**

3. **The person booking gets a response right away.** The ticket still has to
   be generated for every successful booking.

4. **The rest of the app keeps working while tickets are being generated.**
   There is a `GET /health` endpoint in the repo. It must keep responding
   quickly the whole time.

---

## The slow file

```
src/tickets/ticket.generator.ts
```

**Do not change this file.** It is slow on purpose. Imagine it is generating a
real PDF ticket and uploading it somewhere. Your job is to work around it, not
to speed it up.

We check this file against the original before reviewing anything else.

---

## What you have to work with

| | |
|---|---|
| `src/db/db.service.ts` | The database. Has `query()` and `transaction()`. |
| `src/tickets/tickets.queue.ts` | A queue, already connected to Redis. |
| `src/worker.ts` | A background worker, already running. Has a working example job in it. |
| `db/schema.sql` | The tables. Change it if you want, then run `npm run db:reset`. |

Both the queue and the worker are set up and working already. You do not have
to configure anything. Read `src/worker.ts` to see how a job gets from one to
the other.

---

## Two tests to check your work

Both are already in the repo. Run them yourself. **Both need to pass.**

Keep `npm run dev` running in one terminal, then in a second terminal:

```bash
npm run test:seats
```
Sends 20 booking requests at the same moment to the event with 5 seats.
It passes if exactly 5 people got in.

```bash
npm run test:speed
```
Sends the same 20 requests while checking `/health` repeatedly.
It passes if everything stays fast.

Each test resets the database first, so you can run them as many times as you
like, in any order.

Read these two files. It is worth knowing what is being done to your code.


---

## What to send us

**1. Your repo** with both tests passing. A GitHub link is fine. Make sure it
is public.

**2. A README** that answers these five questions. Short answers are fine, a
paragraph each.

- How do I run your project?
- How do you stop more people booking than there are seats? Name what you
  used, and tell us what would go wrong if you removed it.
- Why can the ticket generator not run inside the booking endpoint? What
  exactly is it holding up?
- If the ticket generation fails or the server restarts halfway through, what
  does your code do right now? You do not have to fix this. Just tell us what
  happens.
- Where did you use AI, and name one thing it gave you that you changed, and
  why.

---


---

# GOOD LUCK

