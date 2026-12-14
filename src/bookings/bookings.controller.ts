import {
  BadRequestException,
  Controller,
  Get,
  NotFoundException,
  Param,
} from '@nestjs/common';
import { DbService } from '../db/db.service';

@Controller('bookings')
export class BookingsController {
  constructor(private readonly db: DbService) {}

  /**
   * GET /bookings/:id
   *
   * Returns the booking, its status ('pending' until the worker has made the
   * ticket, then 'confirmed') and the ticket code once it exists.
   * One primary-key lookup, so it stays fast for people polling it.
   */
  @Get(':id')
  async findOne(@Param('id') bookingIdParam: string) {
    const bookingId = Number(bookingIdParam);
    if (!Number.isInteger(bookingId) || bookingId <= 0) {
      throw new BadRequestException('Booking id must be a positive whole number');
    }

    const rows = await this.db.query(
      `SELECT id, event_id, name, email, status, ticket_code, created_at
         FROM bookings
        WHERE id = $1`,
      [bookingId],
    );

    if (rows.length === 0) {
      throw new NotFoundException(`Booking ${bookingId} does not exist`);
    }

    const booking = rows[0];
    return {
      id: booking.id,
      eventId: booking.event_id,
      name: booking.name,
      email: booking.email,
      status: booking.status,
      ticketCode: booking.ticket_code, // null until the ticket is ready
      createdAt: booking.created_at,
    };
  }
}
