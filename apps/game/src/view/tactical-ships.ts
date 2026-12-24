import type { Point } from '@crownmere/simulation';
import { Surface, distance, offset, tint } from './geometry';

const timber = '#694230';
const cloth = '#F8E3B2';

// Local bow is -Y. All trim, deck equipment and rigging stay in the ship's
// original mesh so steering does not require updating any children.
export function tacticalShip(surface: Surface, kind: string, colour: string) {
  const barge = kind === 'barge', swift = kind === 'swift';
  const w = barge ? 1.49 : swift ? .82 : .89;
  const length = swift ? 2.45 : barge ? 2.06 : 1.8;
  const outline: Point[] = [[0, -length], [-w * .72, -length * .7], [-w, -length * .31],
    [-w * .94, length * .56], [-w * .59, length * .88], [w * .59, length * .88],
    [w * .94, length * .56], [w, -length * .31], [w * .72, -length * .7]];
  const scaled = (amount: number): Point[] => outline.map(([x, y]) => [x * amount, y * amount]);
  surface.polygon(outline.map(([x, y]) => [x + .16, y + .09]), .115, '#173E4A');
  surface.prism(scaled(.9), .1, .34, '#563427');
  surface.prism(outline, .34, .57, '#8D542E');
  surface.prism(scaled(1.02), .57, .68, colour);
  surface.prism(scaled(.92), .68, .71, '#C68D52');
  for (let i = 0; i < outline.length; i++) {
    const a = outline[i], b = outline[(i + 1) % outline.length];
    const angle = Math.atan2(b[1] - a[1], b[0] - a[0]);
    surface.box([(a[0] + b[0]) * .489, (a[1] + b[1]) * .489], distance(a, b), .085, .68, .79, '#E0AC67', angle);
  }
  for (const sign of [-1, 1]) {
    const x = w * sign;
    for (const y of [-.38, -.12, .14, .40]) {
      const row = y * length;
      surface.box([x * .91, row], .10, .12, .71, .91, timber);
      if (barge) continue;
      const blade = offset([x, row], sign * .64, .29);
      surface.ribbon([[x * .52, row - .17], blade], .058, .82, '#E0B277');
      surface.ribbon([blade, offset(blade, sign * .29, .12)], .14, .82, '#9C5C34');
    }
  }
  surface.tower([0, -length * .85], .58, 1.08, .11, .073, timber, 6);
  surface.tower([0, -length * .85], 1.08, 1.22, .102, .042, '#E5B855', 5);
  surface.box([0, length * .69], w * 1.35, .29, .73, .93, timber);
  const mast = swift ? 3.13 : 2.05;
  const y = swift ? .19 : length * .69;
  surface.tower([0,y], .70, mast, .068, .046, '#633E2B', 6);
  const flag = tint(colour, 1.26);
  surface.quad([0,y,mast], [.25,y+.53,mast-.04], [.25,y+.53,mast-.5], [0,y,mast-.48], flag);
  surface.triangle([.25,y+.53,mast-.04], [.15,y+1.12,mast-.32], [.25,y+.53,mast-.5], colour);
  surface.tower([0,y], mast-.03, mast+.1, .092, .042, '#EBC171', 5);
  if (barge) {
    for (const x of [-.8, .8]) for (const row of [-.66, .53]) {
      surface.box([x,row], .99, 1.06, .71, 1.06, timber);
      surface.box([x,row], 1.03, 1.09, 1.06, 1.22, colour);
      for (const side of [-.31, .31]) surface.box([x+side,row], .08, 1.1, 1.22, 1.25, cloth);
    }
    for (const row of [-.43,.32]) surface.tower([0,row], .71, 1.28, .23, .21, '#D59140', 8);
  } else if (swift) {
    surface.box([0, y], 2.49, .086, mast-.45, mast-.36, timber, -.48);
    // Convex belly and alternating dyed strips keep the sail legible broadside.
    const corners = (v: number, x: number) => [x * (1.02 - v * .26), y - .51 * x - .45 * Math.sin(v * Math.PI) - .08, mast - .45 - v * 1.64] as const;
    for (let j = 0; j < 3; j++) for (let i = 0; i < 5; i++) {
      const x = i * .4 - 1, v = j / 3;
      surface.quad(corners(v,x), corners(v,x+.4), corners(v+1/3,x+.4), corners(v+1/3,x), tint(i % 2 ? cloth : colour, 1 - .06 * j));
    }
    for (const x of [-.7,.7]) surface.quad([x,.88,.79],[x+.034,.88,.79],[.034,y,2.95],[0,y,2.95],timber);
  } else {
    for (const row of [-.62, .08, .76]) surface.box([0,row], w * 1.58, .24, .73, .83, '#885331');
    for (const x of [-.5,.5]) {
      surface.tower([x,.11], .83, 1.10, .24, .18, colour, 7);
      surface.tower([x,.11], 1.1, 1.21, .19, .08, '#E4B368', 7);
    }
  }
}
