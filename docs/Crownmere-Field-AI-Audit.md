# How the Crownmere AI attacks

The table shows attacker wins. On each map, the first series ran the default temperament pair and both versions of aggressive versus cautious, with the sides swapped. On four maps, the default pair duplicated one of those variants. Defenders won all four repeated battles. The 42 results therefore cover 38 distinct conditions.

The second series ran all nine pairings of the three temperaments. Weather, starting rosters, and positions were fixed for each map. Repeating a scenario with the same temperaments produces the same outcome. The two series overlap. Treat the results as benchmark counts rather than probabilities for a human player.

| Terrain | Default and swapped pairs, before | After | All pairs, before | After |
|---|---:|---:|---:|---:|
| Open field | 7/18 | 7/18 | 30/54 | 24/54 |
| Crossings | 1/12 | 5/12 | 6/36 | 15/36 |
| Ambushes | 8/12 | 5/12 | 21/36 | 19/36 |
| Total | 16/42 | 17/42 | 57/126 | 58/126 |

## Where the 26 losses came from

Excluding four repeated results leaves 22 losses under distinct combinations of map and temperaments. Each battle was rerun with the attacker and defender roles switched and the direction of attack reversed. The rosters, positions, and temperament of each army stayed fixed.

* In 13 cases the side assigned to defend won under either setup. These outcomes depend on the assignment. AI tactics matter, as does the need to advance first into open ground or into a narrow passage.
* In 9 cases the original defenders also won as attackers. These maps warrant separate checks of rosters and starting positions. Ballistae make a particularly noticeable difference at Blue Oak and Wolf Ravine.

Several factors can contribute to one defeat. A strong garrison and a mistake in the approach to a bridge can both shape the same battle.

## Map findings

To test the causes, each trial altered one condition in a copy of the battle. Flattening the whole map removed obstacles, cover, and elevation differences. The elevation-only test removed height differences, and the passability test opened normally impassable terrain. Replacing a siege engine with archers kept its location and the same number of units. These changes apply solely to the test copies.

| Map | Wins out of 3, before → after | Wins out of 9, before → after | Observations |
|---|---:|---:|---|
| Great Battle for White Spit | 0 → 0 | 3 → 3 | In the baseline battle the catapult was knocked out before firing. It now fired 10 times. The defenders’ trebuchet also fired more often. Removing elevation differences before the changes yielded two attacker wins out of three. |
| Cavalry at the Foothills | 2 → 2 | 8 → 6 | In an intermediate version, horse archers kept shooting at the bodyguard without dealing damage until the timer ran out. In cautious versus balanced, they now reached a combat unit and lost after 166 s. |
| Clash at the Far Boundary | 0 → 0 | 2 → 0 | In the baseline with elevation differences removed, the attackers won twice in three battles. The defenders have six foot archer units and four spearman units to counter the cavalry flank. The map remains difficult for the attacking AI. |
| Battle for Osokin Road | 3 → 2 | 8 → 8 | The attack often prevails despite facing more units. On the flat test map before the changes, the attackers won once in three trials. |
| Clash in Wolf Ravine | 0 → 0 | 1 → 1 | Removing elevation differences alone changed none of the three outcomes. In a separate test before the changes, replacing the defending ballista with archers brought the attackers from one win in nine to seven. |
| Encounter on Crown Meadow | 2 → 3 | 8 → 6 | The terrain helped the attackers. The defenders won all three baseline trials on a flat map with obstacles removed. |
| Rice Court Crossing | 0 → 3 | 1 → 9 | Infantry in the woods previously fell eight seconds behind. With impassable areas opened in a test, the attack won all three battles. The lead units now approach together. |
| At Willow Bridge | 1 → 2 | 5 → 6 | Missile units in the passage could delay infantry. They now use positions on the bank that preserve a shot. Some temperament combinations still see congestion. |
| Two Armies at Blue Oak Crossing | 0 → 0 | 0 → 0 | Before the changes, defenders won all nine battles even on flat ground. Replacing their ballista with archers on the original map gave the attackers five wins in nine. |
| Hold the Plotinsk Bridge | 0 → 0 | 0 → 0 | Excluding commander bodyguards, defenders have 14 units to 11 and four foot archer units to two. Opening impassable areas changed none of the three outcomes. |
| Shadows at Cloud Cliff | 3 → 2 | 7 → 6 | The attack won all three default and swapped pairings in the baseline, including on the flat test map. Defenders in the woods can shoot first. |
| The Black Fir Grove | 1 → 0 | 2 → 1 | Cavalry attacks into woodland against spearmen. If the bodyguard is visible and the rest of the enemy is out of sight, one unit keeps scouting. In the baseline pairing, defenders won after 112 s instead of 348 s. |
| Shots Beyond the Wheat Field | 3 → 3 | 9 → 9 | Attackers won all temperament pairings before the changes and maintained their three wins in the test with flat terrain and no woodland. |
| Ambush in Silverwood | 1 → 0 | 3 → 3 | Defenders have cover and four archer units to the attackers’ two. On the flat map without cover, the original attackers won three times. Spearmen can now change the angle of their first step near water. |

## Behavior checks

* In the final series, all 126 battles ended with one side routing before time expired. The longest lasted 4 min 18 s. There were two uninterrupted delays exceeding 12 seconds. Defender spearmen waited 19 s in Silverwood, and an attacking unit waited about 13 s at Rice Court.
* In the original 12 crossing battles, the attackers’ average share of time without significant movement or damage dealt fell from 5.9% to 2.5%. The counter starts after three seconds with no movement over three units of distance and no damage dealt. It also captures deliberate waiting. The share of time blocked fell from 9.0% to 8.1%. Some queues still lasted up to seven seconds.
* In Wolf Ravine with aggressive attackers and cautious defenders, archers ran into three friendly units. Between the intermediate and final versions, their longest traffic jam fell from 27.8 s to 8.7 s after a rerouting change. On White Braid with both sides aggressive, the longest jam for spearmen fell from 36.1 s to 8.1 s.
* Across the 14 matches using default temperaments, a first hit on the assigned target at an angle of at least 60° occurred on four maps, up from two. If the target turns to face the cavalry, the hit is excluded.
* Save and resume and replay of recorded orders were checked on all 14 maps. Their final states matched the live simulation.

## Reproducing the benchmark

Run from the repository root. Add a filter such as `-t rice-bridge` to run a single map.

```sh
pnpm --filter @crownmere/simulation exec vitest run --config benchmarks/field.config.ts
```
