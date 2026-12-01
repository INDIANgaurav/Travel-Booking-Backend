import mongoose, { Document, Schema } from 'mongoose';

export interface IAirport extends Document {
  iataCode: string;
  name: string;
  cityCode: string;
  countryCode: string;
  timezone: string;
  active: boolean;
}

const airportSchema = new Schema<IAirport>(
  {
    iataCode: { type: String, required: true, unique: true, uppercase: true, trim: true },
    name: { type: String, required: true, trim: true },
    cityCode: { type: String, required: true, uppercase: true, trim: true },
    countryCode: { type: String, required: true, uppercase: true, trim: true },
    timezone: { type: String, default: 'Asia/Kolkata' },
    active: { type: Boolean, default: true },
  },
  { timestamps: true }
);

airportSchema.index({ countryCode: 1, active: 1 });

export const Airport = mongoose.model<IAirport>('Airport', airportSchema);

// Comprehensive Indian commercial/regional IATA airport master codes (DGCA/AAI network)
const INDIAN_AIRPORTS = new Set([
  'AGX', 'AMD', 'AJL', 'AKD', 'IXD', 'ATQ', 'IXU', 'AYJ', 'BBI', 'BDQ', 'BEK', 'BEP', 'BHO',
  'BHJ', 'BHU', 'BIH', 'BKB', 'BLR', 'BOM', 'BPR', 'BUP', 'CBD', 'CCJ', 'CCU', 'CDP', 'CJB',
  'CNN', 'COH', 'COK', 'DAE', 'DAI', 'DBR', 'DED', 'DEL', 'DEP', 'DGH', 'DHM', 'DIB', 'DIU',
  'DMU', 'DOB', 'DXN', 'GAY', 'GAU', 'GDB', 'GOI', 'GOP', 'GOX', 'GUX', 'GWL', 'HBX', 'HJR',
  'HSS', 'HYD', 'IDR', 'IMF', 'ISK', 'IXA', 'IXB', 'IXC', 'IXE', 'IXG', 'IXI', 'IXJ', 'IXK',
  'IXL', 'IXM', 'IXN', 'IXP', 'IXQ', 'IXR', 'IXS', 'IXT', 'IXV', 'IXW', 'IXY', 'IXZ', 'JAI',
  'JDH', 'JGA', 'JGB', 'JLR', 'JRH', 'JRG', 'JSA', 'KJB', 'KLH', 'KNU', 'KQH', 'KTU', 'KUU',
  'LDA', 'LKO', 'LUH', 'MAA', 'MOH', 'MYQ', 'MZA', 'MZU', 'NAG', 'NDC', 'NMI', 'NVY', 'OMN',
  'PAB', 'PAT', 'PBD', 'PGH', 'PNQ', 'PNY', 'PUT', 'PYB', 'PYG', 'RAJ', 'RDP', 'REW', 'RGH',
  'RJA', 'RJI', 'RPR', 'RRK', 'RTC', 'RUP', 'SAG', 'SXV', 'SHL', 'SHW', 'SLV', 'SSE', 'STV',
  'SXR', 'TEI', 'TEZ', 'TIR', 'TJZ', 'TRV', 'TRZ', 'UDR', 'VGA', 'VNS', 'VTZ', 'WGC', 'ZER'
]);

// Known destination country rules for optional 6-month passport validity advisories
const COUNTRY_BY_AIRPORT: Record<string, string> = {
  DXB: 'AE', AUH: 'AE', SHJ: 'AE', DWC: 'AE', RKT: 'AE',
  DPS: 'ID', CGK: 'ID', SUB: 'ID', KNO: 'ID',
  SIN: 'SG', BKK: 'TH', DMK: 'TH', HKT: 'TH', CNX: 'TH',
  KUL: 'MY', PEN: 'MY', LGK: 'MY', HAN: 'VN', SGN: 'VN', DAD: 'VN', PQC: 'VN',
  DOH: 'QA', MCT: 'OM', RUH: 'SA', JED: 'SA', DMM: 'SA', KWI: 'KW', BAH: 'BH',
  CMB: 'LK', KTM: 'NP', MLE: 'MV', DAC: 'BD', PBH: 'BT',
  LHR: 'GB', LGW: 'GB', MAN: 'GB', CDG: 'FR', FRA: 'DE', MUC: 'DE', AMS: 'NL', ZRH: 'CH', MXP: 'IT', FCO: 'IT',
  JFK: 'US', EWR: 'US', ORD: 'US', SFO: 'US', YYZ: 'CA', YVR: 'CA',
  SYD: 'AU', MEL: 'AU', HKG: 'HK', NRT: 'JP', HND: 'JP', ICN: 'KR',
  ALA: 'KZ', TAS: 'UZ', GYD: 'AZ', TBS: 'GE', EVN: 'AM',
};

const SIX_MONTH_PASSPORT_COUNTRIES = new Set(['AE', 'ID', 'SG', 'TH', 'MY', 'VN', 'SA', 'OM', 'QA', 'MV', 'LK']);

export interface AirportCatalogEntry {
  name: string;
  airport: string;
  country: string;
}

export const IATA_AIRPORT_CATALOG: Record<string, AirportCatalogEntry> = {
  // India — Metro & Major Cities
  DEL: { name: 'New Delhi', airport: 'Indira Gandhi International Airport', country: 'India' },
  BOM: { name: 'Mumbai', airport: 'Chhatrapati Shivaji Maharaj International Airport', country: 'India' },
  NMI: { name: 'Navi Mumbai', airport: 'Navi Mumbai International Airport', country: 'India' },
  BLR: { name: 'Bengaluru', airport: 'Kempegowda International Airport', country: 'India' },
  MAA: { name: 'Chennai', airport: 'Chennai International Airport', country: 'India' },
  CCU: { name: 'Kolkata', airport: 'Netaji Subhas Chandra Bose International Airport', country: 'India' },
  HYD: { name: 'Hyderabad', airport: 'Rajiv Gandhi International Airport', country: 'India' },
  GOI: { name: 'Goa', airport: 'Dabolim Airport', country: 'India' },
  GOX: { name: 'Goa (Mopa)', airport: 'Manohar International Airport', country: 'India' },
  AMD: { name: 'Ahmedabad', airport: 'Sardar Vallabhbhai Patel International Airport', country: 'India' },
  PNQ: { name: 'Pune', airport: 'Pune International Airport', country: 'India' },
  JAI: { name: 'Jaipur', airport: 'Jaipur International Airport', country: 'India' },
  LKO: { name: 'Lucknow', airport: 'Chaudhary Charan Singh International Airport', country: 'India' },
  COK: { name: 'Kochi', airport: 'Cochin International Airport', country: 'India' },
  TRV: { name: 'Thiruvananthapuram', airport: 'Trivandrum International Airport', country: 'India' },
  CCJ: { name: 'Kozhikode', airport: 'Calicut International Airport', country: 'India' },
  CNN: { name: 'Kannur', airport: 'Kannur International Airport', country: 'India' },
  CJB: { name: 'Coimbatore', airport: 'Coimbatore International Airport', country: 'India' },
  IXM: { name: 'Madurai', airport: 'Madurai Airport', country: 'India' },
  TRZ: { name: 'Tiruchirappalli', airport: 'Tiruchirappalli International Airport', country: 'India' },
  IXE: { name: 'Mangaluru', airport: 'Mangaluru International Airport', country: 'India' },
  IXB: { name: 'Bagdogra', airport: 'Bagdogra International Airport', country: 'India' },
  GAU: { name: 'Guwahati', airport: 'Lokpriya Gopinath Bordoloi International Airport', country: 'India' },
  SXR: { name: 'Srinagar', airport: 'Sheikh ul-Alam International Airport', country: 'India' },
  IXJ: { name: 'Jammu', airport: 'Jammu Airport', country: 'India' },
  IXL: { name: 'Leh', airport: 'Kushok Bakula Rimpochee Airport', country: 'India' },
  IXC: { name: 'Chandigarh', airport: 'Shaheed Bhagat Singh International Airport', country: 'India' },
  ATQ: { name: 'Amritsar', airport: 'Sri Guru Ram Dass Jee International Airport', country: 'India' },
  PAT: { name: 'Patna', airport: 'Jay Prakash Narayan Airport', country: 'India' },
  GAY: { name: 'Gaya', airport: 'Gaya Airport', country: 'India' },
  DBR: { name: 'Darbhanga', airport: 'Darbhanga Airport', country: 'India' },
  VNS: { name: 'Varanasi', airport: 'Lal Bahadur Shastri International Airport', country: 'India' },
  AYJ: { name: 'Ayodhya', airport: 'Maharishi Valmiki International Airport', country: 'India' },
  IXD: { name: 'Prayagraj', airport: 'Prayagraj Airport', country: 'India' },
  AGR: { name: 'Agra', airport: 'Agra Airport (Pandit Deen Dayal Upadhyay)', country: 'India' },
  KNU: { name: 'Kanpur', airport: 'Kanpur Airport', country: 'India' },
  GOP: { name: 'Gorakhpur', airport: 'Gorakhpur Airport', country: 'India' },
  BEK: { name: 'Bareilly', airport: 'Bareilly Airport', country: 'India' },
  HDO: { name: 'Ghaziabad (Hindon)', airport: 'Hindon Airport', country: 'India' },
  DED: { name: 'Dehradun', airport: 'Jolly Grant Airport', country: 'India' },
  PGH: { name: 'Pantnagar', airport: 'Pantnagar Airport', country: 'India' },
  NAG: { name: 'Nagpur', airport: 'Dr. Babasaheb Ambedkar International Airport', country: 'India' },
  IXU: { name: 'Aurangabad', airport: 'Aurangabad Airport', country: 'India' },
  SAG: { name: 'Shirdi', airport: 'Shirdi International Airport', country: 'India' },
  KLH: { name: 'Kolhapur', airport: 'Kolhapur Airport', country: 'India' },
  ISK: { name: 'Nashik', airport: 'Nashik Airport', country: 'India' },
  BBI: { name: 'Bhubaneswar', airport: 'Biju Patnaik International Airport', country: 'India' },
  JRG: { name: 'Jharsuguda', airport: 'Veer Surendra Sai Airport', country: 'India' },
  IXR: { name: 'Ranchi', airport: 'Birsa Munda Airport', country: 'India' },
  DGH: { name: 'Deoghar', airport: 'Deoghar Airport', country: 'India' },
  IDR: { name: 'Indore', airport: 'Devi Ahilyabai Holkar Airport', country: 'India' },
  BHO: { name: 'Bhopal', airport: 'Raja Bhoj Airport', country: 'India' },
  GWL: { name: 'Gwalior', airport: 'Rajmata Vijaya Raje Scindia Airport', country: 'India' },
  JLR: { name: 'Jabalpur', airport: 'Jabalpur Airport', country: 'India' },
  HJR: { name: 'Khajuraho', airport: 'Khajuraho Airport', country: 'India' },
  RPR: { name: 'Raipur', airport: 'Swami Vivekananda Airport', country: 'India' },
  UDR: { name: 'Udaipur', airport: 'Maharana Pratap Airport', country: 'India' },
  JDH: { name: 'Jodhpur', airport: 'Jodhpur Airport', country: 'India' },
  JSA: { name: 'Jaisalmer', airport: 'Jaisalmer Airport', country: 'India' },
  BKB: { name: 'Bikaner', airport: 'Nal Airport', country: 'India' },
  KQH: { name: 'Kishangarh (Ajmer)', airport: 'Kishangarh Airport', country: 'India' },
  BDQ: { name: 'Vadodara', airport: 'Vadodara Airport', country: 'India' },
  STV: { name: 'Surat', airport: 'Surat International Airport', country: 'India' },
  RAJ: { name: 'Rajkot', airport: 'Rajkot International Airport', country: 'India' },
  HSR: { name: 'Rajkot (Hirasar)', airport: 'Rajkot International Airport (Hirasar)', country: 'India' },
  RDP: { name: 'Durgapur', airport: 'Kazi Nazrul Islam Airport', country: 'India' },
  JLG: { name: 'Jalgaon', airport: 'Jalgaon Airport', country: 'India' },
  BHJ: { name: 'Bhuj', airport: 'Bhuj Airport', country: 'India' },
  JGA: { name: 'Jamnagar', airport: 'Jamnagar Airport', country: 'India' },
  BHU: { name: 'Bhavnagar', airport: 'Bhavnagar Airport', country: 'India' },
  DIU: { name: 'Diu', airport: 'Diu Airport', country: 'India' },
  IXZ: { name: 'Port Blair', airport: 'Veer Savarkar International Airport', country: 'India' },
  VTZ: { name: 'Visakhapatnam', airport: 'Visakhapatnam International Airport', country: 'India' },
  VGA: { name: 'Vijayawada', airport: 'Vijayawada International Airport', country: 'India' },
  TIR: { name: 'Tirupati', airport: 'Tirupati Airport', country: 'India' },
  RJA: { name: 'Rajahmundry', airport: 'Rajahmundry Airport', country: 'India' },
  HBX: { name: 'Hubballi', airport: 'Hubballi Airport', country: 'India' },
  IXG: { name: 'Belagavi', airport: 'Belagavi Airport', country: 'India' },
  MYQ: { name: 'Mysuru', airport: 'Mysuru Airport', country: 'India' },
  IMF: { name: 'Imphal', airport: 'Bir Tikendrajit International Airport', country: 'India' },
  IXA: { name: 'Agartala', airport: 'Maharaja Bir Bikram Airport', country: 'India' },
  AJL: { name: 'Aizawl', airport: 'Lengpui Airport', country: 'India' },
  DMU: { name: 'Dimapur', airport: 'Dimapur Airport', country: 'India' },
  DIB: { name: 'Dibrugarh', airport: 'Dibrugarh Airport', country: 'India' },
  IXS: { name: 'Silchar', airport: 'Silchar Airport', country: 'India' },
  JRH: { name: 'Jorhat', airport: 'Jorhat Airport', country: 'India' },
  SHL: { name: 'Shillong', airport: 'Shillong Airport', country: 'India' },
  DHM: { name: 'Dharamshala', airport: 'Kangra Airport', country: 'India' },
  KUU: { name: 'Kullu', airport: 'Bhuntar Airport', country: 'India' },
  SLV: { name: 'Shimla', airport: 'Shimla Airport', country: 'India' },
  AGX: { name: 'Agatti', airport: 'Agatti Island Airport', country: 'India' },

  // International Hubs & Popular Destinations
  DXB: { name: 'Dubai', airport: 'Dubai International Airport', country: 'UAE' },
  SHJ: { name: 'Sharjah', airport: 'Sharjah International Airport', country: 'UAE' },
  AUH: { name: 'Abu Dhabi', airport: 'Zayed International Airport', country: 'UAE' },
  RKT: { name: 'Ras Al Khaimah', airport: 'Ras Al Khaimah International Airport', country: 'UAE' },
  DOH: { name: 'Doha', airport: 'Hamad International Airport', country: 'Qatar' },
  MCT: { name: 'Muscat', airport: 'Muscat International Airport', country: 'Oman' },
  BAH: { name: 'Bahrain', airport: 'Bahrain International Airport', country: 'Bahrain' },
  KWI: { name: 'Kuwait City', airport: 'Kuwait International Airport', country: 'Kuwait' },
  JED: { name: 'Jeddah', airport: 'King Abdulaziz International Airport', country: 'Saudi Arabia' },
  RUH: { name: 'Riyadh', airport: 'King Khalid International Airport', country: 'Saudi Arabia' },
  DMM: { name: 'Dammam', airport: 'King Fahd International Airport', country: 'Saudi Arabia' },
  SIN: { name: 'Singapore', airport: 'Changi Airport', country: 'Singapore' },
  BKK: { name: 'Bangkok', airport: 'Suvarnabhumi Airport', country: 'Thailand' },
  DMK: { name: 'Bangkok (Don Mueang)', airport: 'Don Mueang International Airport', country: 'Thailand' },
  HKT: { name: 'Phuket', airport: 'Phuket International Airport', country: 'Thailand' },
  KUL: { name: 'Kuala Lumpur', airport: 'Kuala Lumpur International Airport', country: 'Malaysia' },
  PEN: { name: 'Penang', airport: 'Penang International Airport', country: 'Malaysia' },
  LGK: { name: 'Langkawi', airport: 'Langkawi International Airport', country: 'Malaysia' },
  DPS: { name: 'Bali', airport: 'Ngurah Rai International Airport', country: 'Indonesia' },
  HAN: { name: 'Hanoi', airport: 'Noi Bai International Airport', country: 'Vietnam' },
  SGN: { name: 'Ho Chi Minh City', airport: 'Tan Son Nhat International Airport', country: 'Vietnam' },
  DAD: { name: 'Da Nang', airport: 'Da Nang International Airport', country: 'Vietnam' },
  PQC: { name: 'Phu Quoc', airport: 'Phu Quoc International Airport', country: 'Vietnam' },
  CMB: { name: 'Colombo', airport: 'Bandaranaike International Airport', country: 'Sri Lanka' },
  DAC: { name: 'Dhaka', airport: 'Hazrat Shahjalal International Airport', country: 'Bangladesh' },
  KTM: { name: 'Kathmandu', airport: 'Tribhuvan International Airport', country: 'Nepal' },
  MLE: { name: 'Male', airport: 'Velana International Airport', country: 'Maldives' },
  PBH: { name: 'Paro', airport: 'Paro International Airport', country: 'Bhutan' },
  ALA: { name: 'Almaty', airport: 'Almaty International Airport', country: 'Kazakhstan' },
  TAS: { name: 'Tashkent', airport: 'Islam Karimov Tashkent International Airport', country: 'Uzbekistan' },
  GYD: { name: 'Baku', airport: 'Heydar Aliyev International Airport', country: 'Azerbaijan' },
  TBS: { name: 'Tbilisi', airport: 'Tbilisi International Airport', country: 'Georgia' },
  HKG: { name: 'Hong Kong', airport: 'Hong Kong International Airport', country: 'Hong Kong' },
  PVG: { name: 'Shanghai', airport: 'Shanghai Pudong International Airport', country: 'China' },
  ICN: { name: 'Seoul', airport: 'Incheon International Airport', country: 'South Korea' },
  NRT: { name: 'Tokyo', airport: 'Narita International Airport', country: 'Japan' },
  LHR: { name: 'London', airport: 'Heathrow Airport', country: 'UK' },
  LGW: { name: 'London (Gatwick)', airport: 'Gatwick Airport', country: 'UK' },
  BHX: { name: 'Birmingham', airport: 'Birmingham Airport', country: 'UK' },
  CDG: { name: 'Paris', airport: 'Charles de Gaulle Airport', country: 'France' },
  FRA: { name: 'Frankfurt', airport: 'Frankfurt Airport', country: 'Germany' },
  AMS: { name: 'Amsterdam', airport: 'Schiphol Airport', country: 'Netherlands' },
  ZRH: { name: 'Zurich', airport: 'Zurich Airport', country: 'Switzerland' },
  MXP: { name: 'Milan', airport: 'Milan Malpensa Airport', country: 'Italy' },
  FCO: { name: 'Rome', airport: 'Leonardo da Vinci–Fiumicino Airport', country: 'Italy' },
  JFK: { name: 'New York', airport: 'John F. Kennedy International Airport', country: 'USA' },
  EWR: { name: 'Newark', airport: 'Newark Liberty International Airport', country: 'USA' },
  SFO: { name: 'San Francisco', airport: 'San Francisco International Airport', country: 'USA' },
  YYZ: { name: 'Toronto', airport: 'Toronto Pearson International Airport', country: 'Canada' },
  SYD: { name: 'Sydney', airport: 'Kingsford Smith Airport', country: 'Australia' },
  MEL: { name: 'Melbourne', airport: 'Melbourne Airport', country: 'Australia' },
  BNE: { name: 'Brisbane', airport: 'Brisbane Airport', country: 'Australia' },
  PER: { name: 'Perth', airport: 'Perth Airport', country: 'Australia' },
  AKL: { name: 'Auckland', airport: 'Auckland Airport', country: 'New Zealand' },
};

/**
 * Resolves the ISO-3166 alpha-2 country code for an airport using the Airport master collection first,
 * falling back to the built-in DGCA/global IATA map.
 */
export async function getAirportCountryCode(iataCode: string): Promise<string | null> {
  const code = (iataCode || '').trim().toUpperCase();
  if (!code) return null;

  if (mongoose.connection.readyState === 1) {
    const dbAirport = await Airport.findOne({ iataCode: code, active: true }).select('countryCode').lean();
    if (dbAirport?.countryCode) {
      return dbAirport.countryCode.toUpperCase();
    }
  }

  if (INDIAN_AIRPORTS.has(code)) return 'IN';
  if (COUNTRY_BY_AIRPORT[code]) return COUNTRY_BY_AIRPORT[code];
  return null;
}

/**
 * Checks whether an itinerary (including connecting segments) is purely domestic within the same country.
 */
export async function isDomesticItinerary(
  origin: string,
  destination: string,
  segments?: Array<{ origin?: string; destination?: string }>
): Promise<{ isDomestic: boolean; originCountry: string | null; destinationCountry: string | null }> {
  const airportsToCheck = new Set<string>();
  if (origin) airportsToCheck.add(origin.trim().toUpperCase());
  if (destination) airportsToCheck.add(destination.trim().toUpperCase());

  if (Array.isArray(segments)) {
    for (const seg of segments) {
      if (seg.origin) airportsToCheck.add(seg.origin.trim().toUpperCase());
      if (seg.destination) airportsToCheck.add(seg.destination.trim().toUpperCase());
    }
  }

  const resolved = await Promise.all(
    Array.from(airportsToCheck).map(async (code) => ({
      code,
      country: await getAirportCountryCode(code),
    }))
  );

  const map = new Map(resolved.map((r) => [r.code, r.country]));
  const originCountry = map.get(origin.trim().toUpperCase()) || null;
  const destinationCountry = map.get(destination.trim().toUpperCase()) || null;

  const countries = resolved.map((r) => r.country).filter(Boolean);
  if (countries.length === 0 || resolved.some((r) => !r.country)) {
    return { isDomestic: false, originCountry, destinationCountry };
  }

  const allSameCountry = new Set(countries).size === 1;
  return { isDomestic: allSameCountry, originCountry, destinationCountry };
}

export interface TravelDocValidationInput {
  isDomestic: boolean;
  destinationCountry: string | null;
  travelDate: Date;
  requirePassport?: boolean;
  passportNumber?: string;
  passportExpiry?: string;
  nationality?: string;
}

export interface TravelDocValidationResult {
  valid: boolean;
  code?: string;
  message?: string;
}

/**
 * Validates travel documents contextually based on supplier/destination rules and provided fields.
 * Does not blindly require passports on every international call unless configured, but always
 * rejects expired or insufficient-validity passports when provided.
 */
export function validateTravelDocument(input: TravelDocValidationInput): TravelDocValidationResult {
  const { isDomestic, destinationCountry, travelDate, requirePassport, passportNumber, passportExpiry } = input;

  if (isDomestic && !passportNumber && !passportExpiry) {
    return { valid: true };
  }

  const hasNum = Boolean(passportNumber && passportNumber.trim());
  const hasExp = Boolean(passportExpiry && passportExpiry.trim());

  if (requirePassport && !isDomestic && (!hasNum || !hasExp)) {
    return {
      valid: false,
      code: 'PASSPORT_REQUIRED',
      message: 'Passport number and expiry date are required for this international itinerary.',
    };
  }

  if (hasNum && passportNumber!.trim().length < 5) {
    return {
      valid: false,
      code: 'INVALID_PASSPORT_NUMBER',
      message: 'Passport number must be at least 5 characters.',
    };
  }

  if (hasExp) {
    const expDate = new Date(passportExpiry!.trim());
    if (isNaN(expDate.getTime())) {
      return {
        valid: false,
        code: 'INVALID_PASSPORT_EXPIRY',
        message: 'Passport expiry date is invalid. Expected YYYY-MM-DD.',
      };
    }

    if (expDate.getTime() <= travelDate.getTime()) {
      return {
        valid: false,
        code: 'PASSPORT_EXPIRED',
        message: 'Passport expires on or before the travel date.',
      };
    }

    if (!isDomestic && destinationCountry && SIX_MONTH_PASSPORT_COUNTRIES.has(destinationCountry)) {
      const sixMonthsAfterTravel = new Date(travelDate);
      sixMonthsAfterTravel.setMonth(sixMonthsAfterTravel.getMonth() + 6);
      if (expDate.getTime() < sixMonthsAfterTravel.getTime()) {
        return {
          valid: false,
          code: 'PASSPORT_VALIDITY_INSUFFICIENT',
          message: `Destination (${destinationCountry}) generally requires at least 6 months of passport validity from the date of travel.`,
        };
      }
    }
  }

  return { valid: true };
}

