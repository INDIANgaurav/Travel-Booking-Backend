import mongoose from 'mongoose';
import Booking from '../bookings/booking.model';
import B2BClient from './b2bClient.model';
import { createAdminNotification } from '../notifications/notification.controller';
import { sendEmail } from '../../utils/email.service';

export type PartnerFlightEventType = 'FLIGHT_CANCELLED' | 'FLIGHT_RESCHEDULED';

export interface FlightScheduleSnapshot {
  travelDate?: string;
  departureTime?: string;
  arrivalTime?: string;
  flightNo?: string;
  status?: string;
}

interface NotifyPartnerParams {
  seriesFareId: mongoose.Types.ObjectId | string;
  sfId?: string;
  origin?: string;
  destination?: string;
  airline?: string;
  eventType: PartnerFlightEventType;
  oldSchedule: FlightScheduleSnapshot;
  newSchedule: FlightScheduleSnapshot;
}

async function postWebhookWithRetry(
  url: string,
  payload: Record<string, any>,
  maxRetries = 2
): Promise<boolean> {
  for (let attempt = 0; attempt <= maxRetries; attempt++) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 5000);

    try {
      const resp = await fetch(url, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-TrippeChalo-Event': String(payload.event || ''),
        },
        body: JSON.stringify(payload),
        signal: controller.signal,
      });

      clearTimeout(timer);
      if (resp.ok) return true;
      if (resp.status < 500 && resp.status !== 429) {
        console.warn(`[B2B Webhook] Non-retryable ${resp.status} from ${url}`);
        return false;
      }
    } catch (err: any) {
      clearTimeout(timer);
      console.warn(
        `[B2B Webhook] Attempt ${attempt + 1} failed for ${url}: ${err?.message || err}`
      );
    }

    if (attempt < maxRetries) {
      await new Promise((r) => setTimeout(r, 400 * (attempt + 1)));
    }
  }
  return false;
}

/**
 * Non-blocking notifier that alerts B2B API partners (via webhook with email/admin fallback)
 * whenever a SeriesFare with active partner bookings is cancelled or rescheduled.
 */
export async function notifyB2BPartnersOfFlightChange(
  params: NotifyPartnerParams
): Promise<void> {
  try {
    const bookings = await Booking.find({
      'details.flightId': params.seriesFareId,
      'details.b2bClientId': { $exists: true },
      status: { $nin: ['CANCELLED', 'FAILED'] },
    })
      .select('bookingId details.b2bClientId')
      .lean();

    if (!bookings || bookings.length === 0) return;

    const byPartner = new Map<string, string[]>();
    for (const b of bookings) {
      const clientId = String(b.details?.b2bClientId || '');
      if (!clientId) continue;
      const list = byPartner.get(clientId) || [];
      if (b.bookingId) list.push(b.bookingId);
      byPartner.set(clientId, list);
    }

    for (const [clientId, bookingIds] of byPartner.entries()) {
      const client = await B2BClient.findById(clientId).lean();
      if (!client) continue;

      const timestamp = new Date().toISOString();
      const payload = {
        event: params.eventType,
        sfId: params.sfId,
        route:
          params.origin && params.destination
            ? `${params.origin}-${params.destination}`
            : undefined,
        airline: params.airline,
        bookingIds,
        oldSchedule: params.oldSchedule,
        newSchedule: params.newSchedule,
        timestamp,
      };

      let webhookDelivered = false;
      if (client.webhookUrl && /^https?:\/\//i.test(client.webhookUrl.trim())) {
        webhookDelivered = await postWebhookWithRetry(
          client.webhookUrl.trim(),
          payload,
          2
        );
      }

      if (!webhookDelivered) {
        const subject = `[TrippeChalo B2B Alert] ${params.eventType}: ${params.airline || ''} ${params.oldSchedule.flightNo || ''} (${params.origin || ''}-${params.destination || ''})`;
        const html = `
          <div style="font-family:sans-serif;color:#1e293b;max-width:600px;">
            <h2 style="color:#0f172a;">Partner Flight Update: ${params.eventType}</h2>
            <p>Dear ${client.companyName || 'Partner'},</p>
            <p>A Series Fare flight with active bookings under your partner account has been updated:</p>
            <ul>
              <li><strong>Event:</strong> ${params.eventType}</li>
              <li><strong>Sector:</strong> ${params.origin || 'N/A'} → ${params.destination || 'N/A'}</li>
              <li><strong>Affected Booking IDs:</strong> ${bookingIds.join(', ')}</li>
              <li><strong>Previous Schedule:</strong> ${params.oldSchedule.travelDate || ''} ${params.oldSchedule.departureTime || ''} → ${params.oldSchedule.arrivalTime || ''} (${params.oldSchedule.status || 'Active'})</li>
              <li><strong>Updated Schedule:</strong> ${params.newSchedule.travelDate || ''} ${params.newSchedule.departureTime || ''} → ${params.newSchedule.arrivalTime || ''} (${params.newSchedule.status || ''})</li>
            </ul>
            <p style="font-size:12px;color:#64748b;">Timestamp: ${timestamp}</p>
          </div>
        `;

        if (client.email) {
          await sendEmail(client.email, subject, html, 'TrippeChalo B2B API').catch(
            (err) => console.error('[B2B Partner Fallback Email Error]:', err)
          );
        }

        await createAdminNotification(
          `Partner ${params.eventType} Fallback Alert`,
          `Webhook ${client.webhookUrl ? 'failed' : 'not configured'} for partner ${client.companyName || clientId}. Bookings: ${bookingIds.join(', ')}`,
          'SYSTEM'
        ).catch(() => {});
      }
    }
  } catch (err) {
    console.error('[notifyB2BPartnersOfFlightChange] Unexpected error:', err);
  }
}
