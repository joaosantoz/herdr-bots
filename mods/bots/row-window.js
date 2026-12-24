import { div } from "gpui-kit";
import { v_flex } from "gpui-base";
import { settings } from "herdr";

const usualViewport = 800;
const margin = 400;
const closeToEnd = 24;
const exactlyAtEnd = 1;
const restAfterCut = 10000;
const spareSpace = 1000000;
const roundingOfRow = 0.0625;
const rowsToMeasure = 8;
const widthOfLine = 90;
const heightOfLine = 22;
const heightAround = 40;
const longestRead = 20000;
const leastInView = 0.25;
const viewportsToPrepare = 2;
const mostRequests = 20;
const mostReturns = 3;

export const heightOfText = (text) => heightAround + heightOfLine * text.slice(0, longestRead).split("\n").reduce((lines, line) => lines + Math.max(1, Math.ceil(line.length / widthOfLine)), 0);

const zoom = () => settings().zoom || 1;

const atTheEnd = Infinity;
const nothing = { rows: [], drawn: new Set(), fixed: new Map(), lead: 0, gap: 0, groups: [[], [], []] };
const placeOfHold = 1;
const placeOfAsked = 2;
const placeOfEnd = 4;

function partsOf(places, drawn) {
  return places.reduce((parts, { id, start, end }, index) => {
    const isDrawn = drawn.has(id);
    const last = parts.at(-1);
    if (isDrawn || !last || last.isDrawn) return [...parts, { first: index, start, end, isDrawn }];
    return [...parts.slice(0, -1), { ...last, end }];
  }, []);
}

function groupsAround(asked, places, drawn) {
  const partsBetween = (from, to) => partsOf(places.slice(from, to), drawn).map((part) => ({ ...part, first: from + part.first }));
  return [partsBetween(0, asked), partsBetween(asked, asked + 1), partsBetween(asked + 1)];
}

export class RowWindow {
  constructor(scroll, estimate, { gap = 0, top = 0, followsEnd = false } = {}) {
    this.scroll = scroll;
    this.estimate = estimate;
    this.gap = gap;
    this.top = top;
    this.followsEnd = followsEnd;
    this.clear();
  }

  clear() {
    this.heights = new Map();
    this.guesses = new Map();
    this.shown = nothing;
    this.next = nothing;
    this.aim = null;
    this.asked = atTheEnd;
    this.kept = null;
    this.sizeCorrected = null;
    this.hasScrolled = false;
    this.reading = null;
    this.isLastRead = false;
    this.sizeRead = null;
    this.isHeld = false;
    this.isReadingOld = false;
    this.zoom = 1;
    this.isMeasuring = false;
    this.isOnScreen = false;
    this.tried = new Set();
    this.restsUntil = 0;
    this.isAimDrawn = false;
    this.into = null;
    this.keepsPlace = false;
    this.sameRows = new Map();
    this.requests = 0;
    this.returns = 0;
  }

  stopMeasuring() {
    this.restsUntil = Date.now() + restAfterCut;
    this.isMeasuring = false;
  }

  goTo(index) {
    this.aim = index;
    this.into = null;
    this.requests = 0;
    this.kept = null;
    this.sizeCorrected = null;
    this.hasScrolled = false;
    this.isAimDrawn = false;
    this.isMeasuring = false;
  }

  goToEnd() {
    this.returns = 0;
    this.goTo(atTheEnd);
  }

  leaveAim() {
    this.reading = this.kept ?? this.reading;
    this.isReadingOld = true;
    this.aim = null;
    this.into = null;
    this.kept = null;
    this.hasScrolled = false;
  }

  holdStill() {
    if (this.aim !== null && this.isInSpareSpace()) return;
    this.leaveAim();
    this.isHeld = true;
  }

  keepAim() {
    if (this.aim === null) return;
    this.returns = 0;
    if (this.into !== null) {
      this.leaveAim();
      return;
    }
    const end = this.isLastRead ? this.reading : atTheEnd;
    this.kept = this.aim === atTheEnd ? end : this.shown.rows[this.aim]?.id ?? null;
    this.aim = null;
  }

  isAtEnd(tolerance = closeToEnd) {
    return this.scroll.offset().y + this.scroll.viewport_size().height >= this.scroll.content_size().height - tolerance;
  }

  keptIn(rows) {
    const isLast = this.isLastRead && this.kept === this.reading && this.kept === rows.at(-1)?.id;
    return isLast || this.kept === atTheEnd ? atTheEnd : rows.findIndex((row) => row.id === this.kept);
  }

  returnToKept(tolerance = closeToEnd) {
    if (this.kept === null) return false;
    const index = this.keptIn(this.shown.rows);
    const isInPlace = index === atTheEnd ? this.isAtEnd(tolerance) : index < 0 || this.isStillRead(index);
    const size = `${this.scroll.content_size().height} ${this.viewport()}`;
    if (isInPlace && tolerance === exactlyAtEnd) this.sizeCorrected = null;
    if (isInPlace || this.sizeCorrected === size) return false;
    this.goTo(index);
    this.sizeCorrected = size;
    return true;
  }

  measure(id, size) {
    this.heights.set(id, size.height / zoom());
  }

  heightOf(row, previous) {
    if (this.heights.has(row.id)) return this.heights.get(row.id);
    if (!this.guesses.has(row.id)) this.guesses.set(row.id, Math.round(this.estimate(row, previous) * this.zoom) / this.zoom);
    return this.guesses.get(row.id);
  }

  viewport() {
    return this.scroll.viewport_size().height || usualViewport;
  }

  placesShown() {
    return this.place(this.shown.rows, (row) => this.shownHeightOf(row), this.shown.gap);
  }

  place(rows, heightOf = (row, previous) => this.heightOf(row, previous), gap = this.gapOnScreen()) {
    let end = this.top;
    return rows.map((row, index) => {
      const start = end;
      const height = heightOf(row, rows[index - 1]);
      end += height + gap;
      return { id: row.id, start, end: start + height, height };
    });
  }

  shownHeightOf(row) {
    return this.shown.fixed.get(row.id) ?? this.heightOf(row);
  }

  startOf(places, index) {
    return places[index]?.start ?? places.at(-1)?.end ?? 0;
  }

  keepPlace(sameRows = new Map()) {
    this.keepsPlace = true;
    this.sameRows = sameRows;
  }

  sameRow(id) {
    return this.sameRows.get(id) ?? id;
  }

  holdPlace(places) {
    if (!this.keepsPlace) return;
    this.keepsPlace = false;
    if (this.aim !== null) return;
    const above = this.scroll.offset().y - this.shown.lead;
    const now = new Map(places.map((place, index) => [place.id, { ...place, index }]));
    const anchor = this.placesShown().find((place) => place.end > above + this.top && now.has(this.sameRow(place.id)));
    if (!anchor) return;
    const { start, index } = now.get(this.sameRow(anchor.id));
    if (start - anchor.start <= this.shown.lead) return;
    this.goTo(index);
    this.into = above - anchor.start;
  }

  keepPosition(places) {
    const offset = this.scroll.offset().y;
    if (this.into !== null) return spareSpace;
    if (this.aim !== null) return this.startOf(places, this.target(places)) > 2 * this.viewport() ? spareSpace : 0;
    const { lead } = this.shown;
    if (offset <= lead) return 0;
    const now = new Map(places.map((place) => [place.id, place]));
    const anchor = this.placesShown().find((place) => place.end + lead > offset + this.top && now.has(this.sameRow(place.id)));
    if (!anchor) return lead;
    return Math.max(0, lead + anchor.start - now.get(this.sameRow(anchor.id)).start);
  }

  range(places, lead) {
    const viewport = this.viewport();
    const height = places.at(-1)?.end ?? 0;
    if (this.aim === null) {
      const offset = Math.min(this.scroll.offset().y - lead, Math.max(0, height - viewport));
      return [offset - margin, offset + viewport + margin];
    }
    const start = this.startOf(places, this.target(places)) + (this.into ?? 0);
    return [start - viewport - margin, start + viewport + margin];
  }

  near(places, lead = this.shown.lead) {
    const [top, bottom] = this.range(places, lead);
    return places.filter((place) => place.end > top && place.start < bottom);
  }

  toMeasure(places) {
    const [first] = this.near(places);
    const canHold = this.shown.lead > 0;
    const left = places.filter((place) => !this.heights.has(place.id) && !this.tried.has(place.id));
    const above = canHold ? left.filter((place) => place.start < first?.start) : [];
    const below = left.filter((place) => place.start >= first?.start);
    return above.length ? above.slice(-rowsToMeasure) : below.slice(0, rowsToMeasure);
  }

  target(rows) {
    return Math.min(this.aim, rows.length);
  }

  nearestTo(id, rows) {
    const left = new Set(rows.map((row) => row.id));
    if (id === null || id === atTheEnd || left.has(id)) return id;
    const known = this.shown.rows.map((row) => row.id);
    const index = known.indexOf(id);
    return known.slice(index).find((other) => left.has(other)) ?? known.slice(0, index).findLast((other) => left.has(other)) ?? null;
  }

  followRemovedRows(rows) {
    const nearest = this.nearestTo(this.sameRow(this.reading), rows);
    if (this.kept === this.reading) this.kept = nearest;
    this.reading = nearest;
  }

  followZoom() {
    if (this.zoom === zoom()) return;
    this.zoom = zoom();
    this.guesses.clear();
  }

  choose(rows) {
    this.followZoom();
    this.followRemovedRows(rows);
    if (this.isAimDrawn && this.aim !== atTheEnd && this.isReached()) this.keepAim();
    this.followSize();
    if (this.canReturn()) this.returnTo(this.fitsAll() ? Math.max(0, this.keptIn(rows)) : 0);
    const places = this.place(rows);
    this.holdPlace(places);
    const lead = this.keepPosition(places);
    const near = this.near(places, lead);
    const more = this.isMeasuring ? this.toMeasure(places) : [];
    const drawn = new Set([...more, ...near].map((place) => place.id));
    const offset = this.scroll.offset().y - lead;
    const isAbove = (place) => this.aim === null && place.end <= offset + this.top;
    const fixed = new Map(places.filter((place) => !drawn.has(place.id) || isAbove(place)).map((place) => [place.id, place.height]));
    const asked = this.placeOfAsked(rows);
    this.next = { rows, drawn, fixed, lead, gap: this.gapOnScreen(), groups: groupsAround(asked, places, drawn) };
    if (this.aim === null) return;
    this.requests += 1;
    this.scroll.scroll_to_item(this.placeToShow(asked, rows));
  }

  placeToShow(asked, rows) {
    if (this.into !== null) return placeOfHold;
    return asked < rows.length ? placeOfAsked : placeOfEnd;
  }

  canReturn() {
    return this.aim === null && this.isInSpareSpace() && this.returns < mostReturns;
  }

  returnTo(index) {
    this.goTo(index);
    this.returns += 1;
  }

  placeOfAsked(rows) {
    if (this.aim !== null) this.asked = rows[this.aim]?.id ?? atTheEnd;
    this.asked = this.nearestTo(this.asked, rows) ?? atTheEnd;
    if (this.aim !== null) return this.target(rows);
    const index = rows.findIndex((row) => row.id === this.asked);
    return index < 0 ? rows.length : index;
  }

  gapOnScreen() {
    return Math.round(this.gap * this.zoom) / this.zoom;
  }

  finish() {
    this.isOnScreen = this.next !== this.shown;
    this.shown = this.next;
    this.sameRows = new Map();
    this.isAimDrawn = this.isOnScreen && this.aim !== null;
    if (this.isMeasuring) this.tried = new Set([...this.tried, ...this.shown.drawn]);
  }

  draw(content, ending) {
    const [above, asked, below] = this.next.groups.map((parts) => parts.map((part) => this.part(part, content)));
    const group = (parts) => v_flex().w_full().flex_none().children(parts);
    return [group(above), this.hold(), asked[0] ?? group([]), group(below), ending.mt(this.next.gap)];
  }

  hold() {
    if (this.into === null) return div().flex_none();
    const start = this.marginOf(this.aim) + this.into;
    const height = this.viewport();
    return div().flex_none().h(height).mt(start).mb(-start - height);
  }

  marginOf(index) {
    return index === 0 ? this.top + this.next.lead : this.next.gap;
  }

  part(part, content) {
    const { rows } = this.next;
    const row = rows[part.first];
    const outer = this.box(part, row.id).mt(this.marginOf(part.first));
    if (!part.isDrawn) return outer;
    return outer.child(v_flex().id(`content-${row.id}`).w_full().flex_none().on_size_change((size) => this.measure(row.id, size)).child(content(row, part.first)));
  }

  box({ start, end, isDrawn }, id) {
    const height = isDrawn ? this.next.fixed.get(id) : end - start;
    return v_flex().id(`${isDrawn ? "place" : "space"}-${id}`).w_full().flex_none().when(height !== undefined, (element) => element.h(height).overflow_hidden());
  }

  isInSpareSpace() {
    return this.scroll.offset().y < this.shown.lead;
  }

  isBehind() {
    if (this.isInSpareSpace()) return this.returns < mostReturns;
    if (this.shown.rows.some((row) => this.shownHeightOf(row) !== this.heightOf(row))) return true;
    return this.near(this.place(this.shown.rows)).some((place) => !this.shown.drawn.has(place.id));
  }

  isHoldReached() {
    const { rows, lead } = this.shown;
    const distance = this.scroll.offset().y - lead - this.startOf(this.placesShown(), this.aim) - this.into;
    return (distance < 0 && this.isAtEnd(exactlyAtEnd)) || Math.abs(distance) <= exactlyAtEnd + rows.length * roundingOfRow;
  }

  isReached() {
    if (this.into !== null) return this.isHoldReached();
    if (this.aim === 0) return this.scroll.offset().y < this.top + 1;
    return !this.isInSpareSpace() && this.isVisible(this.aim);
  }

  isVisible(index) {
    const { rows, lead } = this.shown;
    const places = this.placesShown();
    const top = this.scroll.offset().y - lead;
    const bottom = top + this.viewport();
    const place = places[index];
    if (place) return place.start <= bottom && place.end >= top;
    return (places.at(-1)?.end ?? 0) <= bottom + closeToEnd + rows.length * roundingOfRow;
  }

  isStillRead(index) {
    const { lead } = this.shown;
    const place = this.placesShown()[index];
    const top = this.scroll.offset().y - lead;
    const bottom = top + this.viewport();
    return Math.min(place.end, bottom) - Math.max(place.start, top) >= Math.min(place.height, this.viewport()) * leastInView;
  }

  isFollowing() {
    if (this.aim !== null) return this.aim === atTheEnd;
    const isReadingAbove = this.kept !== null && this.kept === this.reading;
    return this.kept === atTheEnd || (!isReadingAbove && this.isAtEnd());
  }

  fitsAll() {
    return this.scroll.content_size().height - this.shown.lead <= this.scroll.viewport_size().height + exactlyAtEnd;
  }

  rowInTheMiddle() {
    const { lead } = this.shown;
    const middle = this.scroll.offset().y - lead + this.viewport() / 2;
    return this.placesShown().find((place) => place.end > middle)?.id ?? null;
  }

  followSize() {
    const { width, height } = this.scroll.viewport_size();
    const size = `${width} ${height}`;
    const isResized = this.sizeRead !== null && this.sizeRead !== size;
    this.sizeRead = size;
    if (!isResized || this.aim !== null || this.kept !== null) return;
    if (this.isReadingOld && !this.fitsAll()) this.readPlace();
    if (this.reading === null) return;
    this.kept = this.reading;
    this.hasScrolled = false;
    this.isHeld = false;
  }

  readPlace() {
    const isAtEnd = this.isAtEnd();
    this.isLastRead = isAtEnd && !this.followsEnd;
    if (this.isLastRead) this.reading = this.shown.rows.at(-1)?.id ?? null;
    if (!this.isLastRead) this.reading = isAtEnd ? atTheEnd : this.rowInTheMiddle();
  }

  rememberReading() {
    this.isReadingOld = false;
    if ((!this.hasScrolled && !this.isHeld) || this.fitsAll()) return;
    this.readPlace();
    if (this.followsEnd && this.hasScrolled && this.isAtEnd(exactlyAtEnd)) this.kept = atTheEnd;
  }

  followScroll(cx) {
    if (this.aim !== null && this.isInSpareSpace()) return;
    this.leaveAim();
    this.returns = 0;
    this.hasScrolled = true;
    if (this.isBehind()) cx.notify();
  }

  giveUp() {
    const isAtTheEnd = this.aim === atTheEnd;
    this.leaveAim();
    if (isAtTheEnd) this.kept = atTheEnd;
    this.sizeCorrected = `${this.scroll.content_size().height} ${this.viewport()}`;
    return this.isBehind();
  }

  isNearStart() {
    return this.aim === null && this.scroll.offset().y - this.shown.lead < viewportsToPrepare * this.viewport();
  }

  isNearEnd() {
    return this.aim === null && this.scroll.content_size().height - this.scroll.offset().y < (1 + viewportsToPrepare) * this.viewport();
  }

  rowsNear() {
    const near = this.near(this.placesShown());
    const ids = new Set(near.map((place) => place.id));
    return this.shown.rows.filter((row) => ids.has(row.id));
  }

  advance() {
    if (!this.isOnScreen) return false;
    this.followSize();
    if (this.aim !== null && !this.isReached()) {
      if (this.requests < mostRequests) return true;
      return this.giveUp();
    }
    this.keepAim();
    this.rememberReading();
    if (this.returnToKept() || this.isBehind()) return true;
    this.isMeasuring = Date.now() > this.restsUntil && this.toMeasure(this.place(this.shown.rows)).length > 0;
    return this.isMeasuring || this.returnToKept(exactlyAtEnd);
  }
}
