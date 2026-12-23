export class HeldNames {
  constructor(longestHold) {
    this.longestHold = longestHold;
    this.holds = new Map();
  }

  has(name) {
    return Date.now() < (this.holds.get(name)?.until ?? 0);
  }

  takeExpired() {
    const expired = [...this.holds.keys()].filter((name) => !this.has(name));
    expired.forEach((name) => this.holds.delete(name));
    return expired;
  }

  hold(names) {
    const hold = { until: Date.now() + this.longestHold };
    names.forEach((name) => this.holds.set(name, hold));
    return () => names.filter((name) => this.holds.get(name) === hold).forEach((name) => this.holds.delete(name));
  }
}
