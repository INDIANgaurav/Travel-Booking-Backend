import mongoose, { Schema, Document } from 'mongoose';

export interface ISeriesFareSegment {
  origin: string;
  destination: string;
  airline: string;
  flightNo: string;
  departureTime: string;
  arrivalTime: string;
  departureTerminal?: string;
  arrivalTerminal?: string;
}

export interface ISeriesFare extends Document {
  supplierId?: mongoose.Types.ObjectId;
  supplierName?: string;
  sfId: string;
  airline: string;
  airlinePnr: string;
  bookingType: 'ONE_WAY' | 'ROUND_TRIP';
  origin: string;
  destination: string;
  flightNo: string;
  departureTime: string;
  arrivalTime: string;
  departureTerminal?: string;
  arrivalTerminal?: string;
  travelDate: Date;
  adtFare: number;
  chdFare: number;
  infFare: number;
  agentCommission: number;
  totalSeats: number;
  availableSeats: number;
  blockedSeats?: number;
  realtimeBook: boolean;
  status: 'Active' | 'Inactive' | 'SoldOut' | 'Expired';
  isArchived: boolean;
  connectionId?: string;
  segments?: ISeriesFareSegment[];
  checkinBaggage?: string;
  cabinBaggage?: string;
  mealsIncluded?: boolean;
  isRefundable?: boolean;
  isTestFlight?: boolean;
  closeBeforeDepartureDays?: number;
  closeBeforeDepartureHours?: number;
  dayChange?: number;
  createdAt: Date;
  updatedAt: Date;
}

const seriesFareSchema = new Schema<ISeriesFare>(
  {
    supplierId: { type: Schema.Types.ObjectId, ref: 'Supplier' },
    supplierName: { type: String, default: 'PJ HOLIDAY BOOKERS' },
    sfId: { type: String, required: true, unique: true },
    airline: { type: String, required: true },
    airlinePnr: { type: String, required: true },
    bookingType: { type: String, enum: ['ONE_WAY', 'ROUND_TRIP'], default: 'ONE_WAY' },
    origin: { type: String, required: true, uppercase: true },
    destination: { type: String, required: true, uppercase: true },
    flightNo: { type: String, required: true },
    departureTime: { type: String, required: true },
    arrivalTime: { type: String, required: true },
    departureTerminal: { type: String, default: '' },
    arrivalTerminal: { type: String, default: '' },
    connectionId: { type: String },
    travelDate: { type: Date, required: true },
    adtFare: { type: Number, required: true },
    chdFare: { type: Number, required: true, default: 0 },
    infFare: { type: Number, required: true, default: 0 },
    agentCommission: { type: Number, required: true, default: 0 },
    totalSeats: { type: Number, required: true, default: 10 },
    availableSeats: { type: Number, required: true, default: 10 },
    blockedSeats: { type: Number, default: 0, min: 0 },
    realtimeBook: { type: Boolean, default: true },
    status: { type: String, enum: ['Active', 'Inactive', 'SoldOut', 'Expired'], default: 'Active' },
    isArchived: { type: Boolean, default: false },
    segments: [{
      origin: String,
      destination: String,
      airline: String,
      flightNo: String,
      departureTime: String,
      arrivalTime: String,
      departureTerminal: String,
      arrivalTerminal: String
    }],
    checkinBaggage: { type: String, default: '15 KG' },
    cabinBaggage: { type: String, default: '7 KG' },
    mealsIncluded: { type: Boolean, default: false },
    isRefundable: { type: Boolean, default: false },
    isTestFlight: { type: Boolean, default: false },
    closeBeforeDepartureDays: { type: Number, default: 0 },
    closeBeforeDepartureHours: { type: Number, default: 2 },
    dayChange: { type: Number, default: 0 }
  },
  { timestamps: true }
);

seriesFareSchema.index({ origin: 1, destination: 1 });
seriesFareSchema.index({ travelDate: 1 });
seriesFareSchema.index({ supplierId: 1, status: 1 });
seriesFareSchema.index({ airline: 1 });
seriesFareSchema.index({ status: 1 });
seriesFareSchema.index({ isArchived: 1 });

const SeriesFare = mongoose.model<ISeriesFare>('SeriesFare', seriesFareSchema);
export default SeriesFare;
