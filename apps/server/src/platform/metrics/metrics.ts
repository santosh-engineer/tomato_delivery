export interface MetricsSnapshot {
  time_to_offer_ms: { count: number; p50: number; p95: number; avg: number };
  time_to_accept_ms: { count: number; p50: number; p95: number; avg: number };
  offers_created: number;
  offers_accepted: number;
  offers_expired: number;
  offers_cancelled: number;
  location_pings: number;
  reconciler_reenqueued: number;
}

function summarize(samples: number[]): { count: number; p50: number; p95: number; avg: number } {
  if (samples.length === 0) return { count: 0, p50: 0, p95: 0, avg: 0 };
  const sorted = [...samples].sort((a, b) => a - b);
  const pick = (p: number) => sorted[Math.min(sorted.length - 1, Math.floor(p * sorted.length))] ?? 0;
  const sum = sorted.reduce((acc, n) => acc + n, 0);
  return {
    count: sorted.length,
    p50: Math.round(pick(0.5)),
    p95: Math.round(pick(0.95)),
    avg: Math.round(sum / sorted.length),
  };
}

export class MetricsRegistry {
  private readonly maxSamples = 2000;
  private timeToOfferMs: number[] = [];
  private timeToAcceptMs: number[] = [];
  public offersCreated = 0;
  public offersAccepted = 0;
  public offersExpired = 0;
  public offersCancelled = 0;
  public locationPings = 0;
  public reconcilerReenqueued = 0;

  recordTimeToOffer(ms: number): void {
    if (ms < 0) return;
    this.timeToOfferMs.push(ms);
    if (this.timeToOfferMs.length > this.maxSamples) this.timeToOfferMs.shift();
  }

  recordTimeToAccept(ms: number): void {
    if (ms < 0) return;
    this.timeToAcceptMs.push(ms);
    if (this.timeToAcceptMs.length > this.maxSamples) this.timeToAcceptMs.shift();
  }

  snapshot(): MetricsSnapshot {
    return {
      time_to_offer_ms: summarize(this.timeToOfferMs),
      time_to_accept_ms: summarize(this.timeToAcceptMs),
      offers_created: this.offersCreated,
      offers_accepted: this.offersAccepted,
      offers_expired: this.offersExpired,
      offers_cancelled: this.offersCancelled,
      location_pings: this.locationPings,
      reconciler_reenqueued: this.reconcilerReenqueued,
    };
  }
}
