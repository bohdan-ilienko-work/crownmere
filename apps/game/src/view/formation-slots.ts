import type { Point } from '@crownmere/simulation';

/** Match visible soldiers to free places, leaving their render identities intact. */
export class FormationSlots {
  private readonly x: Float64Array;
  private readonly y: Float64Array;
  private readonly cost: Float64Array;
  private readonly rowPrice: Float64Array;
  private readonly columnPrice: Float64Array;
  private readonly minimum: Float64Array;
  private readonly occupant: Uint16Array;
  private readonly predecessor: Uint16Array;
  private readonly visited: Uint8Array;

  constructor(readonly capacity: number) {
    this.x = new Float64Array(capacity);
    this.y = new Float64Array(capacity);
    this.cost = new Float64Array(capacity * capacity);
    this.rowPrice = new Float64Array(capacity + 1);
    this.columnPrice = new Float64Array(capacity + 1);
    this.minimum = new Float64Array(capacity + 1);
    this.occupant = new Uint16Array(capacity + 1);
    this.predecessor = new Uint16Array(capacity + 1);
    this.visited = new Uint8Array(capacity + 1);
  }

  match(matrices: Float32Array, visible: number, output: Uint16Array, count: number, targetAt: (slot: number) => Point) {
    const known = Math.min(visible, count);
    const { x, y, cost, rowPrice, columnPrice, minimum, occupant, predecessor, visited } = this;
    for (let slot = 0; slot < count; slot += 1) {
      const target = targetAt(slot);
      x[slot] = target[0];
      y[slot] = target[1];
    }
    for (let soldier = 0; soldier < known; soldier += 1) {
      const matrix = soldier * 16;
      const fromX = matrices[matrix + 12];
      const fromY = -matrices[matrix + 14];
      for (let slot = 0; slot < count; slot += 1) {
        const dx = x[slot] - fromX;
        const dy = y[slot] - fromY;
        cost[soldier * count + slot] = dx * dx + dy * dy;
      }
    }

    // One minimum-cost assignment per layout change. Squared distance favors
    // nearby positions and avoids head-on swaps between soldiers.
    rowPrice.fill(0, 0, known + 1);
    columnPrice.fill(0, 0, count + 1);
    occupant.fill(0, 0, count + 1);
    for (let row = 1; row <= known; row += 1) {
      occupant[0] = row;
      minimum.fill(Infinity, 0, count + 1);
      visited.fill(0, 0, count + 1);
      let column = 0;
      do {
        visited[column] = 1;
        const current = occupant[column];
        const start = (current - 1) * count;
        let next = 0;
        let distance = Infinity;
        for (let slot = 1; slot <= count; slot += 1) {
          if (visited[slot]) continue;
          const value = cost[start + slot - 1] - rowPrice[current] - columnPrice[slot];
          if (value < minimum[slot]) {
            minimum[slot] = value;
            predecessor[slot] = column;
          }
          if (minimum[slot] < distance) {
            distance = minimum[slot];
            next = slot;
          }
        }
        for (let slot = 0; slot <= count; slot += 1) {
          if (visited[slot]) {
            rowPrice[occupant[slot]] += distance;
            columnPrice[slot] -= distance;
          } else minimum[slot] -= distance;
        }
        column = next;
      } while (occupant[column]);

      while (column) {
        const before = predecessor[column];
        occupant[column] = occupant[before];
        column = before;
      }
    }
    let remaining = known;
    for (let slot = 1; slot <= count; slot += 1) {
      const soldier = occupant[slot];
      output[soldier ? soldier - 1 : remaining++] = slot - 1;
    }
  }
}
