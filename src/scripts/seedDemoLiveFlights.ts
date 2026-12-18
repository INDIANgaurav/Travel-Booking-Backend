import dotenv from 'dotenv';
dotenv.config();

import mongoose from 'mongoose';
import connectDB from '../config/db';
import SeriesFare from '../modules/seriesFare/seriesFare.model';

/**
 * Idempotent CLI script to seed 6 Demo Live FD Flights (isTestFlight: false)
 * so portal agents can test end-to-end bookings.
 *
 * Usage:
 *   node dist/scripts/seedDemoLiveFlights.js          # Seed/update 6 demo live flights
 *   node dist/scripts/seedDemoLiveFlights.js --clean  # Remove demo live flights
 */
const DEMO_LIVE_FLIGHTS = [
  {
    sfId: 'DEMO-FD-DEL-BOM-01',
    supplierName: 'TRIPPECHALO INDIA',
    airline: 'Air India',
    airlinePnr: 'DEMOPNR101',
    bookingType: 'ONE_WAY',
    origin: 'DEL',
    destination: 'BOM',
    flightNo: 'AI-865',
    departureTime: '09:00',
    arrivalTime: '11:15',
    departureTerminal: 'T3',
    arrivalTerminal: 'T2',
    travelDate: new Date('2027-01-15T00:00:00.000Z'),
    adtFare: 4850,
    chdFare: 4100,
    infFare: 1500,
    agentCommission: 150,
    totalSeats: 40,
    availableSeats: 40,
    realtimeBook: true,
    status: 'Active',
    isArchived: false,
    checkinBaggage: '15 KG',
    cabinBaggage: '7 KG',
    mealsIncluded: true,
    isRefundable: false,
    isTestFlight: false,
  },
  {
    sfId: 'DEMO-FD-BOM-DEL-02',
    supplierName: 'TRIPPECHALO INDIA',
    airline: 'IndiGo',
    airlinePnr: 'DEMOPNR102',
    bookingType: 'ONE_WAY',
    origin: 'BOM',
    destination: 'DEL',
    flightNo: '6E-172',
    departureTime: '14:30',
    arrivalTime: '16:45',
    departureTerminal: 'T2',
    arrivalTerminal: 'T3',
    travelDate: new Date('2027-01-15T00:00:00.000Z'),
    adtFare: 4650,
    chdFare: 3900,
    infFare: 1500,
    agentCommission: 120,
    totalSeats: 40,
    availableSeats: 40,
    realtimeBook: true,
    status: 'Active',
    isArchived: false,
    checkinBaggage: '15 KG',
    cabinBaggage: '7 KG',
    mealsIncluded: false,
    isRefundable: false,
    isTestFlight: false,
  },
  {
    sfId: 'DEMO-FD-DEL-BLR-03',
    supplierName: 'TRIPPECHALO INDIA',
    airline: 'Air India',
    airlinePnr: 'DEMOPNR103',
    bookingType: 'ONE_WAY',
    origin: 'DEL',
    destination: 'BLR',
    flightNo: 'AI-803',
    departureTime: '07:15',
    arrivalTime: '10:00',
    departureTerminal: 'T3',
    arrivalTerminal: 'T2',
    travelDate: new Date('2027-01-20T00:00:00.000Z'),
    adtFare: 5300,
    chdFare: 4500,
    infFare: 1500,
    agentCommission: 150,
    totalSeats: 35,
    availableSeats: 35,
    realtimeBook: true,
    status: 'Active',
    isArchived: false,
    checkinBaggage: '15 KG',
    cabinBaggage: '7 KG',
    mealsIncluded: true,
    isRefundable: false,
    isTestFlight: false,
  },
  {
    sfId: 'DEMO-FD-DEL-GOI-04',
    supplierName: 'TRIPPECHALO INDIA',
    airline: 'IndiGo',
    airlinePnr: 'DEMOPNR104',
    bookingType: 'ONE_WAY',
    origin: 'DEL',
    destination: 'GOI',
    flightNo: '6E-2045',
    departureTime: '11:40',
    arrivalTime: '14:25',
    departureTerminal: 'T1',
    arrivalTerminal: 'T1',
    travelDate: new Date('2027-02-10T00:00:00.000Z'),
    adtFare: 5600,
    chdFare: 4700,
    infFare: 1600,
    agentCommission: 200,
    totalSeats: 30,
    availableSeats: 30,
    realtimeBook: true,
    status: 'Active',
    isArchived: false,
    checkinBaggage: '15 KG',
    cabinBaggage: '7 KG',
    mealsIncluded: false,
    isRefundable: false,
    isTestFlight: false,
  },
  {
    sfId: 'DEMO-FD-DEL-DXB-05',
    supplierName: 'TRIPPECHALO INDIA',
    airline: 'Air India',
    airlinePnr: 'DEMOPNR105',
    bookingType: 'ONE_WAY',
    origin: 'DEL',
    destination: 'DXB',
    flightNo: 'AI-995',
    departureTime: '20:45',
    arrivalTime: '23:30',
    departureTerminal: 'T3',
    arrivalTerminal: 'T1',
    travelDate: new Date('2027-02-15T00:00:00.000Z'),
    adtFare: 14800,
    chdFare: 12500,
    infFare: 4500,
    agentCommission: 350,
    totalSeats: 25,
    availableSeats: 25,
    realtimeBook: true,
    status: 'Active',
    isArchived: false,
    checkinBaggage: '30 KG',
    cabinBaggage: '7 KG',
    mealsIncluded: true,
    isRefundable: false,
    isTestFlight: false,
  },
  {
    sfId: 'DEMO-FD-DEL-BOM-06',
    supplierName: 'TRIPPECHALO INDIA',
    airline: 'IndiGo',
    airlinePnr: 'DEMOPNR106',
    bookingType: 'ONE_WAY',
    origin: 'DEL',
    destination: 'BOM',
    flightNo: '6E-5318',
    departureTime: '17:15',
    arrivalTime: '19:30',
    departureTerminal: 'T1',
    arrivalTerminal: 'T2',
    travelDate: new Date('2027-03-15T00:00:00.000Z'),
    adtFare: 4550,
    chdFare: 3850,
    infFare: 1500,
    agentCommission: 120,
    totalSeats: 40,
    availableSeats: 40,
    realtimeBook: true,
    status: 'Active',
    isArchived: false,
    checkinBaggage: '15 KG',
    cabinBaggage: '7 KG',
    mealsIncluded: false,
    isRefundable: false,
    isTestFlight: false,
  },
];

const run = async () => {
  try {
    await connectDB();

    if (process.argv.includes('--clean')) {
      const ids = DEMO_LIVE_FLIGHTS.map((f) => f.sfId);
      const res = await SeriesFare.deleteMany({ sfId: { $in: ids } });
      console.log(`Removed ${res.deletedCount} demo live FD flights.`);
    } else {
      let count = 0;
      for (const flight of DEMO_LIVE_FLIGHTS) {
        await SeriesFare.findOneAndUpdate(
          { sfId: flight.sfId },
          { $set: flight },
          { upsert: true, new: true }
        );
        count += 1;
      }
      console.log(`Seeded/updated ${count} Demo Live FD Flights.`);
    }

    await mongoose.disconnect();
    process.exit(0);
  } catch (err: any) {
    console.error('Failed to seed demo live flights:', err.message || err);
    process.exit(1);
  }
};

run();
