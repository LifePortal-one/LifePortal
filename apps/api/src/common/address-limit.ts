/**
 * LP-375: how often one address may ask for something, counted in this process's memory. For open
 * reads only, where a database write per hit (`SecurityService`, for signing in) would cost more
 * than the read being protected. A restart forgets it, which is fine here.
 */
export class AddressLimit {
  private window = 0;
  private hits = new Map<string, number>();

  constructor(
    private readonly limit: number,
    private readonly windowMs = 60_000,
  ) {}

  /** Counts a hit; false when the address is over its limit for this window. */
  allow(address: string | undefined, now = Date.now()): boolean {
    if (!address) return true;
    const window = Math.floor(now / this.windowMs);
    if (window !== this.window) {
      this.window = window;
      this.hits.clear();
    }
    const count = (this.hits.get(address) ?? 0) + 1;
    this.hits.set(address, count);
    return count <= this.limit;
  }
}
