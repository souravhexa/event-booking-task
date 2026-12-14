import 'reflect-metadata';
import { NestFactory } from '@nestjs/core';
import { Worker } from 'bullmq';
import { AppModule } from './app.module';
import { DbService } from './db/db.service';
import { generateTicket } from './tickets/ticket.generator';
import { redisConnection, TICKETS_QUEUE } from './tickets/queue.config';

/**
 * The worker. This runs as its own process, separate from the API.
 *
 * `npm run dev` starts both: the API on one process, this on another. You
 * will see its output in magenta.
 *
 * Anything added to the queue shows up here. Below is a working example job
 * so you can see the shape of it. Add your own handler next to it.
 */
async function bootstrap() {
  // Gives the worker the same DbService the API uses.
  const app = await NestFactory.createApplicationContext(AppModule, {
    logger: ['error', 'warn'],
  });
  const db = app.get(DbService);

  const worker = new Worker(
    TICKETS_QUEUE,
    async (job) => {
      console.log(`[worker] picked up job "${job.name}"`, job.data);

      // ---- Example, so you can see how this works -------------------------
      // Added from anywhere with: await this.tickets.add('example', { hello: 'world' })
      if (job.name === 'example') {
        const rows = await db.query('SELECT COUNT(*)::int AS count FROM events');
        console.log(`[worker] example job ran. events in db: ${rows[0].count}`);
        return;
      }
      // ---------------------------------------------------------------------

      // ---- Make the ticket for one booking ---------------------------------
      // Queued by POST /events/:id/book with { bookingId }.
      if (job.name === 'generate-ticket') {
        const bookingId = Number(job.data.bookingId);

        const rows = await db.query(
          'SELECT id, name, status FROM bookings WHERE id = $1',
          [bookingId],
        );
        if (rows.length === 0) {
          console.warn(`[worker] booking ${bookingId} not found, skipping`);
          return;
        }
        const booking = rows[0];

        // If this job runs twice (a retry), do not make a second ticket.
        if (booking.status === 'confirmed') {
          console.log(`[worker] booking ${bookingId} already confirmed`);
          return;
        }

        // The slow part (~3 s). It blocks this process completely while it
        // runs, which is fine: this is the worker, not the API.
        const ticketCode = generateTicket(booking.id, booking.name);

        await db.query(
          `UPDATE bookings
              SET status = 'confirmed', ticket_code = $1
            WHERE id = $2 AND status = 'pending'`,
          [ticketCode, bookingId],
        );
        console.log(`[worker] booking ${bookingId} confirmed: ${ticketCode}`);
        return;
      }

      throw new Error(`[worker] no handler for job "${job.name}"`);
    },
    {
      connection: redisConnection(),
      concurrency: 1,
    },
  );

  worker.on('completed', (job) => {
    console.log(`[worker] finished job ${job.id} ("${job.name}")`);
  });

  worker.on('failed', (job, error) => {
    console.error(`[worker] job ${job?.id} failed: ${error.message}`);
  });

  console.log(`[worker] waiting for jobs on the "${TICKETS_QUEUE}" queue`);

  const shutdown = async () => {
    console.log('[worker] shutting down');
    await worker.close();
    await app.close();
    process.exit(0);
  };

  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);
}

bootstrap();
