interface CachedFlightQuote {
  price: number;
  baseFare?: number;
  adultPrice?: number;
  childPrice?: number;
  infantPrice?: number;
  createdAt: number;
}

const QUOTE_TTL_MS = 60 * 60 * 1000; // 60 minutes
const quoteStore = new Map<string, CachedFlightQuote>();

const pruneExpiredQuotes = () => {
  if (quoteStore.size < 4000) return;
  const now = Date.now();
  for (const [key, val] of quoteStore.entries()) {
    if (now - val.createdAt > QUOTE_TTL_MS) {
      quoteStore.delete(key);
    }
  }
};

export const recordServerFlightQuotes = (flights: any[]) => {
  if (!Array.isArray(flights) || flights.length === 0) return;
  pruneExpiredQuotes();
  const now = Date.now();

  for (const f of flights) {
    const numericPrice = Number(f?.price);
    if (!f || !Number.isFinite(numericPrice) || numericPrice <= 0) continue;

    const entry: CachedFlightQuote = {
      price: numericPrice,
      baseFare: Number(f.baseFare) || undefined,
      adultPrice: Number(f.adultPrice) || undefined,
      childPrice: Number(f.childPrice) || undefined,
      infantPrice: Number(f.infantPrice) || undefined,
      createdAt: now,
    };

    const keys: string[] = [];
    if (f._id) keys.push(String(f._id));
    if (f.airIq_ticket_id) {
      keys.push(String(f.airIq_ticket_id), `AIRIQ_${f.airIq_ticket_id}`);
    }
    if (f.resultSessionId) {
      keys.push(String(f.resultSessionId), `GAPI_${f.resultSessionId}`);
    }
    if (f.nexus_query) keys.push(String(f.nexus_query));

    for (const k of keys) {
      quoteStore.set(k, entry);
    }
  }
};

export const getServerFlightQuote = (
  candidateKeys: Array<string | undefined | null>
): CachedFlightQuote | null => {
  const now = Date.now();
  for (const rawKey of candidateKeys) {
    if (!rawKey || typeof rawKey !== 'string') continue;
    const quote = quoteStore.get(rawKey.trim());
    if (!quote) continue;
    if (now - quote.createdAt > QUOTE_TTL_MS) {
      quoteStore.delete(rawKey.trim());
      continue;
    }
    return quote;
  }
  return null;
};
