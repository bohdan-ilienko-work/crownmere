import type { Point } from './atlas';
import type { BattleSide } from './battle';
import { add, compareBattleIds, direction, distance, dot, scale, subtract, tangent } from './battle-navigation';
import type { NavalBattleShip as Vessel, NavalBattleState, NavalOrder } from './naval-battle';
import { NAVAL_SHIPS } from './naval-navigation';

interface Rules {
  radius: number;
  reach: number;
  ticks: number;
  pace(ship: Vessel): number;
  hold: number;
  fits(point: Point): boolean;
  clear(from: Point, to: Point): boolean;
  rate(ship: Vessel, point: Point): number;
  issue(ship: Vessel, order: NavalOrder): boolean;
}

const hull = (ship: Vessel) => NAVAL_SHIPS[ship.kind];
const health = (ship: Vessel) => ship.condition + ship.shield;

function nearest(ships: Vessel[], point: Point): number {
  let gap = Infinity;
  for (const ship of ships) gap = Math.min(gap, distance(ship.position, point));
  return gap;
}

// Both fleets plan from the same observation. Coordinate pressure within a
// side, never by reading the opposing side's pending choices.
export function planNavalOrders(state: NavalBattleState, side: BattleSide, rules: Rules): void {
  const { meeting, approach } = state.spec;
  const rival = side === 'attacker' ? 'defender' : 'attacker';
  const friends = state.ships.filter(ship => ship.side === side && ship.condition > 0);
  const enemies = state.ships.filter(ship => ship.side === rival && ship.condition > 0);
  if (!friends.length || !enemies.length) return;
  const style = state.spec.aiTemperaments?.[side];
  const risk = style === 'aggressive' ? 1 : style === 'cautious' ? -1 : 0;
  const forward = scale(direction([0, 0], approach), side === 'attacker' ? 1 : -1);
  const across = tangent(forward);
  const zone = (ship: Vessel) => distance(ship.position, meeting) <= rules.radius + 1e-8;
  const lead = state.weight[side] - state.weight[rival];
  const losing = state.holdTicks[rival] / rules.hold;
  const inside = enemies.filter(zone);
  const barges = friends.filter(ship => ship.kind === 'barge');
  const threat = new Set(enemies.filter(enemy => nearest(barges, enemy.position) <= rules.reach + 8));
  const escorts = new Map(enemies.map(enemy => [enemy, enemies.filter(other => other !== enemy
    && distance(other.position, enemy.position) < rules.reach).length]));
  const targets = new Map<string, number>();
  const stations: Point[] = [];
  const available = friends.filter(ship => {
    const pending = state.pending.find(p => p.shipId === ship.id);
    if (pending?.destination) stations.push(pending.destination);
    return !pending;
  });
  const eta = (ship: Vessel) => Math.max(0, distance(ship.position, meeting) - rules.radius)
    / (hull(ship).speed * rules.pace(ship)) * rules.rate(ship, ship.position);
  const urgency = (ship: Vessel) => (zone(ship) ? 0 : eta(ship) - (hull(ship).weight - 1) * 8);
  // Station the heavy ships first; in an emergency the nearest interceptor
  // has priority so it can break a capture before the barges arrive.
  const sorted = losing > 0 ? eta : urgency;
  available.sort((a, b) => sorted(a) - sorted(b) || compareBattleIds(a, b));

  function intercept(ship: Vessel, target: Vessel): boolean {
    const keeping = ship.order.type === 'contest' && ship.order.targetId === target.id;
    if (!keeping && !rules.issue(ship, { type: 'contest', targetId: target.id })) return false;
    targets.set(target.id, (targets.get(target.id) ?? 0) + hull(ship).pressure);
    return true;
  }

  function rank(ship: Vessel, enemy: Vessel) {
    const gap = distance(ship.position, enemy.position);
    const ready = gap <= rules.reach && rules.clear(ship.position, enemy.position);
    const assigned = targets.get(enemy.id) ?? 0;
    const remaining = health(enemy) - assigned;
    const pressure = hull(enemy).pressure;
    const saved = hull(enemy).weight;
    const escort = threat.has(enemy) && ship.kind !== 'barge';
    const target = ship.order.type === 'contest' && ship.order.targetId === enemy.id;
    const local = escorts.get(enemy) ?? 0;
    // Remove a gun in the next salvo if possible. Avoid spending every
    // boat's pressure on a hull which another captain has already covered.
    const score = (ready ? 100 : 0) + (remaining <= 0 ? -120 : remaining <= hull(ship).pressure ? 45 : 0)
      + (zone(enemy) ? 10 + saved * (7 + 12 * losing) : 0) + (escort ? 28 : 0) + (target ? 9 : 0)
      + pressure * 3 + (100 - health(enemy)) * (ship.kind === 'swift' ? 0.45 : 0.22)
      - Math.max(0, assigned - 4) * 2 - gap - Math.min(5, local) * (3 - risk);
    return { enemy, score, gap, ready };
  }

  function post(ship: Vessel, point: Point): boolean {
    if (ship.order.type === 'move' && ship.destination && distance(point, ship.destination) < 6) {
      stations.push(ship.destination);
      return true;
    }
    if (!rules.issue(ship, { type: 'move', to: point })) return false;
    const destination = state.pending.find(p => p.shipId === ship.id)?.destination;
    if (destination) stations.push(destination);
    return true;
  }

  // Compare both wings and route cost. Fast craft can use a clear lane
  // around a stronger screen, then turn in on the exposed ship.
  function flank(ship: Vessel, enemy: Vessel): boolean {
    const lanes = [];
    for (const sign of [-1, 1]) {
      const point = add(add(meeting, scale(across, sign * (rules.radius + 6))), scale(forward, 4));
      if (!rules.fits(point) || !rules.clear(ship.position, point)
        || stations.some(p => distance(p, point) < 8)) continue;
      const length = distance(ship.position, point);
      const delta = subtract(point, ship.position);
      let cost = length + distance(point, enemy.position) * 0.6;
      for (let i = 1; i <= 8; i++) {
        const sample = add(ship.position, scale(delta, i / 8));
        cost += length / 8 * (rules.rate(ship, sample) - 1);
        cost += Math.max(0, rules.reach - nearest(enemies, sample)) * (1 - 0.25 * risk);
      }
      if (cost < distance(ship.position, enemy.position) + 32 + risk * 10) lanes.push({ point, cost });
    }
    return lanes.sort((a, b) => a.cost - b.cost).some(({ point }) => post(ship, point));
  }

  // A damaged hull still counts at full weight. Keep it in the circle
  // behind its escorts when there is a safe position to fall back to.
  function shelter(ship: Vessel): boolean {
    const safe = nearest(enemies, ship.position);
    const options = [];
    for (const offset of [-12, 0, 12]) {
      const point = add(add(meeting, scale(forward, -15)), scale(across, offset));
      const space = nearest(enemies, point);
      if (space <= safe + 6 || !rules.fits(point) || !rules.clear(ship.position, point)
        || nearest(friends, point) < 6 || stations.some(p => distance(p, point) < 7)) continue;
      options.push({ point, value: space - 0.45 * distance(ship.position, point) });
    }
    return options.sort((a, b) => b.value - a.value).some(({ point }) => post(ship, point));
  }

  function occupy(ship: Vessel): void {
    if (zone(ship)) {
      if (ship.order.type === 'move' && ship.destination && distance(meeting, ship.destination) <= rules.radius) return;
      if (ship.order.type !== 'hold') rules.issue(ship, { type: 'hold' });
      return;
    }
    if (ship.order.type === 'move' && ship.destination && distance(meeting, ship.destination) <= rules.radius) {
      stations.push(ship.destination);
      return;
    }
    // Leave the near edge clear for slower traffic. A losing fleet crosses
    // the boundary at the closest free berth before trying to break through.
    const lateral = dot(subtract(ship.position, meeting), across);
    const depth = ship.kind === 'barge' ? -9 : 2;
    const preferred = add(add(meeting, scale(forward, depth)), scale(across, Math.max(-18, Math.min(18, lateral))));
    if (losing < 0.25 && rules.fits(preferred) && post(ship, preferred)) return;
    if (ship.order.type !== 'circle') rules.issue(ship, { type: 'circle' });
  }

  for (const ship of available) {
    const ranked = enemies.map(enemy => rank(ship, enemy)).sort((a, b) => b.score - a.score || compareBattleIds(a.enemy, b.enemy));
    const mark = ranked[0];
    const held = zone(ship);
    const alone = friends.length === 1;
    const damaged = health(ship) < 32 - risk * 10;
    const moving = ship.order.type === 'move' && ship.path.length ? ship.destination : null;
    const captureUrgent = losing >= 0.25 || losing > 0 && eta(ship) * rules.ticks + state.holdTicks[rival] > rules.hold * 0.8;
    if (!held && captureUrgent && (mark.gap > rules.reach || distance(ship.position, meeting) < rules.radius + 10)) {
      occupy(ship);
      continue;
    }
    const preserveControl = held && lead > 0 && state.holdTicks[side] > rules.hold / 2;
    if (damaged && (!alone || preserveControl) && !captureUrgent && mark.gap <= rules.reach + 3 && shelter(ship)) continue;
    if (mark.ready && intercept(ship, mark.enemy)) continue;
    if (held) {
      // Equal weight at opposite edges is a stalemate. Fight for control,
      // but never draw the last anchor out of a winning position.
      const contest = ranked.find(({ enemy }) => zone(enemy));
      if (contest && lead <= 0 && intercept(ship, contest.enemy)) continue;
      if (lead > hull(ship).weight && !damaged && ship.kind !== 'barge'
        && mark.gap < 35 + risk * 8 && intercept(ship, mark.enemy)) continue;
      occupy(ship);
      continue;
    }
    if (ship.kind !== 'barge' && !alone && !damaged && !captureUrgent) {
      const screen = threat.has(mark.enemy) && mark.gap < 48;
      if (screen && intercept(ship, mark.enemy)) continue;
      if (ship.kind === 'swift' && friends.some(ally => ally !== ship && ally.kind !== 'swift')) {
        if (moving && distance(moving, meeting) > rules.radius) {
          stations.push(moving);
          continue;
        }
        if (!moving && !losing && distance(ship.position, meeting) > rules.radius + 15
          && flank(ship, mark.enemy)) continue;
        if (mark.gap < 38 + risk * 9 && intercept(ship, mark.enemy)) continue;
      }
    }
    if (inside.length && mark.gap < 30 && zone(mark.enemy) && !captureUrgent
      && !alone && ship.kind !== 'barge' && intercept(ship, mark.enemy)) continue;
    occupy(ship);
  }
}
