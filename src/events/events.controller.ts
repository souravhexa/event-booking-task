import {
  BadRequestException,
  Body,
  ConflictException,
  Controller,
  NotFoundException,
  Param,
  Post,
} from '@nestjs/common';
import { DbService } from '../db/db.service';
import { TicketsQueue } from '../tickets/tickets.queue';

type BookRequest = {
  name: string;
  email: string;
};

// Postgres error code for "unique constraint violated".
const UNIQUE_VIOLATION = '23505';

@Controller('events')
export class EventsController {
  constructor(
    private readonly db: DbService,
    private readonly tickets: TicketsQueue,
  ) {}

  /**
   * POST /events/:id/book
   * Body: { "name": "Rafi Ahmed", "email": "rafi@example.com" }
   *
   * 201 { id, status: 'pending', ... }  booked; the ticket is made later by the worker
   * 400  bad input
   * 404  no such event
   * 409  event is full, or this email already booked this event
   */
  @Post(':id/book')
  async book(@Param('id') eventIdParam: string, @Body() body: BookRequest) {
    // ---- 1. Check the input ------------------------------------------------
    const eventId = Number(eventIdParam);
    if (!Number.isInteger(eventId) || eventId <= 0) {
      throw new BadRequestException('Event id must be a positive whole number');
    }

    const name = typeof body?.name === 'string' ? body.name.trim() : '';
    const email =
      typeof body?.email === 'string' ? body.email.trim().toLowerCase() : '';

    if (!name) {
      throw new BadRequestException('name is required');
    }
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
      throw new BadRequestException('A valid email is required');
    }

    // ---- 2. Take a seat, inside one transaction ---------------------------
    // This part is short: a few milliseconds. Nothing slow happens in here.
    const booking = await this.db.transaction(async (client) => {
      // Lock this event's row. If 20 requests arrive together, only one can
      // hold this lock at a time; the others wait here until it commits or
      // rolls back. So "count the seats, then insert" can never interleave
      // between two requests, and nobody can sneak in a 6th booking.
      const event = await client.query(
        'SELECT id, capacity FROM events WHERE id = $1 FOR UPDATE',
        [eventId],
      );
      if (event.rowCount === 0) {
        throw new NotFoundException(`Event ${eventId} does not exist`);
      }
      const capacity: number = event.rows[0].capacity;

      // Checked first so someone who already has a seat hears that, not
      // "full". (The unique index below is still the real guarantee.)
      const existing = await client.query(
        'SELECT 1 FROM bookings WHERE event_id = $1 AND email = $2',
        [eventId, email],
      );
      if (existing.rowCount && existing.rowCount > 0) {
        throw new ConflictException(
          'This email has already booked a seat for this event',
        );
      }

      // Seats already taken. We hold the lock, so this number cannot change
      // under us before our INSERT below.
      const taken = await client.query(
        'SELECT COUNT(*)::int AS count FROM bookings WHERE event_id = $1',
        [eventId],
      );
      if (taken.rows[0].count >= capacity) {
        throw new ConflictException('Sorry, this event is full');
      }

      try {
        const inserted = await client.query(
          `INSERT INTO bookings (event_id, name, email, status)
           VALUES ($1, $2, $3, 'pending')
           RETURNING id, event_id, name, email, status, created_at`,
          [eventId, name, email],
        );
        return inserted.rows[0];
      } catch (error: any) {
        // The unique index on (event_id, email) rejected it.
        if (error?.code === UNIQUE_VIOLATION) {
          throw new ConflictException(
            'This email has already booked a seat for this event',
          );
        }
        throw error;
      }
    });
    // The transaction has committed here: the seat is saved and the lock is
    // released, so the next waiting request can go.

    // ---- 3. Ask the worker to make the ticket -----------------------------
    // This only writes a small job into Redis (a millisecond or two). The
    // slow generateTicket() runs in the worker process, not here.
    try {
      await this.tickets.add('generate-ticket', { bookingId: booking.id });
    } catch (error) {
      // The seat is already booked, so we still tell the person they got in.
      // The booking will sit at 'pending' until someone re-queues it
      // (see the README for this known gap).
      console.error(
        `[api] booking ${booking.id} saved but ticket job was not queued`,
        error,
      );
    }

    return {
      id: booking.id,
      eventId: booking.event_id,
      name: booking.name,
      email: booking.email,
      status: booking.status,
      createdAt: booking.created_at,
    };
  }
}
