# Crownmere

**Mobile Strategy Game Design Document · Design Draft 1.0 · 16 December 2026**

Working title. Single-player offline campaign for iOS and Android. All balance values and performance targets require in-game validation.

## Contents

Section numbers correspond to pages in the illustrated PDF. Rules, coordinates, and screen descriptions can be edited independently of the graphics. The original map data is in `Crownmere-Atlas.json`.

| Sections | Topic | Contents |
| --- | --- | --- |
| 03–05 | [Game Concept](#part-3) | Five lights, a new campaign, and a sample first turn |
| 06–14 | [Campaign](#part-6) | Towns, economy, recruitment, retreat, and victory |
| 15–22 | [Crownmere Atlas](#part-15) | 24 provinces and the transition from the campaign map to the battle site |
| 23–30 | [Six Factions](#part-23) | History of shores, abilities and game examples |
| 31–42 | [Land Battles](#part-31) | Units, orders, morale, assaults, and auto-resolve |
| 43–50 | [Fleets and Trade](#part-43) | Shipyards, naval combat, trade voyages, and blockades |
| 51–58 | [Diplomacy](#part-51) | Relations, treaties, alliances and declaration of war |
| 59–66 | [Generals and Admirals](#part-59) | Biographies, Ranks, Skills, Appointments and Injuries |
| 67–72 | [Opponents and Training](#part-67) | AI intelligence, action selection, and the tutorial campaign |
| 73–83 | [Art, Audio, and Interface](#part-73) | Low poly style, camera, gestures and four layouts |
| 84–96 | [Technology and Performance](#part-84) | Mobile builds, simulation, rendering, and measurement |
| 97–100 | [Production and Validation](#part-97) | Saves, development stages, balance, and acceptance criteria |

<a id="part-3"></a>

## 03. The Fifth Beacon Light

The Toads hold ten towns. Four windows in the lighthouse are already lit. The capital is waiting to celebrate, but three foreign sails have appeared in the shallows by the pier. Commander Gulka has one turn left. She planned to recruit heavy swordsmen with the proceeds from trade. Now she must decide where to send her last two boats.

### What the player gets

Crownmere is a single-player mobile strategy game about the six peoples of the Great Lake. The player runs a faction, negotiates with neighbors, develops commanders’ skills, and leads small units in real time. Victory requires holding at least ten towns at the end of five consecutive rounds. The countdown resets if holdings fall below ten at any point.

The campaign map shows the location of future battles. If two armies meet on a bridge deck, the same deck appears beneath them during deployment. A player who remembers the ford upstream can also find it on the enlarged battlefield if it falls within the battle area.

### Four decisions at the heart of a campaign

| Question | What makes a choice interesting |
| --- | --- |
| Where to go | A coastal town has more ways to earn gold. A hamlet produces reserves that may be needed next round. |
| Who to trust | Your trade partner depends on the same voyages. In five turns, that faction could become the new keeper of the lighthouse. |
| Who will lead the army | An experienced commander keeps relevant skills when the roster changes. A younger commander needs a campaign of their own. |
| When to intervene | Deployment and orders matter in a close matchup. Other engagements can use auto-resolve under the same rules. |

> **Key design test.** After a first defeat, the player can point to where they should have turned, identify the missed opportunity, and immediately try a new plan. A hint on the results screen draws on the campaign log to restore that moment.

## 04. New campaign settings

The first screen offers a short introduction as the Toads or an open campaign. Faction selection shows the home harbor, neighboring factions, the faction trait, and the first two commanders. Players can inspect all 24 provinces before choosing “Start.”

### Starting configuration

| Setting | Default and options |
| --- | --- |
| Platform | iOS and Android in landscape orientation. The same client runs in the browser for play and development. |
| Participants | One human player and one to five AI opponents, with five by default. Each faction is unique. Neutral towns do not count as opponents. |
| Opponent selection | Pick particular neighbors or let the game choose. Automatic selection fills the most distant free capitals first. |
| Difficulty | "Current." For acquaintance - "Calm", to check their plans - "Flood". The terms of victory are the same. |
| Map | One handcrafted lake. The camera starts centered on the home capital with north up. The encounter location determines the battlefield. |
| Pace | Campaign turns have no time limit. In battle, give orders while paused or play at normal or double speed. The game offers to continue from the last save. |

### Selecting neighbors

Each available slot goes to the capital that maximizes the minimum distance around the ring to already selected capitals. Break ties clockwise from the player’s capital. Manual choices take priority. One automatically assigned opponent for the Toads is the Herons. With five AI opponents, all capitals are occupied.

### Expected campaign length

A campaign should fit into several short sessions. The target for initial tests is 45–90 minutes with a mix of tactical battles and auto-resolve. Playing every battle manually may take longer. The game saves battles in progress. There is no overall round limit.

> **New start.** Before replacing the current campaign, show its faction, round, number of holdings, lighthouse lights, and last save time. “Continue” is highlighted by default. Returning to the menu keeps the campaign available.

## 05. A turn from the player’s perspective

After paying upkeep on the first turn, the Toads have 338 gold and 79 reserves. There is no trade agreement in this calculation. Sedgeham lies by the north road. Gulka’s four field units and Burkun’s two Boats are in the capital. The settlement courtyard is empty except for the local guards. The harbor already has a trade voyage scheduled.

### Sample first turn

1. **Scout the terrain.** The player selects Willow Ford. The gate is visible next to town and a small bridge deck is visible on the road. Zooming in reveals two separate ways to cross the water.
2. **Raise a second army.** Recruit light swordsmen at Sedgeham for 55 gold and 12 reserves. They form a new army with its own commander and stay there until the next turn. This leaves 283 gold and 67 reserves.
3. **Choose what to do with the port.** The capital has a free order slot. Add a Barge to the two Boats for 100 gold and 10 reserves. Burkun has no movement points left. Gulka still has 100. This leaves 183 gold and 57 reserves.
4. **Pick a destination.** Gulka heads to the neutral market town. She can stop at the bridge, reach the gate and besiege the town, or enter deployment immediately. The game shows the battle conditions before confirmation.
5. **End the turn.** If the player chooses a siege, the map shows that the army is occupied and marks the gate at “100 → 75” for the next turn. The home port’s trade voyage remains open. The Carps and other factions take their turns.

### If nothing else changes

The Toads still have two towns in the next ledger. From 80 base income and 25 for the voyage, subtract 27 in existing upkeep, 4 for the new unit, and 7 for the Barge. Net income is 67. The treasury rises to 250 and reserves to 81. Each line is visible in the log.

> **Cost of a different decision.** Recruiting a new unit into Gulka’s army in the capital would end its movement immediately. Instead, the player can recruit at Sedgeham and leave the ships free to move. The player should be able to see these options before recruiting on a repeat playthrough.

<a id="part-6"></a>

## 06. Cities and province ownership

The map contains 24 provinces, each with a town. The town’s flag identifies the owner of all land inside the province border. A successful assault transfers the province and its revenue rights.

### What a town provides each turn

| Type | Gold | Reserves | Feature |
| --- | --- | --- | --- |
| Capital port | 55 | 8 | Pier and two security units. |
| Settlement | 25 | 16 | Second town at the start |
| Trading town | 55 | 4 | Income away from the coast |
| Hamlet | 15 | 22 | Highest reserve income |

Each type has six. The status of the capital is assigned to the place. You can own multiple capitals or continue the game without a single one. The captured port retains all functions. Neighboring cities do not change their flags, even if they are cut off from the rest of their faction.

### Starting deployment

Each active faction starts with its home capital and a settlement on its shore. The capital contains a field army with two light swordsmen units, spearmen, and archers. Two Boats share one fleet at the pier. Both groups are at full strength and led by a rank-one commander with no skills. Town guards are tracked separately.

Other towns are neutral. There are 12 neutral towns with six active factions and 20 with two. A neutral capital retains its pier and double guard. Neutrals have no field armies or income and can be attacked without a declaration of war. All active powers start at peace, with relations at 0 and no treaties.

### Intelligence about opponents

The terrain, type and owner of each town, each opponent’s number of holdings, and the length of their victory streak are always visible. Players can always see their own groups. Base sight is 55 paces for towns, 48 for armies, and 60 for fleets. Enemy troops and garrisons are revealed within sight. A last-seen marker remains for two full rounds. Revisiting the empty location in sight clears it immediately.

> The farm gives 14 more reserves per move than the port. The difference is enough for a squad of light swordsmen if the player has 55 gold.

## 07. Rounds and turn order

Every surviving faction gets one turn per round. Players can make decisions on another faction’s turn if attacked or offered a deal. The turn pauses for their response.

### First player

In round one, factions act in order from 1 to 6, skipping empty slots. The starting slot then advances one active faction per round, counting from the faction that opened the previous round even if it has been eliminated. Treaty durations and records of past promises update before the first turn. In a duel, order 1, 4 is followed by 4, 1. A faction may act twice in a row at a round boundary. The panel shows the remaining order and the first faction in the next round.

> When the Beavers play against the Toads and Otters, the first-round order is 1, 3, 6. The second round follows 3, 6, 1. If the Toads lose their last town before their turn, they skip it. The Otters open the third round.

### What happens at the beginning of the turn

1. Check holdings and delivery routes. Collect income and pay upkeep for units and ships. Orders are locked until any gold deficit is resolved.
2. Reduce gate strength at towns this faction is besieging. Repair gates and replenish garrisons in its own unbesieged towns. Enemy blockades affect port services.
3. Grant armies 100 movement points and fleets 120. Restore the right to withdraw. Open recruitment and replenishment in accessible towns and show a summary of changes.

### Player's actions

Treaties can be signed before orders are issued. Each pair of powers can discuss one offer per round. War may be declared later, provided it comes before the first hostile action. A deal has no retroactive effect on a closed ledger.

Alternate recruitment, movement, and encounters in any order. When an encounter ends, the faction whose turn it interrupted gives the next order. The turn order and completed phases persist. Income and movement points already granted are skipped on resuming or loading.

End Turn warns about armies still free to move. Confirming discards remaining movement points. At the end of a full round, unbesieged neutral towns recover and the game checks for victory. The hold condition applies even if only one faction remains. There is no round limit.

## 08. Treasury and upkeep

Each side starts with 260 gold and 55 reserves. Both stocks are common to all cities and are transferred between turns. Before the purchase, you can see the remainder and the forecast of the next move along known delivery routes.

### First turn without losses or treaties

| Article on the open track | Gold | Reserves |
| --- | --- | --- |
| Initial stock | 260 | 55 |
| Capital and settlement | +80 | +24 |
| One-port voyage | +25 | 0 |
| Four-detachment army | −19 | 0 |
| Two boats | −8 | 0 |
| Available for orders | 338 | 79 |

Income is also paid in the first move. A total of 313 gold and 79 reserves are available. Siege from land retains basic income. Each port is counted once. The change of the flag affects the following charges. Past receipts remain in the treasury.

A faction can have one trade agreement. It adds **8 gold** if at least one route to the market is open to each party. If the treaty was signed before the first payment and both routes are open, the faction starts with 346 gold and 79 reserves. The routes are checked again on the partner’s turn.

### What do we pay for?

You get paid right away. From its next turn, each field detachment and each ship will demand full payment, regardless of loss or parking. Garrisons are free. Reserves are needed for recruitment and replenishment. Dissolution after payment is also available in its course for a free group outside contact, siege and blockade. Resources and already paid maintenance are not returned.

### If there's not enough gold

Before decommissioning, show the amount of the deficit and the cost of each squad. The player marks individual squads or ships for dissolution until he can pay for the rest. Confirmation debits the fee and removes selected ones. If the last part of the army or navy has disappeared, its siege or blockade will cease. Income in this course is not calculated a second time.

> After the loss of the port, the farm, 2 gold and three detachments with a fee of 9, 8 and 4 remain. Available 17, requires 21. The disbandment of the squad for 4 completely solves the problem. The farm's reserves are coming in full.

## 09. Recruitment and recovery

The new unit is ready to defend the city. The army that received it will continue to march in its next turn. Therefore, before the long road, it is necessary to decide who will remain for recruitment and who will go out of the gate now.

### The price of a full squad.

| Unit | Gold and reserves | Move. |
| --- | --- | --- |
| Light swordsmen | 55 and 12 | 4 |
| Spearmen | 65 and 12 | 5 |
| Heavy swordsmen | 95 and 16 | 8 |
| Archers | 75 and 12 | 6 |
| Riders | 105 and 15 | 9 |
| Siege wagon | 110 and 18 | 10 |

### One order in town.

Once in a turn in his city, the player adds a full squad with 100 points to the army standing inside. If it is not, a new one is created with a commander. In the port, you can instead order a ship for the fleet at the pier. When there is a shortage of funds or spaces, the button explains the reason. Payment and delivery take place together. The group that received the replenishment remains from 0 points of the path.

### Three types of recovery

- At the beginning of the turn, each position of the garrison free of charge restores 25 points of the lineup to 100. The lost part is formed again with 25 points. Neutrals recover at the end of the round.
- In each city, once a turn, one surviving field squad can add up to 20 points for 5 gold and 2 reserves. Even for the last 3 points, the full price is taken. The result is shown before confirmation.
- Separately, in the port, you can restore up to 20 units of one vessel at the berth for 5 gold per turn. Both paid actions save the recruitment order. The group that received the service loses the rest of the way.

A complete detachment or a serviceable vessel cannot be restored again. Siege covers all three types of recovery and hiring. The blockade covers only maritime services. If the restriction is lifted after the start of the turn, the services will return at the beginning of their next turn. The same rule applies to new properties.

## 10. Places in formation and in the city

The power can hold up to four field armies and up to three fleets. Armies in cities are on the limit. A squad with even one fighter takes up a whole place.

### Where to stay

| Where. | Capacity | Who enters the battle |
| --- | --- | --- |
| In the field | 8 squads | One army |
| In a settlement, market town, or hamlet | 7 field units and 1 garrison unit | One army and spearmen |
| In the capital | 6 field and 2 local | Army, spearmen and archers |
| On the water or at the dock | 4 ships | One fleet |

The city receives one army at the gate, the pier - one fleet. The way to the entrance is paid in full. Places of the garrison remain even with the complete defeat of the guards. You can't release them manually. If there are few seats, you can split up before entering. Neighbors and allies do not fight.

### Transfer of troops

Two armies or two fleets can exchange entire detachments at a distance of up to 8 steps with a free direct path. For the army in the city, the distance is counted from the gate. Costs and points of composition of each part are retained. Two battered squads of the same species occupy two seats after the exchange.

To divide, you need a place within the faction limit and a free access point within a single step. When the merger disappears empty group. In separation, the old commander remains with the original group. New free gets free from the reserve or beginner of the first rank. In a complete merger, the player leaves one commander behind. The second retains experience and waits in reserve until the next move.

For the operation, all initial groups must have movement points and be outside the siege, blockade and contact zones with the enemy. After the operation, all participants have 0 movement points. If one of the groups has already departed, the right of withdrawal is considered to have been exercised by all.

> An army of eight detachments would not have two seats in the capital. Leaving it outside, the player can give the besiegers a separate fight.

## 11. Open movement and encounters

On a 720 x 540 step map, the player indicates any reachable point. Before confirmation, the route, its price in movement points (MP), the remainder and the nearest stop are visible. The army receives 100 MP per move, the fleet - 120. Landing of armies on ships is not available.

### The cost of one step

| Surface. | Army | Fleet |
| --- | --- | --- |
| Road. | 0,7 | — |
| Open land | 1 | — |
| Woodland | 1.5 | — |
| Ford | 2 | — |
| Water. | — | 1 |
| Shallows | — | 2 |

The cliffs and edge of the map are closed. The path is divided into sections of one value. Fractional residues are taken into account completely, only signatures are rounded. The lack of MP stops the group at the last available point. An incomplete order requires confirmation in a new move.

### Boundaries and contact

Neutral lands are open. In peacetime, a right of passage is required to enter a foreign province. At the closed border, the route is cut off. The water outside the pier is public. Friendly and peaceful forces do not create zones of control. Before aggression against a power, it is necessary to declare war. An announcement is always placed in a separate action.

Within 8 steps from the center of the enemy group in its environment, the movement stops. At the city and the port, the countdown is from the gate and the pier. To meet you need a passable segment to the goal. Inside someone else's control zone, the usual move is not to pass. If war has caught a group inside, the usual exit must extend the distance to all the enemies engulfing it. You can walk away from contact or start a meeting for 10 MP. A smaller residue is only enough for movement. An army of wagons alone cannot start a battle and does not hold the field.

### Decision

In the field and on the water, the defender answers first. If he stays, just one application for the account. With two consents to manual combat, the placement begins. The bot gives a person a choice even in his own turn. Fighting between bots is always automatic. In both modes, only these groups are involved, the rules and time limit are the same. With the beginning of the fight, the participants lose the remainder of the MP.

## 12. Withdrawal and pursuit

In the field or on the water, each group can leave once before the battle when attacked. The right is returned at the beginning of its next move. Changing the opponent and the round doesn't update him.

### How to choose a direction

1. Extend the line from the striker through the centre of the defender. On both sides of the continuation is available at 60°. Inside the sector, show all permissible directions and exit point in 24 steps.
2. Check the entire straight line in the group environment, including valid passage rights. The edge of the map, the rocks, the closed border, the water for the army, the land for the fleet or the occupied exit point exclude the direction.
3. Eliminate paths through zones of other enemies of the same medium with a radius of 8. From the initiator and all enemies whose zones already cover the starting point, you can only move out of their radii. The legal path closest to the axis is chosen by default, with equality - clockwise. The player can change direction.

### Will the enemy catch up?

When the centers coincide, the axis takes the last direction of the approach. If there is no corridor or the right is spent, the fight is mandatory. The departed defender uses the right of withdrawal without spending the MP. The initiator pays 10 MP per meeting in any case. Then he chooses a new route. Re-calling requires another 10 MP and re-checking the distance.

> On the straight road, the contact occurred exactly 8 steps away. After the write-off, the attacker had 27 MP left. The defender went straight back 24 steps. For a new contact, you need to go 24 steps for 16.8 MP. With 10.2 left, we can start the fight. On normal land, there would only be 3 left.

### After the start of the fight

When leaving the battle or losing the corridor for survivors check again from the original position of the loser on the map. The axis is directed from the winner to this position. The length and limitations of the corridor are preserved, the former expense of the right does not interfere. If there is no way, the losing group is eliminated. If there is, it leaves with 0 MP and the right of withdrawal used. The winner stays in place without the MP. Exceptions for cities are given below.

## 13. Siege on the map

There is still one master under siege at the town. The owner receives a basic income and retains the province in his series. One besieging army is placed at the gate. Other groups can challenge her place in a separate fight.

### The first approach

From a distance of up to 8 steps from the gate for 10 MP, you can storm immediately or remain under siege. Waiting completes the movement and closes the entrance to the city, hiring, replenishment and repair. The port continues to trade on an open route. While the gate is occupied, a second siege and assault by an outside army are not available.

### When strength changes

The new gate has 100 units. At the beginning of each next move of the besieger to remove 25, another 10 - under a naval blockade by the same power. Waiting is free. Assault in the new turn costs 10 MP even with zero strength. Outside the siege at the beginning of the owner's turn, the gate receives +25 to the limit of 100. Neutrals have repairs at the end of the round.

> The first two checks with the blockade left 65, then 30. If the fleet has left by the third check, there will be 5 left. If the army also leaves on this move, the owner will be able to regain strength to 30 at the beginning of his turn.

### How to lift the siege

- The besieger leaves voluntarily, yields to the meeting, loses the assault, concludes a peace or truce. In any case, lift the siege immediately. The damage caused by the gate is maintained.
- The army in the city can make a sortie without a garrison for 10 MP. The survivors return in any event. Victory liberates the city.
- A group from outside has the right to attack a besieger if it is at war with him. After her victory, the city remains for the owner. A new siege requires another ready army and the right to attack the city itself.

During the assault, preliminary withdrawal is not available. The commander of the army inside leads the garrison only in this battle. Without an army, the guards operate independently. In the absence of defenders, the order "Storm" immediately passes the city. If the besieger has won a field battle at the site of his siege, the status is retained and the remainder of the MP is burned. The attack is available at the next issue of the MP.

## 14. The price of victory and the end of the campaign

At the end of the battle, the map receives the exodus, the remains of the squads and the state of the gate during the assault. On the water, it is possible to lose both fleets without a winner. That's the only outcome of the meeting. Auto-resolve, manual combat and return from saving apply it according to the same rules and only once.

### Transfer of the city

1. To record the experience of commanders, including those who will be injured. Remove zero squads and empty groups. When the protection is won, the survivors remain inside, the owner is the former. The loser stormer walks away from the gate according to the rules of the field.
2. When the attack is won, the former city guard is disbanded. For the surviving field army, check the corridor from the gate to the side of the attacker. If she can't get out, she's out. Change the flag, lift the siege and the blockade. Only after checking the departure to withdraw peaceful guests who have lost the right of passage.
3. Put a new guard with 50 points in each position. It does not require the write-off of reserves. If the victorious army is placed as a whole, it enters the city from 0 MP. Otherwise, everything remains at the start of the assault from 0 MP.
4. Move the fleet of the former owner at the pier to the nearest permissible point of water from 0 MP. When the last city is lost, the owner immediately departs with all the groups, the fleet does not need to be transferred. For the player, it's the end of the game.

### Five marks.

With each transfer of the city, update both ownership counters. Falling below ten immediately erases the accumulated series. At the end of the full round, each power with ten or more cities of its own receives one mark. Union lands are not counted. The composition of the ten can vary.

> The Carps have 11 cities and four marks. The loss of one city retains the opportunity to end the campaign in this round. Another loss erases all four. Even if Carp returns the city immediately, there will only be a first mark at the end of the round.

The fifth mark completes the campaign. If two parties get it at the same time, the owner of more cities wins. With the equality above, the one who previously started the current continuous series in the order of captures in the journal.

<a id="part-15"></a>

## 15. The lake atlas

**24 provinces surround one water area.** The number represents the city and its land. Dark markers with colored rims — ports, small light markers — the rest of the cities. Golden roads speed up traffic. On the open ground, you can freely shorten the path.

### How to read a diagram

The conditional border between the cities is at an equal distance from them. The point on the border itself is classified as a smaller code. Political color appears only on the ground. Water is available to everyone except for berths and stop restrictions. Gold rings near the island mark the approach to the market. The central island with a caretaker is not a province.

The dotted frame in the north is a stretch that will increase when meeting in the middle of the Willow Bridge. In the next three pages, you can map all the cities to the addresses and see how the frame goes into the battlefield.

> In the annex `Crownmere-Atlas.json` coordinates of cities, borders, roads, channels and crossings are given. For a game map, you still need heights and accurate cross-country masks.

## 16. North and east coast towns

Positions are given in steps from the northwest corner. The first coordinate goes east, the second to south. The point of the city is its entrance from land. In the column "Wharf" is an entrance from the water. With the full composition of the game, colored possessions alternate with neutral ones.

| Code and city | Type | Entrance X, Z | Berth X, Z |
| --- | --- | --- | --- |
| P01 · Silt Court | capital | 360, 138 | 360, 160 |
| P02 · Sedgeham | lobster | 292, 66 | — |
| P03 · Willow Ford | bargaining | 438, 66 | — |
| P04 · Honey Mound | farmhouse | 359, 26 | — |
| P05 · Goldwater | capital | 515, 204 | 490, 215 |
| P06 · Luska | lobster | 566, 125 | — |
| P07 · Salt Row | bargaining | 639, 218 | — |
| P08 · Water Lilies | farmhouse | 647, 147 | — |
| P09 · Damhold | capital | 515, 336 | 490, 325 |
| P10 · Woodchip | lobster | 634, 329 | — |
| P11 · Timber Exchange | bargaining | 561, 422 | — |
| P12 · Three Stumps | farmhouse | 648, 391 | — |

### Neighbors and exits

With Toads, the road to bargaining changes meaning twice. The bridge lies on the shortest way from the capital. The upper ford north of the bridge is useful when this road is occupied. Neutral Honey Mound provides reserves, but is far from the port.

Carp sees water between Lighthouse and Zlatoplesque. From Luska, you can drive north to Willow Ford via the outside road. The turn at the water lilies leads to a bargain from sushi. The same unit will not have time to return to the harbor on demand.

Beavers share east side with Carps From Woodchip to the Salt Rows leads the outer dry section. Between the capitals there is a short way by water. The move of the fleet north will leave the southern part of the approach to Damhold open.

> The three market entrances for the northern half of the lake are located at (360, 232), (405, 251) and (405, 289). Entrances are not reserved for peoples. The voyage can use any of the six.

## 17. Cities of the south and west coast

The last three areas close the coastal ring. For each nation, the first two cities belong to him from the start, if he participates in the party. The farm and the farm are always neutral. The names of the cities are retained after the flag is changed.

| Code and city | Type | Entrance X, Z | Berth X, Z |
| --- | --- | --- | --- |
| P13 · Highwater | capital | 360, 402 | 360, 380 |
| P14 · White Braid | lobster | 428, 474 | — |
| P15 · Rice Court | bargaining | 282, 474 | — |
| P16 · Warm Silt | farmhouse | 361, 514 | — |
| P17 · Moss Cape | capital | 205, 336 | 230, 325 |
| P18 · Speckle | lobster | 154, 415 | — |
| P19 · Amber Market | bargaining | 81, 322 | — |
| P20 · Fox Ridge | farmhouse | 73, 393 | — |
| P21 · Seven Isles | capital | 205, 204 | 230, 215 |
| P22 · Still Pool | lobster | 86, 211 | — |
| P23 · Fish Row | bargaining | 159, 118 | — |
| P24 · Cottonsedge | farmhouse | 72, 149 | — |

### Neighbors and exits

Herons start in the south coast bay. White Braid is adjacent to the Forest Exchange, Rice Court faces the lands of Newts. When choosing a target, it is worth checking which of these two shores is covered by the current treaty.

The Newts can go from Krapinka to Rice Court. In the thickets near the Cape, rivals later notice the Newts army. A foreign city is still visible. The availability of the approach to Amber trading is checked according to the usual rules of borders.

Otters from the Quiet Omut are coming out to the Amber Trading from the west. At the Fish Rows, the road is again closed on Sedgeham. The small fleet at Seven Isles chooses between the western shallows and the longer deep-sea route.

> The other three entrances to the market are located at (360, 308), (315, 289) and (315, 251). The only lighthouse stands at (360, 270). Entrances and berths have different identifiers.

## 18. Willow Bridge on two scales

Gulka's army is moving northeast from Silt Court. Two opposing armies find themselves eight steps apart in the middle of the road. The meeting point lies on the axis of the bridge. The arena includes the upper ford, the bend of the river, the thickets of the west bank and both parts of the road.

### Verification of benchmarks

| Object | On the map, X and Z. | On the field, U and V. |
| --- | --- | --- |
| Top left corner | 341, 56 | 0, 0 |
| Centre of the bridge | 401, 101 | 240, 180 |
| Upstream ford | 394, 66 | 212, 40 |
| Bargain gate | 438, 66 | 388, 40 |
| Silt Court Gateway | 360, 138 | 76, 328 |
| Southern edge of the frame | Z = 146 | V = 360 |

Neutral bargaining hit the frame, but his garrison is not involved in the field meeting. The city remains an obstacle with a closed courtyard. If the player wants to change the owner of the bargaining, after the fight you will have to go to the gate again and start the assault.

> The tap on the bridge icon in the battle card puts the same label on both planes. If the crossing has shifted, changed shore or disappeared when approaching, the map assembly is considered erroneous.

## 19. How the battle area is drawn

**Each fight stores a link to the version of the strategic map and a specific window in it.** It is allowed to finish painting on the surface of pebbles, grass and decorative leaves. New roads, obstacles, shelters and crossings do not arise when approaching.

### Building a window

1. To fix the positions of the groups before the battle, the point of their meeting and the direction of approach. In the field, we take the middle of the traversed segment between the centers of the groups. At the assault, the gate point. When you leave the city, you leave the city and you go to the besieger. On the water, the center is adjusted to the available water of the same passageway.
2. Take a rectangle of 120 × 90 steps with the center at this point. The parties are on the axes of peace. When going beyond the limits, move the rectangle inwards while maintaining the size. The meeting point may now be out of the middle of the frame.
3. Select areas of the landscape at the intersection with the window. The curve of water, land masks, width of roads, openings and boundaries of obstacles to take from one initial contours. Cut the segments along the boundary of the window with accurate preservation of intersections.
4. Check the achievability of the placement. If necessary, expand the window first to 150 × 112.5, then to 180 × 135. Recalculate the starting zones from the world coordinates. Changing the window doesn't change the meeting place.

### Two coordinate systems

On the map, the X axis is east, and the Z axis is south. If the window angle is designated X0, Z0, then U = 4 × (X − X0), V = 4 × (Z − Z0). For reverse check X = X0 + U/4 and Z = Z0 + V/4. At a conventional scale, the field size is 480 × 360 tactical units, abbreviated as those. Height is read from a single surface at the same point.

> **At the end of the world.** For a collision in (18, 30), the design angle would be (-42, -15). After the shift, it is equal to (0, 0). The meeting place on the field - (72, 120). The field is not mirrored, rotated or filled with unfamiliar land.

## 20. Terrain players can trust

Permeability is stored separately from decorative models. If the tall grass has closed the view of the player, its transparency changes. The cost of movement, the visibility of the enemy and the availability of passage remain the same.

### Landscape arrangements

| Layer | A single source for both regimes |
| --- | --- |
| relief | A field of heights in increments of one world unit. Inside the triangle, the height is interpolated along its vertices. The steep areas have a clear contour of the rock. |
| Water and shores | Contours of deep places, shallows and riverbeds. Surfaces may have a common boundary. The ripples and light stripes near the shore do not change the depth. |
| Roads. | A strip with a total width of 4 steps. The track runs equally between the same trees on both planes. The price of the road is applicable only to permitted land. |
| Crossings | The bridge deck with a width of 4 steps creates a layer of passage over a narrow channel. A 6-step wide ford has an increased price. Bridges across tributaries are closed to the fleet. |
| Objects | The city has unchanged gates, yard and docking points. Decorative house can be hidden, the boundary of the occupied land is determined by a permanent contour. |

### If several layers match

The edge of the map and the side of the cliff take priority. Next, check the mode of combat and the admissibility of the object, for example, the courtyard. The clearly marked bridge allows a land passage over the water. Brod retains its own price even under the painted rut. On plain land there is a road, then thickets, then the usual covering.

The path grid should give the same answer as the final traffic check. After smoothing the route, we re-check all segments taking into account the width of the group. If the cut corner crosses the water or the closed yard, return the previous section of the path.

> **Control fragment.** The bridge width of 4 steps becomes decking in 16 TU. If after changing the detail, the decor visually leaves 9 TU, we correct the model or remove the ledge. The permeability and visible width must be the same.

## 21. When the standard battle area is too small

The most important tests are narrow straits and approaches to the city at the edge of the map. On a free lawn, almost any placement looks believable. On a narrow strip of land, the error is immediately visible.

### Preservation of the parties to the meeting

The starting lane is placed across the approach. We take the vector from the initiator to the defender. If the provisions coincide, we use the last non-zero section of the route. If it is not, take a direction from the last legitimate point of the group's appearance. The result is recorded before the choice of combat mode.

| Feature | We're checking. |
| --- | --- |
| Two banks in the same lane | You can occupy a side accessible from your starting point without going through the center of the meeting and the enemy’s lane. |
| The precipitator stands by the water. | The lane shifts along the actual road out. If there is a shortage of space, we use an extended window. |
| There's another town within the field. | His enclosed courtyard remains part of the relief. No new members or additional goals. |
| Two flotillas at the port entrance | The center of the dispute remains on the water, the depths do not change. Placement points are projected only into the water associated with this entrance. |
| Hidden Third Party Army | Her location doesn't give you a frame. It does not appear in combat and does not automatically enter it. |

### Last check before points are spent

The placement service is obliged to find positions for both parties. Once expanded, it checks the available points along the approaches passed on its side. If the source card is mistaken, we interrupt the creation of the meeting before the MP is written off, show the cause and save the diagnostic fragment. Compulsory billing won't fix the ripping of the shore.

> Before release, we look for legitimate contacts at all gates, ends of bridges and edges of the navigation grid with the maximum composition. If there is no arrangement for any contact, we change the source map and repeat the check. For the campaign that has already started, we save its version of the map.

## 22. What carries over from battle

Tactical coordinates are needed to show the collision and verify the legality of the movement. The last position of each fighter on the field does not give additional free movement on the strategic map.

### Set up before setting up

| Meeting data | Contents |
| --- | --- |
| Identifications | Campaign number, meeting, round, parties, groups and city if available. The same identifiers remain when downloaded. |
| Landscape | Map version, window X0 and Z0 with dimensions, reference point, approach axis, entrances, gate state and fixed contours. |
| Participants | Squads with lineup points, owners, commanders and admirals, acting skills, faction flags, starting positions and the right of withdrawal. |
| Rules | Balance version, mode, time limit, initial state of the generator, selected positioning and order of sides. |

### Completion without double consequences

1. The simulation releases a single result with the reason for completion, the number of the beat, the surviving groups, the change of the gate and the events for the experience. If there is an exit command, the side that left the field is indicated.
2. The campaign restores the original location of the parties and checks the acceptable corridor of the loser. The transfer to the city, the lifting of the blockade, the change of the flag and the elimination of the faction are executed according to the rules of a particular event.
3. We save changes, zero out the opportunities spent, update the knowledge of participants and a series of possessions. The record of the processed meeting lives in the same preservation. Only then do we close the field.

### Verified repeat

For the same version of the map, the starting placement and the flow of orders, we compare the compositions, time, gate and the final log. Different graphic profiles and accelerated scrolling must give the same state. Two different sets of orders, including stand-alone solutions, can lead to different outcomes.

> If the application is closed immediately after accepting the victory, re-entry must show the already captured city and once issued experience. Duplicate rewards are detected by the meeting ID.

<a id="part-23"></a>

## 23. Five lights over the Crownmere

On the island in the middle of the beach there is a lighthouse with five windows. At the end of the round, the caretaker lights the first window in honor of the power that has gathered at least ten cities under its sign. For each successful test, another one lights up. On the fifth, the banner of the winner is raised above the lighthouse. From now on he shall keep the common fairway and convene the Council of the Coasts.

### What happened to the former guardian?

In the spring, the water carried away the Council house along with the chairs. In the minutes, there is one line about the choice of a successor. Each of the six delegations read it in their favour.

Lighthouse keepers continue to receive cargo from all shores. The island remains common. It cannot be occupied or counted as a province.

### How do you know who is close to winning?

In the lighthouse windows on the map, we show the lights of the current leader in the series. If the series is equal, above is the side with a large number of cities, then with the earlier beginning of the series by log. If no one has a mark, the windows are dark. Each side of the race has its own five windows. As soon as a side has less than ten cities left, its lights go out immediately, even if on the same move it returned the city.

### How factions are structured

Six classes of troops and three types of ships are available to all. Each nation has one permanent bonus operating under its banner. When the port is captured, the local roofs, carvings and berths remain the same. The flag, the color of the market awnings and the sign above the gate change. The passive property of the former owner does not get the winner.

> Before the first move, it is enough to show the carried-away chair, six banners and a dark lighthouse. The replica of the caretaker sounds on top of an already available map. “When I light the fifth fire, come and get the keys.”

## 24. Toads · Silt Court

Toads choose a headman each spring based on how many neighbors respond to his song. Their ambassadors want to move council meetings to shallow water. Then the residents of the smallest backyards will get to the platform. For Toads, it is convenient to begin acquaintance with the management of several infantry detachments.

### Roll Call

In each land battle, light swordsmen and Toads spearmen receive one response. If before the calculation of losses, the morale of the detachment was above 50, and after it became 50 or lower, we add 4 units of morale. We use the supplement before the voyage test. A zero squad is eliminated under any morals.

From 53 to 48, morale rises to 52. The next drop from 52 to 49 goes without a raise. The limit is stored at each detachment and is saved when the battle is loaded. For garrison spearmen, the rule is the same. When the bonus is triggered, two rings diverge once on the card and the note icon disappears.

### The decision on the field

Willow Bridge has two squads of light swordsmen on 52 morals. One already answered the roll call. For a new order at the crossing, the player can choose a second one, and the first one can be given time to get out of the crowd. The opponent sees the missing note on the open card and can continue the dispute over the bridge with the weakened squad. In a completely heavy composition, the property of Toads does not work at all.

### How they look and sound

Salad color #A4C94C, a cut sheet of Water Lilies and a wide trapezoidal head. In light swordsmen, two short cape floors repeat the neckline of the sheet. In heavy, a wide square gate covers the lower part of the head. Above the rows of spearmen, one bright braid of pennant is visible.

The roofs of Silt Court are similar to the bowls nested in each other. There are three hollow reeds between the houses. The first roll call is accompanied by a short triad. If there are several groups at once, the sound is played once.

At the start of the troops Toads leads Gulka with a necklace of seeds. The fleet has its own commander Burkun, who prefers to set the rhythm with his paw on board.

> “Front row, are you here? And the back is singing!

## 25. Carps · Goldwater

Carp walk on land on two pairs of short fins, travel on water on ships and always take a road kettle with them. In Goldwater last winter, there was a dispute whether to consider him luggage or a member of the crew. The Carp Council comes with the idea of having a common cargo arrival board on each bank.

### River Post

At the time of accrual of revenue, each successful Carps voyage leaves in the log a picture of foreign fleets at a distance of up to 12 steps from the chosen trade route. Consider the shortest distance from the center of the group to any segment of the route in the coordinates of the map. You can see the flag, the composition and the last position of the fleet. When crossing several routes in the journal remains one entry per group for this move.

On the map, the mark is provided with the number of the round. The current movement of the fleet outside the usual survey, it does not show. When new data is available, priority is given to them. The voyage that's been disrupted doesn't reveal anything. The port forecast alone does not yield intelligence. An additional payment under a trade agreement does not create a second voyage.

### How much does an old news story cost?

The recording showed two alien boats ten steps from the path. By the time of the next calculation, they may already be standing at another cape. The player chooses whether to check the last place with his fleet or to keep the harbor cover. A neighbor who notices the Carps ships on the map can change his position after their voyage. When all foyages stop, the source of information runs out.

### Silhouette at sunset

Cinnabar #ED6544 and a three scale fan. The tall arc-shaped fin sets the profile. The square gate of heavy swordsmen surrounds the light snout, making it look like a bubble. On the bottoms of swamp beetles, the pattern of scales is laid out in large spots.

Goldwater is recognized by round ceramic roofs, port scales and three discs on the entrance arch. A successful voyage is accompanied by a short ringing of a cup on a saucer.

The first commander Bagrets wears a measuring tape behind his belt. Admiral Iskra keeps a log on round porcelain tablets.

> “I know all about the cargo. What's new on the water?

## 26. Beavers · Damhold

Beavers city square lies directly on the deck above the water. On each board is carved the name of the family that brought it. The Board of Beavers intends to achieve one common standard for the width of bridges. The headmaster Damhold, out of habit, carries with him an exemplary board even to celebrations.

### Duty Crew

When placed in the assault of the city under the control of the Beavers, one detachment of the garrison receives a reserve of protection of 8 units of composition. The choice is automatic. First we take live garrison spearmen, then garrison archers, inside the class we choose a smaller permanent ID. If there is no garrison, the property is missed. The field army in the city does not participate in the selection.

At each calculation, we write off as many units as would be required to be removed from the composition, but not more than the remainder of the stock. The composition and morale dependent on its losses are recalculated according to the remaining damage. The reserve is valid only until the end of the assault. During a sortie, in a field battle and while waiting for a siege, it does not work. The strength of the gate does not change.

### Eight markings on the plaque

The garrison with 60 points receives first 5, then 9 units of losses. After the first calculation on the plate three marks, the composition is still 60. After the second mark is no, the composition is 54. When loading between these calculations, we restore three marks.

The player decides whether to send a field army on a sortie or wait for an assault under the protection of the artel. The opponent can continue the siege, delay the replenishment and force the troops employed in the city to skip events on other shores.

### silhouette

Amber color #E7AA39 and two fastened T-shaped beams are visible on the pediments of houses. The squat Beavers figures are recognized by their flat tail. On the square tent of the siege cart, a large drawing of annual rings, on the oval pane of the swamp beetle, the same graphic in one line.

Commander Klep is recognized by the chips sticking out from behind the ear. Admiral Srub wears a plaque on which he marks successful returns.

> “The council will wait. There's one board that's not in tune.

## 27. Herons · Highwater

Herons keep a log of all spring spills. There are islands that exist only a few days a year. Highwater ambassadors are going to raise the archive to the lighthouse, where it can be seen from each shore. The player for Herons is especially advantageous to plan the routes of several armies in open terrain.

### High Watch

On the strategic map, the basic overview of each Herons field army reaches 54 steps from the center. A conventional army has a radius of 48. There are 55 steps left for the city and 60 for the fleet. The two intersecting view circles combine the visible areas. Their radii don't add up.

When choosing an army, the player sees a thin outer rim of view. It disappears when the camera starts moving with two fingers. The former position of the enemy, fixed behind the edge of visibility, does not betray his subsequent route. The range of the collision and the available orders in tactical combat remain common to all species.

### How to Use Six Steps

There are 51 steps between the two armies. If there are no other observers, the Herons will spot the conventional army before it detects them. The player can save the main group from the disputed city or redirect it while there are still points of the way. The enemy is able to move under the supervision of his own city, receiving a view of up to 55 steps. Another option for the Newts is to keep the army center in the thickets, where the Herons only recognize it from 48 steps away.

### What you can see from above.

Sky color #64BCEB and sloping feather. Herons have long legs and an angled neck. The height of their models is limited by the general silhouette of the class. Archers have their head placed under a hood with two short ribbons. In horsemen, the bend of the neck is repeated with a light border on the oval bottom of the beetle.

The port is recognized by high stilts, trihedral turrets and long light scrolls under the eaves. When the log opens, the paper rustles briefly.

Commander Seaver hides a roll of paper with an unfinished plan of the city under his wing. Admiral Wey got a bunch of old Council seals.

> “Mark this shoal. This was my house last year.

## 28. Newts · Moss Cape

At Newts, it is customary to plant one cane stem in front of the house for each spring lived. From a distance, the old streets look like a forest. The Council of Moss Cape wants to preserve in the general charter the right of settlements to leave thickets near the water. The faction is suitable for a player who likes to choose between speed and stealth.

### Dappled Ridge

If the center of the Newts field army is in the thickets, when checking the visibility of this army, we subtract 6 steps from the radius of each enemy observer. Without the skills of commanders, the ordinary army notices it from 42 steps, the Herons army from 48, the city from 49, the fleet from 54. The distance at the border is already visible. One suitable observer is enough.

We take into account the type of surface in the map data under the center of the army. Separate decorative leaves, the model on the edge of the building and the height of the chamber do not change anything. The road at the place of passage through the reeds is considered to be expensive. The change is valid until the center leaves the thickets. In the city, in battle, during siege and on the water there is no property. The allocated army is shown the icon of the bent stem when the terrain condition is met. This badge doesn't tell you if the enemy is watching her.

### Open edge

The rival is 45 steps from the thickets. While both groups stand, the reed hides the Newts. As soon as they get out on the open path, they get inside the usual view. The path through the thickets costs 1.5 MP per step. You can spend the rest of the turn, bypassing the gap, or appear on it for speed. The enemy can lead the fleet closer to the shore and open a view from the water.

### Plastic traffic

Lavender color #B98AF0 and flat tail helix. The uneven crest consists of three large faces. The swordsman is seen above a short forked cape. In archers, the tips of the comb repeat on the hood. On the map, Moss Cape is recognized by low roofs with curved corners and spiral decking above the pier.

The commander of the curl weaves bookmarks for the city archives. Admiral Ryasky has a wooden dragonfly with swinging wings on his shoulder.

> “The quietest place on our street is where there are more neighbors.”

## 29. Otters · Seven Isles

Otters record family stories on long tapes and hang them between seven islands. In the autumn, the order of the chapters has to be changed, otherwise the reader will get wet before he reaches the end. The Seven Isles candidate promises to bring back the practice of away meetings to the Council. Otters especially value areas where different waterways lead to the same target.

### Shallow Waters

In tactical combat, the Otters have 60 percent of their base speed. The normal coefficient for other factions is 50%. When entering and exiting, take into account the traversed part of the path on each surface. Acceleration does not work in deep water. The campaign map still costs 2 MP per step, as it does for other fleets.

| The ship. | Speed is stranded in others | Abandoned by the Otters |
| --- | --- | --- |
| Boat | 7 TU/s | 8.4 TU/s |
| Barge | 5 TU/s | 6 TU/s |
| Swift | 11 TU/s | 13.2 TU/s |

### Solution at the fork

To the disputed circle, you can walk 60 TU on shallow water or 110 TU on deep water. With free passage, the Barge Otters will run aground for 10 seconds, bypassing 11. The barge of the opponent will have to spend 12 seconds stranded or the same 11 on a roundabout. The decision depends on the actual position of the coasts and ships. In a straight deep strait, the Otters have no advantages. Moving the meeting there is beneficial to their rival.

### Low landing.

Turquoise #23B6A1 and double wave on a light field. Otters have light cheeks, a wide nose and an elongated body. In light swordsmen, the wave diverges on the two halves of the cape. On the awning of the cart, she walks along the edge. There's a striped stern on the ship. Coinciding outlines of the general models allow you to recognize the type of vessel in the color of any fraction.

Around the pier are low roofs, decking at different levels and drying poles with ribbons. In the distance between the poles, we leave two broad strips of fabric.

Commander Laska remembers all seven chronicles by heart. Admiral Dodger wears a ribbon on his wrist, which always breaks in the most interesting place.

> "Let's go through the shallow. By the end of the chapter, we shall be in time.”

## 30. Properties of the Six Nations

The first acquaintance with the properties of factions takes place on the selection screen. Under the portrait, the player sees one action and the condition of its application. By pressing, a numerical example opens. The modifiers of the commander and the admiral are shown in separate lines.

### Checks without commanders' skills

| Faction | Properties | Reference condition |
| --- | --- | --- |
| Toads | Roll Call | In L, moral 51 turns to 50 and becomes 54. Repeat transition leaves 50. |
| Carp | River Post | The fleet is 12 steps away from the path and 12.1 steps away. There's no picture without the voyage. |
| Beavers | Duty Crew | Of the total 11 units of losses of the selected garrison are 3. The rest take their losses in their entirety. |
| Herons | High Watch | At 54 steps you can see a conventional army. At a distance of 54.1 steps, observation is lost. |
| Newts | Dappled Ridge | A conventional army at 45 steps loses its track in the thickets and finds it on the road. |
| Otters | Shallow Waters | Boat in 5 seconds on the ground passes 42 of those. On the map, the price of the step remains 2 MP. |

### How to check the balance of starting places

For each pair, we conduct two mirror tests on the same version of the map. In the second, we change the powers in places through a test setup. Preserve compositions, orders and order of course. Then we repeat both tests with the properties turned off and compare the difference in the result.

In the campaign, we record the number of positives per round, the deadline for obtaining the tenth city and cases of zeroing of the series. Separately check the game with one and five opponents. For example, Carps in an almost empty water area may not have a single useful record for the entire batch.

> **Inheritance check.** The Beavers took Silt Court. In the next assault, the artel is available to local spearmen. Roll-call Toads in the captured city is missing. The roofs of the Silt Court have retained the shape of the bowls.

<a id="part-31"></a>

## 31. Army composition

The player assembles an army of one or more units, a maximum of eight. Each detachment has its own card, current order and reserve of points of the composition. Thirty light swordsmen and one siege cart together occupy two seats.

### The price of a seat in the army

In the hiring column, gold is listed first, then reserves. The content is written off in gold for its own move. The value of N determines the number of visible figures with a full composition.

| Class class. | N | Recruitment | Contents |
| --- | --- | --- | --- |
| L - Light swordsmen | 30 | 55 / 12 | 4 |
| P · Spearsmen | 24 | 65 / 12 | 5 |
| H - Heavy swordsmen | 20 | 95 / 16 | 8 |
| B · Archers | 20 | 75 / 12 | 6 |
| R · Riders | 12 | 105 / 15 | 9 |
| S · Siege wagon | 1 | 110 / 18 | 10 |

### How to read a card

**Composition C** It is stored in an integer from 0 to 100. On the screen you can see N × C / 100 figures with rounding up. At C = 0, the squad is out. The cart remains one model until it is removed. In the rider, the swamp beetle along with the rider is considered one figure.

Any unit L, P, H, B or R with a positive composition and morale is considered to be combat-ready. The wagon needs an escort. A group of wagons can move on the map, but cannot start a fight and does not hold the field on its own.

The garrison takes seats in battle and in the city. In the capital with two garrison detachments, there are six more places. The neighboring army is waiting for a separate clash. Even in a defensive alliance, in one battle, each side has only its own composition. The commander of the field army does not occupy a place in the ranks.

> **Starting Army.** Two Ls, one Ps and one Bs produce 104 pieces and cost 19 golds per move. After the fight, P had 63 points left. Its 24 × 63 / 100 = 15.12 are rounded to 16 figures. On the map, P still has 63 points, he occupies one place.

## 32. Stats for the six unit classes

The squad has four permanent parameters. Speed is indicated in tactical units per second on normal land. In the A/D pair, the first number sets the force of action, the second - the protection. Before each fight to the original morale M add the current bonuses of the commander.

### Basic values

| Class class. | Speed | A / D | Morale |
| --- | --- | --- | --- |
| L - Light swordsmen | 12 | 11 / 2 | 70 |
| P · Spearsmen | 10 | 10 / 3 | 75 |
| H - Heavy swordsmen | 8 | 13 / 5 | 85 |
| B · Archers | 11 | 8 / 1 | 60 |
| R · Riders | 18 | 12 / 2 | 70 |
| S · Siege wagon | 7 | 0 / 2 | 60 |

### Interactions

- **L** It gets +2 to A versus P. You can pair P with L or H. Choosing an L saves 40 gold and four reserves on hiring.
- **P** Gets +5 to A versus R. For a new opponent, the amendment is recalculated.
- **H** It has the greatest protection and morals. The transition to the next site with a length of 24 takes him three seconds on flat land.
- **B** It's up to 56. If there is an available enemy unit within a radius of 10 TU, B can select only such a near target and uses A = 3.
- **R** Gets +3 to A versus B. On a plot of 24, that rider takes 27 ticks, just over a second.
- **S** It's interacting with the gate. Against squads, the cart always gives zero, even in a favorable position.

A pair of classes makes exactly one correction from the list. Color, size of figures and their number do not change the parameters. Here and in the following calculations, the basic values are shown before the use of the commander's skills.

> The total P versus R starts with A = 15. If R is changed to H, A is 10 again. The defense D of the new target is 5 instead of 2. Both changes can be seen in the details of the contact.

## 33. Deployment

There's time before hand-to-hand combat. On the screen, you can already see the real section of the map, your positions, the meeting point and the boundaries of the available area. North stays up. The direction of the approach determines on which side of the field each army will appear.

### Where to start.

In the field from the meeting place, we postpone 80 TU along the axis of approach in both directions. At these points lie the centers of two lanes 120 TU across the movement and a depth of 40 TU. One is equal to a quarter of a card's step. During a sortie, the role of the attacker is received by the army that left the city.

In the assault, the starting point is the gate. The outer lane belongs to the attacking side. The defender is placed in the courtyard and on the inside of the gate. Even with a zero-strength gate, you can't start on the other side of the threshold.

1. Eliminate impassable land and areas without a path to the meeting place or your side of the gate. From the starting point of the army to the position must be reached without crossing the meeting place.
2. Place in the available space of the detachments with a radius of 4 TU. Neighboring sites may touch. If there is a shortage of space, continue the strip deep into your side in 4 increments, if necessary, expand the general window of the map.
3. Automatically place all units. A person can drag the card to a illuminated place or change two positions with a touch. The arrow shows the direction of the gaze, it can be rotated before the start.

### Readiness

The opponent fixes the arrangement to the permutations of a person. The “Reset” button returns the original version. "Start" opens both positions, turns on the timer, and leaves the man's squads an order to "hold" until the player decides otherwise.

> **Willow Bridge.** A part of the far shore fell into the strip. It can only be reached through the meeting place. This game is excluded from the starting area. The squad, released there with a finger, returns to its former place.

## 34. Orders and unit autonomy

Touching a figure or card selects a squad. You can assemble a group by moving your finger on neighboring cards or touching in the “Group” mode. Touching the ground sets the point of movement, touching the enemy is the goal. Another order can be given immediately, including on pause.

### Four orders.

| Orders. | How the squad works |
| --- | --- |
| Move | Towards the marked point. Upon arrival or meeting with the enemy on the way goes to "Keep". |
| Attack | Follows the chosen goal to the permitted distance, acts and, if necessary, follows further. If the target is out, it stays in place. |
| Hold on. | Stops, maintains direction and selects an available opponent within range. It doesn't get out of position on its own. |
| Back | Try to pass up to 20 TU to his side of the field, then hold a new point. It doesn't work on the way. A meeting with the enemy behind stops the squad and includes "Keep". |

### When the order is passed

Before the finger is released, you can see the route and the end places. The cards show who will accept the team and who will keep the previous task. If the target is unavailable, the card shows the reason, and the previous order is saved. For example, the wagon will miss the command to attack the squad. The rest of the group will do it.

The command takes effect at the beginning of the next bar. At pause, the last permissible command of each squad replaces the previous one. Prior to resumption, you can remove the changes and return the old orders. At 2x, the rules are the same.

> **Departure and exit.** Team "Back" is changing the place of the squad in the current fight. It does not spend the right to move away on the map. For the surrender of the field by the whole army there is a separate button "Get out of battle". Before confirmation, the game shows where the survivors will go and which groups will be lost.

## 35. Traffic and bottlenecks

The order specifies the destination for the center of the unit. Each figure strives for its place next to it. In the calculation of the path, the common platform of the detachment participates. Visually, a straggler will not delay the entire column and will not prolong contact.

### The price of the terrain

Each 50 ms tick gives a unit **speed / 20** movement units. One tactical unit costs 1 on open land, 0.7 on a road, 1.5 in brush, and 2 at a ford. When crossing into a new terrain type, spend the remaining movement at its rate. A unit stops at its destination.

The path with the lowest total price is selected on the passable area. At an equal price, preference is given to the shorter one, then to the route with the smaller number of the first different point. The total cost of the path and the speed of the detachment set the time of movement. On the map, MP campaigns for this path are not spent.

### Closely

- In the open area, the radius of the site is 4 TU. In the lumen width from 4 to 8, it is compressed to half the width. At the exit, the radius is restored as the space is freed. Passage's closed 4 times.
- The group shares a common destination. The nearest vacant place is received by the detachment with the shortest path, further as the permanent number increases. The rest are shown the neighboring vacant seats.
- In a busy passage, the one who has already entered keeps the queue. At the same time, the group with a smaller number is the first to enter. The others are waiting at the entrance. After a second without moving, they check the round. If it is not, show "The path is busy" and repeat the test in a second.

> **A short way through the thickets.** Direct to point 24 TU in the thickets, bypassing 40 TU roads. The price of the routes is 36 and 28. Squad H picks the path and arrives in 3.5 seconds. The visual structure can shrink on the bridge, the speed on its surface remains the same.

## 36. Contact and target selection

The range is counted between the centers of the sites, the border is included. You can identify the target by highlighting her card and a thin arc on the ground at the selected detachment. Checks take place after the movement of all groups on the beat.

### Who's available

| Conditions | Decision |
| --- | --- |
| L, P, H or R | Selects one target no further than 10 TU. |
| B | Up to 56. If there is a goal within 10, choose among the neighbors. |
| S | It can only operate at the gate. It remains an available target as long as it is involved in combat. |
| Barrier | A rock, wall or closed gate on the section between the centers excludes contact. Water and thickets do not close the view. |

### What the squad picks

When "Attack" squad acts on the label of the player. If B has a mandatory near-term goal, its previous mark is retained until release. When holding, the nearest available opponent is selected. Equal distances allow a smaller permanent number. Runners and dropouts are excluded.

"Go" stops when the nearest opponent at a distance of up to 10 TU is ahead on the way. "Back" allows you to move away from contact. You can't move through a busy area. If the purpose of the order "Attack" has become unattainable, the detachment goes to "Contain" with the mark "No way".

### Direction

In motion, the squad watches along the way. When "Back" retains the previous reversal. Stopping at the order "Attack", turns to the target. With "Keep" the direction is maintained. If the center of the active squad hits the back half of the target circle, it gets +2 to A. Points on the dividing line do not give a bonus.

> Mark B is in 32 TU. At 9, there's another rival. As long as it is near, B acts with A = 3. With the departure of the opponent for 10, those return to the mark with A = 8. Changing the goal by itself does not remove points.

## 37. Losses and morale

Every two game seconds, on cycles 40, 80, 120 and beyond, the squads simultaneously act on the selected targets. At the beginning of this calculation, the positions, composition, direction and orders of all participants are recorded. Within the interval, the contacts can be broken or changed.

### How many points does the squad take off?

For each available contact, take A, adjusted for a pair of classes and position. The force depends on the current composition of the C active unit. Defense D belongs to purpose.

**Force = A × (100 + C) / 200. Loss = downward rounding force minus D, minimum 1.**

The unit is guaranteed only when the actual impact. Moving towards the target, leaving the radius, lack of free view and the attempt of S to influence the squad give zero. There is a separate rule for the gate.

### Outcome for purpose

1. Add up the impacts of all sources. Reduce the shield first. The remainder of the losses is in the composition. The reserves of the faction and the skill "Logistics" add up. For the chosen Beavers garrison, this is up to 8 + 3 = 11. Limit losses to the remaining C target. Let's call the actual glasses taken off X-magnitude.
2. If X is positive, remove 0.75 × X from morale with rounding up. Add to the drop 4 if there is at least one contact at the back and 2 if there are two or more sources. Each supplement is used once per calculation.
3. At C = 0, remove the squad. For survivors, check out the Toads roll call. It gives L and P +4 at the first transition from M above 50 to 50 and below. Only then limit the scale to a range of 0-100. At M = 0, the squad runs, stops taking up a place on the field and no longer takes orders in this battle.
4. Publish all new values at once. Even the detachment, eliminated on this beat, manages to produce its already calculated impact.

> The garrison had 5 shield points left. Two effects of 2 give X = 0. The loss of composition and morale is zero, one point is left on the shield. On the next single impact on 5 points in the usual position X = 4, morale drops by 3.

## 38. Four rounds of the same engagement

L and R Otters and the last P Carps came together. For zero in the table, take the moment immediately after the 40th second of the fight. By the next mark, all three units had made contact. Commanders without skills. L has 80 lineup points after the previous fight. R and P start at 100. Then all three units hold positions. L is in front of P and R is in its back semicircle. P is closer to L and chooses to target it.

### First mark in second.

- L gets an increase of 2 for a pair with P. Force 13 is multiplied by 180/200 and rounded down to 11. Protection P is 3. L's contribution is 8.
- R gets 2 for position. At full composition, the contribution is 12 + 2 − 3 = 11.
- P removes from L exactly 10 − 2 = 8. The state of P at the time of its action is still complete.

The sum of P's loss is 19. The moral fall is 15 for losses, 4 for position R, and 2 for second source. We get 75 - 21 = 54. L's morale drops by 6. For R, both indicators remain the same.

### What will happen without new orders?

In the last two columns, first the remaining composition is given, then the morale. For each line, take the values from the previous one, all positions are saved.

| One second. | L and R's contribution to P's loss | P · C / M | L · C / M |
| --- | --- | --- | --- |
| 0 | Started | 100 / 75 | 80 / 70 |
| 2 | 8 + 11 | 81 / 54 | 72 / 64 |
| 4 | 8 + 11 | 62 / 33 | 65 / 58 |
| 6 | 7 + 11 | 44 / 13 | 59 / 53 |
| 8 | 7 + 11 | 26 / 0 | 54 / 49 |

After eight seconds, in the 48th second of the fight, P loses another 20 morals. The result of 13-20 is limited to zero. Since the Carps no longer have combat-ready groups, the field is taken over by the Otters.

> **Checking the results.** There's a way out on the map. P saves 26 points, which means that in the next fight he will come out with seven pieces and the original morale of 75. When the path is closed, the same tactical result means the loss of the group.

## 39. How battles end

The fight has one result. After each stroke, the game checks both sides, then the target of the assault and only after that the hours. If the last action decided the fight exactly at the time limit, the result of the action falls into the report.

### How to Choose a Winner

1. The attacker has no combat-ready detachments left - the defense wins. The rule includes the simultaneous disposal of both parties. A lone cart doesn't change the result.
2. The defense has no combat-ready detachments - the attacker wins. With an empty city, the Storm team immediately transfers the city, the placement is missed.
3. In the assault, a continuous countdown in the yard is completed - the attacker wins even with the surviving defenders.
4. If time runs out, the defender wins. Field battles last 180 seconds, or 3,600 ticks. Urban battles last 240 seconds, or 4,800 ticks. A sortie uses the field battle rules.

### Is it possible to leave earlier?

The “Get out of battle” button in the pause menu shows the forecast. Upon confirmation, the side concedes the field immediately, until the next stroke. To surrender the defense of the city means to hand over the city. The garrison will be dissolved. When canceled, the previous orders and the time regime are restored.

### What's left in the report?

Next to the winner, show the exact reason, time and condition of exit. In two lines on the sides - the original and the surviving composition. Separately indicate the parts that survived the fight, but dropped out due to the lack of a corridor. When you touch a line, the camera moves to a place on the map.

### Where are the survivors returning?

The winner will have all groups with a positive composition, including those who applied for voyage. Losing field teams need an accessible 24-step corridor on the map. In his absence, they're out. The armies that finished the battle remain without the MP. There is a return for the gate.

> **Last bar.** At 180 seconds, the only L opponents lost all morale at the same time. Both groups retained part of the composition. Victory is recorded on defense. Her L stays in the army. The conceded field L tries to withdraw, even if his army has already left before the battle in this turn.

## 40. Siege from both sides

During the siege, each turn of waiting brings the next test of victory closer. The defender retains the city, its basic income and a place in his tenure series. He can't recruit and replenish troops inside. The attacker has one of four possible field armies.

### Solution at the gate

The map of the city next to the strength from 0 to 100 shows the possible decline to the next proper stroke of the besieger and the known forces inside. For 10 MP from a distance of up to 8 steps, you can immediately storm or stay. There is no second write-off at the immediate transition to the assault. In subsequent moves, the wait is free, a new assault costs 10 MP.

At the beginning of his next turn, the precipitator removes 25 strengths. Another 10 lifts the current blockade of the port by the same power. The check is repeated at each next start of the turn. A single land siege does not cancel a sea voyage.

### Three ways to meet precipitators

| Action | Where the fight goes. | The consequence |
| --- | --- | --- |
| Wait for the storm | At the gate and in the yard. | The garrison and the army inside are defending together. |
| Foray for 10 MP | On the way to the gate | A field army is coming out. The garrison remains, the survivors return to the city in any case. |
| Help outside. | The meeting place on the map. | One army is engaged in a separate field battle. If the besieger leaves, the siege is lifted. |

Defeat on assault removes the siege. The gate retains the remaining strength. At the beginning of the owner's turn without a siege is restored 25, a maximum of 100. In neutrals, recovery is checked at the end of the round.

> To the fifth mark, the defender had one round left. The gate has 30 points, the attacker has an active blockade. The wait will remove the last 30 points by the next move, and the victory test will pass earlier. The attacker has the decision to immediately assault.

## 41. Gates, siege wagon, and courtyard capture

The attack lasts up to four minutes with the opening of the gate. Closed doors block the path and exclude contact between the parties. Outside, the player assigns the task to the squads at the gate, inside the defender distributes seats in the yard.

### How to open the passageway

To work at the aisle, you need to select "Attack" and touch the gate. The unit occupies the nearest free place in range from the outside. At each common two-second mark, the deposits of detachments are added up, which are already in place and keep the order. The distance is measured to the gate mark.

| Who is acting? | radius | Takes off the mark. |
| --- | --- | --- |
| L, P, H, B or R | 8. | 2 points |
| S · Carriage | 14. | 10 points. |

For this task, a positive composition and morale are enough. Protection, position and class of the target in the calculation of losses are not involved. Only the action with the gate is counted. At zero, the passage opens until the end of the battle. From the next tack, ordinary detachments with completed orders go to the court. The wagon stays in place.

### Who gets the city?

For each city, the author places the center of the courtyard at 32 TU outside the gate along the internal normal to the wall. Make sure it's accessible through the aisle and surrounded by free land. The circle of the courtyard with a radius of 16 TU is turned on with open gates. At the end of each cycle, site centers are checked. To capture, you need at least one combat-ready attacker inside and no combat-ready defender. The border enters the circle. Carts and running don't occupy him.

Each qualifying tick adds a unit. If the circle is empty or contested, the counter returns to zero immediately. The victory comes at the mark of 200 ticks in a row, after exactly 10 seconds of control. The departure of the last defender from the fight gives victory earlier.

> 30 points at the gate. The wagon and three conventional units are already within range. For two marks, 16 and the remaining 14 are removed. Without the wagon, three squads will spend five marks. In both cases, the court has its own countdown. The defender's entry on the 199th bar interrupts him.

## 42. One battle in two modes

Auto-resolve transfers both sets of cards to tactical bots. The same detachments pass through the same section of the map, open the gates and argue for the yard. The rendering is disabled, so the fight can be calculated faster than the game time.

### Who chooses regime?

First, the field defender decides whether to take advantage of the available withdrawal. If the collision takes place, just one application for the count. Against a human bot always allows manual combat, including when he attacked. Meetings of two bots and bot fights with neutrals are allowed automatically.

### If the calculation takes time

Upon confirmation, immediately close the re-entry. After 250 ms, show the meeting place and progress in game seconds. In a long calculation, periodically transfer control to the interface. After folding, continue with the saved tact.

### What it takes to repeat

1. Preserve the description of the battle until the placement **BattleSpec**. It includes the type and place of meeting, the direction of approach, the boundaries of the site, the parties and their permanent rooms, classes and composition, the garrison, the gate and the yard point. Add the current properties of the factions and commanders, the version of the rules and the initial state of the generator.
2. Place both sides in permitted positions. Record the first commands before moving. Then, every five ticks, both bots receive the same time frame and independently select orders. Tactical time moves in steps of 50 ms.
3. Write down orders with the tick number, changes in composition and morale, opening the gate, ending the fight and the reason. To view it is enough to repeat the recorded commands on the initial state. No further bot decisions are required when viewing.
4. Give the campaign a single result with a meeting number. Re-viewing does not promote the commander and does not change the owner of the city a second time.

> **Reproducibility check.** Launch the assault automatically. Then play his commands at 1× and 2× with a pause before opening the gate. Verify the opening stroke, the first yard lesson, the remnants of the composition, morale, the winner and the completion tact. The manually modified order begins a different version of the fight.

<a id="part-43"></a>

## 43. Why maintain a fleet

**Even one open port pays for the maintenance of several ships.** With the launch of two boats, the successful voyage leaves 17 gold after spending on the fleet. Keeping it at home is safer. The departure to a foreign city is justified when a siege has already begun on land and its outcome will be decided by one move.

### Three silhouettes on the water

The price is first gold, then reserves. The contents are written off in gold at the beginning of the owner's move. The status of the new vessel is 100. The Navy has a commander. At the start, he has the first rank, no skills yet. The flag map shows the number of ships. The commander's name is opened by touch.

| The ship. | Price. | Contents | Role and appearance |
| --- | --- | --- | --- |
| Boat | 65 / 6 | 4 | Universal ship. A leaf rolled up by a crescent and a round cabin. |
| Barge | 100 / 10 | 7 | Slow rectangular raft with two canopies. In a dispute, a circle is counted as two ships. |
| Swift | 85 / 8 | 6 | Narrow body with a forked stern and a high triangular mast. The first to reach the disputed water. |

### Scope of presence

The faction holds up to three fleets, each consisting of one or four ships. Two fleets next to each other take turns. A maximum of four ships on each side participate in one tactical encounter. There are no separate transports, transportation of armies and disembarkation. Even Carp cross open water on ships.

On the strategic map, each lineup receives 120 MP at the beginning of the turn and a basic overview of 60 steps. Step in open water costs 1 MP, on the ground - 2. The difference in the speed of the ships is evident in the battle itself. The coast and bridges of narrow tributaries close the way. The water outside the dock is open to everyone. An alien pier does not give the right to park and repair even in the union. Peace and allied navies do not block each other's path.

> **Picking the first move.** Adding a barge to two boats costs 100 gold and 10 reserves. Now out of 25 gold from the voyage after the maintenance of this fleet remains 10. The Barge makes sense if the player really intends to contest the water. The empty pier also trades as long as the path is available.

## 44. Shipyard and damaged vessels

Each of the six capitals has one docking point. There's a bell hanging over her. **The ship enters the port when its group completes its journey at this point.** The last part is included in the price of the road. The order "To the pier" helps to get exactly into it, even on a small screen.

### Descent to the water

1. The player chooses his own port free from siege and blockade. We show available vessels, price, new content and traffic implications.
2. If there is a fleet at the point, a new ship enters it. If the space is free, we create a fleet with our own commander. With four ships in a group or if necessary to create a fourth fleet, the button explains what prevents the purchase.
3. After confirmation, we write off resources, occupy the general slot for hiring the city and set the group 0 MP. For this move, you can no longer hire a ground detachment. The new ship is immediately involved in the defense.

### Repairs

Once the owner moves, the port can restore one vessel up to 20 units of state for 5 gold. Reserves and the hiring slot are not spent. The fleet stays at the pier from 0 MP. Before payment, we show the increase and the result. At 94 units, the player pays 5 for the remaining 6, at 100 repairs are not available. A ship with zero condition disembarks without the possibility of repair.

Services are closed in the event of a land siege or declared blockade. If only a commercial voyage was interrupted because of a foreign fleet, the shipyard continues its work. Entering the interface does not reserve money. If the service was closed at the beginning of the turn, it can be used from the next turn after removing the restriction. So does the captured city.

### Distribution of vessels

The exchange of entire ships between their fleets is allowed within 8 steps of direct free water. Before the exchange, all participants should remain MP. In the blockade and in contact with the enemy, exchange and separation are closed. The new fleet can be separated on free water within one step if there is space in the limit. Upon completion, all participants have 0 MP. If one participant has already retreated, everyone will inherit the mark. Empty group removed.

> The blocking fleet first lifts the blockade. The transfer of a ship does not restore the right to repair the port or the city slot of employment.

## 45. Trade voyage to the Lighthouse

The lighthouse on an island in the middle of the lake is a free market. It cannot be captured or added to the count of the provinces. Each faction-owned capital sends one voyage there at the beginning of its own turn. Delivery brings **25 gold** even without a contract.

### Delivery check

1. If the port is blocked, we immediately record zero revenue from the voyage. Otherwise, we are looking for a way from the pier to any of the six approaches of the island.
2. We use the same map of water, shores, islets and shallows as when moving the fleet. Only the fleets of the powers at war with the port owner block the water within a radius of 8 steps from their center. It is impossible to pass through the prohibited area diagonally.
3. From the available ways, choose the cheapest at the usual cost of swimming. At the same price, choose a smaller entry number, then a stable order of the points of the path. The limitation of the fleet movement in 120 MP to delivery does not apply.
4. Accrue 25 or 0 once per port. One entrance takes as many foyages as you want. The last 8 steps at each entrance are left free of fleet parking. One ship off an island can't shut down the entire market.

The enemy fleet at the berth itself can block the path with one control zone. The shipyard is open, the siege is not accelerated. For these effects, a declared blockade is required.

The trade agreement gives 8 more gold if both partners have at least one voyage available. Check both ways again at the time of each payment. For two ports with an open path, subject to the fulfillment of the contract, the Power receives 25 + 25 + 8 = 58.

### What you can see from the shore

The port card shows the income of the last voyage and the forecast of the next one. The forecast is based on the known player fleets. In an unknown situation, we output "Expected +25". The actual calculation takes into account all positions. When the voyage is disrupted, we report a break in the path, keeping the coordinates of the hidden group secret.

Touching the income icon, a short wave goes along the accessible path. The player can see where the roundabout is possible. The wave is an illustration of a calculation that has already been completed. It can't be intercepted after payment.

> **Bypass the cape.** The nearest entrance is closed, but a 132-step clean water route to the next entrance is open. The treasury gets all 25. If you clear the way after the calculation, a new delivery will come only at the next charge.

## 46. Blockade, revenue and change of power

**The blockade of the port of power can be declared only after the outbreak of war.** No war is required for a neutral port. The port is losing its voyage and access to the shipyard. If the city is simultaneously besieged by the same faction, the gate quickly loses its strength. Land ownership and the city's normal incomes are maintained.

### How to put a blockade

| What's at the dock? | Decision |
| --- | --- |
| No defender. | Approach the water at a distance of 8 steps from the pier point. “Block” costs 10 MP and completes the movement. |
| Owner's fleet at point | Start the meeting in 10 MP. When the defender leaves or wins a battle, choose “Remain at the port”. The blockade is formalized by a part of the outcome even at 0 MP, without re-writing. |
| The blockade is already in place. | The port has one blocking fleet. Another faction could challenge his seat in a separate meeting. To change the blocker, you need a victory, a free berth and a distance of no more than 8 steps to it. |

Detention requires only the maintenance of the courts. We need a straight line of water to the pier. Peace or truce with the owner immediately lifts the blockade. A meeting with the fleet of a third power requires a war with it. A new blockade also requires a war with the master of the city.

### How to lift the blockade

The owner of the port can bring another fleet and start a battle with the blocking one. Departure to battle, defeat, withdrawal from position or death of the blocking group removes its status. The victory of the blocker leaves the regime in force. Voluntary lifting of the blockade does not return the spent MP.

At the beginning of the besieger's turn, we check the owners of the siege and blockade. In a match, the gate loses 35 units instead of 25. An alien blockade does not add a precipitating bonus. Damage to the gate remains after the fleet leaves until the end of the siege.

> **Change of flag.** When crossing the city, we drop the blockade and recalculate the availability of the voyage. If the former owner is still in play, his fleet is transferred from the docking point to the nearest legal free water from 0 MP. In the case of equality, choose a point with a lower ID. The fleet of the outgoing faction is being removed. Ships don't cross to the new master.

## 47. Sea battle on the map site

The player can see the future waters in advance. When choosing a visible vessel, we show the boundaries of the site and our approach. **The island which prevented the fleet from passing straight will remain in the same place in battle.** The direction of the north is maintained.

### Before the transition

The meeting requires a war, a distance of up to 8 steps between the centers and a direct passage through the water. The initiator pays 10 MP. The defender chooses to fight or retreat 24 steps without spending the MP. The right to withdraw is given once before the next move. The withdrawal sector includes directions within 60° of the line running from the attacker through the defender. The entire path is checked according to the general rules of departure. The collision at the pier also allows for this choice.

It's enough to get one bill. The bot yields to the human decision, and between the bots, both sides are controlled automatically. With the beginning of the battle, both fleets remain 0 MP. Neighboring and allied fleets remain on the map.

### How to put ships on the shore

1. The center of the meeting is taken in the middle of the segment between groups with reference to available water. Cut the section of 120 × 90 steps. Four tactical units (those) correspond to one step. The usual water area occupies 480 × 360 TU.
2. On the axis of approach, we put 80 of those in each direction from the center. Around these points, set the bandwidth of 120 and depth of 40 TU. Ships are placed within their lane on the water with a path to the center.
3. If part of the lane hits the shore, look for the nearest place on the same approach. If necessary, expand the window to 180 × 135 steps. The reversal of the map, the alignment of the coasts and the accidental replacement of the strait are not allowed.

> **Check at the dock.** Cape 9 steps north of the meeting point should be 36 TU north. If there's a shallow sleeve behind it, you can see on both scales that the boat will have to slow down. The land road and the bridge across the tributary remain landmarks.

## 48. Circle and three orders

At the meeting place, a ring of water lilies with a radius of 24 TU pops up. We count only the water inside the ring, without land. **The advantage must be held 20 consecutive game seconds.** The movement of ships and the change of task is more important than the constant selection of individual targets.

### Parameters of vessels

The speed is indicated in those per game second. The weight shall be counted in its entirety on any surviving vessel whose centre is in the circle or on its boundary. Press – how many units of state per second removes the ship from one opponent in the competition.

| Type | Speed | Weight | Pressure. |
| --- | --- | --- | --- |
| Boat | 14 | 1 | 5 |
| Barge | 10 | 2 | 4 |
| Swift | 22 | 1 | 3 |

The ship is running aground at half the speed, Otters at 60%. For all models, the radius of the occupied space is 3 TU. At a narrow spot, the courts follow each other. If two centers claim a free point at the same time, the ship with a smaller permanent ID moves first. Checking the route takes into account the size and prohibits cutting the cape.

### What does a push do?

- **Go.** Touching the water sets a point. Several selected ships occupy the nearest vacant seats. At the target, they stop until a new order. Automatic competition does not change the route.
- **Competing.** Touching the enemy ship anchors the target. The ship follows her to the distance of the competition, even if you have to get out of the circle. When the target is lost, it stays in place and automatically selects the opponent again.
- **Keep the circle.** The ship occupies the nearest free space inside the ring. It's not chasing an outgoing rival. If it's cramped inside, it waits at the border and takes up a seat when it's free.

On pause, all three orders are available, as well as "Get Out" for the entire fleet with separate confirmation. Each ship's card shows the status, current task and weight icon. At the pause next to the retention timer, we show the time until the next exchange of pressure.

> The Toads have two Boats in the Barge's Circle. It's 2 against 2. One boat should follow the departing Strizh, and the Toads will run the containment counter.

## 49. Resolving a naval battle

**Manual battles and auto-resolve use the same clock.** The battle lasts up to 150 game seconds, or 3,000 ticks. At 2× speed, the same battle lasts up to 75 seconds, excluding pauses. Deployment and pauses do not use battle time.

### Order of one stroke

1. Apply orders, move ships, and check which centers are in the circle. On confirmed exit, complete the fight before moving. The availability of waste and the consequences are visible in advance.
2. Every 20 ticks to hold a competition. The vessel selects one target no further than 16 TU in a straight line through the water. The target fixed by the order or the nearest available one is suitable, with equality - a smaller ID. Without an available target, pressure is skipped.
3. Put all the pressure down for each target. First, the shield is used from the commander's skills, then the state to zero. The remainder of the shield does not affect the weight and disappears after the fight. Write off losses to all ships at the same time. Vessels participating in this exchange manage to apply their pressure even when the last units are lost.
4. If one side loses all the courts, the other wins. If both sides are empty, both groups disappear along with their blockades. Ownership of the city remains.
5. Compare the weight of the surviving ships within the circle. The leader’s counter increases by one tick and the opponent’s resets. A tie resets both. Award victory at 400 consecutive ticks of control. If no other outcome is reached by tick 3,000, the defender wins.

### Back on the map.

The winner retains his starting point. The losing group with the survivors checks for a 24-step departure from their original position on the strategic map. The same calculation is performed by the confirmed output. This is a separate check even after the previous departure. The free way preserves the surviving vessels with the remainder of the condition and the mark of the used departure. Without a path, the group drops out.

> **Case on the last bar.** The barge without a shield with 5 state units held a preponderance of 399 ticks. On the 400th, there was another boat in the competition. Her pressure is 5. The barge disappears before the final weight count, so a victory for holding is not awarded to it.

## 50. Three rounds at Goldwater

Carp owns Goldplaster. They have a trade agreement with Beavers, whose port is free. There are no other ports at Carps. The Toads have already declared war on them. The Toads army has approached the gate and the fleet is approaching the harbor. We will play rounds from third to fifth with six powers, no eliminations. Toads walk in front of Carps. Bonuses of commanders in the calculation are not involved.

### What changes when the blockade is lifted

**The first move of the Toads is an example.** The army begins the siege, while at the gate 100 units of strength. The Navy needs to walk 72 steps on deep water and 14 steps on the ground before meeting the defenders. Out of 120 MP, 72 + 28 = 100 will go. After payment, there will be 10 left. The approach was along the coast, behind the defender there is a direct water corridor. He's walking 24 steps away. Toads choose to stay at the port. The result is 0 MP, the blockade is in effect, the strength of the gate does not change until the next move.

**Next Carps report.** The city has a base of 55 gold and 8 reserves. Voyage's off. The surcharge on the contract is also missed. The loss was 25 + 8 = 33 gold. The treaty itself is still in effect. Another port with a successful voyage would keep the surcharge.

**Toads second move.** Nobody lifted the blockade. The gate loses 25 + 10 = 35, leaves 65. After that, the second fleet of Carps wins a separate meeting at the dock. Blocking group retreats on an open path. Allies and neighboring groups do not engage in combat.

**Toads third move.** The siege remains, the blockade is no longer there. At the gate now 65 - 25 = 40. If the blockade had held, there would have been 30 left. To occupy the city, you still need an assault.

### How to check the results

- Set the sequence so that before the first check of the siege, the defenders had time to lift the blockade. Instead of 65, there should be 75 at the gate.
- Save the game after a failed voyage, reopen and vacate the berth. Payment of missed 33 is not available retroactively.
- Repeat the blockade of a third power, which is also at war with the Carps. Trading is interrupted and Toads receive only the usual 25 units of durability reduction.

<a id="part-51"></a>

## 51. The council at the Lighthouse

All powers begin a campaign in the world. Each pair has a ratio of 0, there are no contracts. The player can open the way to long-distance trading, offer neighbors trade or leave the border closed. The button to choose a foreign city does not start a war.

### The state of the two powers

| Status | How to change the game |
| --- | --- |
| Peace | On foreign land you can go only with the right of passage. Open water is common. There is no control zone between the parties. Peace treaties are available. |
| War | Clashes, sieges, assaults and blockades are available. There are zones of control between opponents. You can offer peace or a truce. |
| Truce | Clashes and entrances to other people's property are closed. Open water is available. War cannot be declared before the expiration of the term. Then, automatically, peace comes. |

Every couple has exactly one status. The map shows the parties to the treaties, the duration and the fact of the declaration of war. Neutral settlements are not included in the council. Their gray banner allows the assault without quarreling with neighbors.

### Negotiation window

After the initial calculation of the move and before the first action on the map, a treaty may be proposed to each remaining power. For one pair, one bilateral offer per round is allowed, regardless of the initiator. Acceptance and rejection waste this opportunity. Closing the draft saves it.

Each sentence contains one agreement. Admissibility and benefit are checked at the time of response. Bot responds immediately. A person can examine the card, then accept or reject it. Movings suspended. After the answer, the entry appears in the log of both parties. Calling an ally and notifying the termination of the treaty shall not waste the offer.

> **Different targets.** In a party with one bot, you can negotiate trade, passage and non-aggression. A defensive alliance is established under three living powers. Even with the union, the six cities of Toads and the four cities of Carps give two separate meters, 6 and 4.

## 52. Memory of promises

**The relationship is directed from one power to another.** Carp can appreciate Toads’ help as long as Toads still remember the deal that Carps thwarted. Both scores are available in the pair card. Clicking on a number reveals events, their magnitude, and the last round of action.

### How assessment is formed

| Event. | Change of change | Term |
| --- | --- | --- |
| Successful payment under a trade agreement | Recipient to Partner +4 | 4 rounds |
| Voluntary peace or truce | Both sides of each other +10 | 4 rounds |
| Declaration of war | Defender to Initiator -25 | 6 rounds |
| Capture of the city of the acting power | The former master to the invader -12 | 4 rounds |
| War under an existing treaty | Defender additionally -30, the rest to the offender -10 | 8 rounds |
| Beginning of the blockade of the port of the Power | Owner to blocker -8 | 3 rounds |
| Conscription assistance | Calling for an Ally +30 | 6 rounds |
| Withdrawal of legitimate appeal | Calling for Refuse -35 | 8 rounds |

Each entry is valid from the event round inclusive. A term of four rounds in an event in Round 3 means action until the end of Round 6. At the beginning of the seventh, the tape is removed. Add all active entries and limit the total to a range from -100 to +100. The surplus is stored in history, so when the cause expires, the amount is recalculated again.

The penalty for the blockade of one port by the same enemy is renewed without addition. Simply breaking the path, abandoning the deal, and dissolving on notice do not change the relationship. Violations of several agreements by one war are counted once. The automatic transition from truce to peace does not bring a second boost. Each event has its own ID, re-downloading it does not accrue.

> **Example.** Carp's first payout was in Round 2, followed by another 8 golds in Rounds 3 and 4. Their ratio to Toads reached +12. In Round 5, the Carps Toads violated a trade treaty with a declaration of war. Immediately after that, the score was 12 − 25 − 30 = −43. At the beginning of the sixth round, the first thanks expired, with -47 remaining.

## 53. Borders, passage and non-aggression

**The passage opens the way through a foreign land.** It's reciprocal. The army can cross the province and complete the march on free ground. The gates, garrison seats, hiring and services of the city are still owned by the owner.

### Four peace treaties

| Treaty | What the parties get |
| --- | --- |
| Non-aggression | A public promise to keep the peace. For aggression before the expiration of the contract, it is required to confirm the breach with loss of trust. |
| Military passage | Mutual access to land and crossings. Port services and parking on someone else's berth are excluded. |
| Trade | One additional payment when fulfilling the voyage conditions. One partner is available on each side. |
| Defensive alliance | The right to summon an ally in case of new aggression. Each side has one seat for the union. The passage is made separately. |

Treaties come together. Carp can trade with the Beavers and count on the help of Otters. Agreements are indefinite. At the beginning of its turn, any agreement can be separately put on termination. The consent of the partner is not required. A notification in the R round leaves it valid until the end of R+1. Until then, the partner's place has been taken. After expiration, a new consent is required.

### Who can come in?

To travel through several powers, you need a right from each of them. The check takes place at the choice of the route and before execution. Changing the contract or owner stops the previous team before the first closed point. The same boundary applies to the exit.

Passing troops do not create mutual zones of control, do not join the defense and do not occupy a single point. When two foreign powers attack on the same territory, its owner does not automatically engage in combat. Actions against a third party require war with it.

> **A crossing through a friend's possession.** The Toads army reached the closed Carps border. The trade agreement is already in place. The player can wait for negotiations and request passage or find a roundabout. At the conclusion of the agreement, the route is recalculated at the usual price of roads and fords.

## 54. Trade between two powers

The free market at the Lighthouse accepts foyages from any port with an open route. The trade agreement gives a premium for the simultaneous connection of both parties to the market. It is not necessary to build a direct route between their capitals.

### One shot at the start of the turn.

1. Identify port owners, existing blockades, states of war and available waterways before accruing to the current power.
2. She will be paid 25 gold for each successful voyage. If there is a trade agreement, check in the same picture whether at least one partner port can conduct its voyage.
3. If there is a working path, both sides should add another 8 gold to the current power and write it +4 against the partner. One charge regardless of the number of ports. Partner's treasury hasn't changed yet. Additional verification does not activate its special properties, including the detection of fleets from Carps.

### North coast statement

| When | What happened? | Trade income of the recipient |
| --- | --- | --- |
| Round 1, move Toads | One port is open. Immediately after the settlement, Toads sign a contract with Carps. | Toads 25. |
| Round 1, Carps move | Both participants have a path to the Lighthouse. | Carps 25 + 8 = 33. |
| Round 2, Carps move | They take turns starting before the Toads. Both paths are still open. | Carps is 33 more. |

If before the next charge of Toads, the port of Carps is blocked by a belligerent party, Toads will receive 25 at no additional charge. There is no obligation to return money for past foyages. Both partners see whose connection to the market has been cut. The location of the invisible fleet remains hidden.

> **Port two.** The Toads have two ports and The Carps have one. At the next accrual of Toads will arrive 25 + 25 + 8 = 58. Closing one of the two ports would reduce the amount to 33. The loss of all ports will temporarily nullify the income under the contract, the very place of the trading partner will remain occupied.

## 55. War, truce, and troop withdrawal

War can be declared at the beginning of the turn or between orders. In the opponent's card, the player confirms the consequences. The game closes the existing contracts of the couple, takes into account the violation, takes guests out, includes control zones and checks the call of the ally. An attack or blockade requires a separate order and the usual payment of the MP.

### How to Stop the War

Peace and truce are offered to the belligerents only in the negotiating window. By agreement, the two sides immediately end their mutual sieges and blockades. The condition of the gate is maintained until the normal restoration check. The third power continues its own war. Revenues of the last start of the turn are not recalculated.

The world opens peace treaties. To protect against an immediate re-declaration of war, both sides are waiting for the next round to begin. The truce further closes the peace treaties before the expiration of the term. At round 6, it is valid in rounds 6, 7 and 8. Since the beginning of the ninth, peace has been in operation without further delay.

### Liberation of territory

1. Upon termination of passage, change of ownership, or end of the war, check which groups have lost the right to remain. The conclusion also concerns a peaceful neighbor without the right of passage, who found himself on the land of the new owner. Before the outbreak of the war, the guest armies of both sides should be withdrawn beyond their former borders. Such verification excludes an immediate assault from the inside under the passage agreement.
2. In the order of ID, transfer each group to the nearest legal free point outside the closed territory. Count the length of the path, excluding occupied destinations and third enemy zones. When equal, choose a smaller ID point. The fleet from someone else's berth is brought to the water.
3. If there is no way out, return the army to free land near its nearest city, the fleet to the nearest free water. If there is no free point at all, keep the group until the first available at the start of its turn. While it is off the map, the content and limit are saved, the review and control are disabled.

> First, let's clear and check the exit. A peaceful withdrawal does not save the encircled side. The deduced groups retain the composition and commander, receive 0 MP until the next issue of the movement. The retreat before the fight is not spent. The capacity of the garrisons does not change.

## 56. Calling on a defensive alliance

The Union protects against a new declaration of war. If the Toads signed a deal with the Otters while Carp was already besieging Silt Court, the current war does not give the right to call Otters. The Beavers' new declaration of war will already call for scrutiny.

### Order of response

The defending member may summon his sole ally immediately after the declaration of war and before the next action of the instigator. The bot has an automatic call if you have the right. The player can save the contract and miss the call in this conflict. The invited person receives a choice card even during someone else's move.

| Position of ally | Decision |
| --- | --- |
| Already at war with the instigator. | Assistance is considered available. There is no new conflict or additional reward for joining. |
| Protected by truce or prohibition of war | Call unavailable. The parties see the reason. The treaty remains in place. |
| Peace with the instigator | You can help or you can refuse. Under the current agreement with the instigator, we show the price of the violation. |
| The ally is the instigator. | Their union is already broken. There's no call. |

### What does the respondent get?

**Help.** An ally enters a war with the instigator with the usual consequences of a declaration of war. The person who is grateful has a +30. Joining a conscription does not trigger the next chain of defensive commitments. The entry of troops takes place according to the usual turn of moves. Other possessions require a separate right of passage.

**Refuse.** The union collapses immediately. The one who refuses keeps peace with the instigator. The attitude of the caller to him drops by 35. The rest of the couple's contracts are still in effect.

> The Otters made a separate world with the help of the Toads. The Toads continue their war and maintain an alliance with the Otters. There are no common detachments, cash registers and a series of possessions. If only two powers remain in play, the remaining alliance is terminated without penalty. Other agreements retain their deadlines.

## 57. How the AI evaluates a deal

The bot first checks the legality of the offer and the free spaces of contracts. Then it takes half of its relationship to the interlocutor, rounds to zero and limits the range from -20 to +20. This number adds to the interest in the contract. At the amount of 10 accepts the offer.

### How much interest does it make?

| Treaty | Concrete |
| --- | --- |
| Trade | +18 for available foyages of both participants, otherwise -8. Predict the available observations. Hidden fleets can derail the payout. |
| Non-aggression | +12 with a common opponent, otherwise +4. |
| Passage | +14 if access opens a shorter path to the target of the bot, otherwise -6. |
| Alliance | +15 with a common opponent, otherwise -5. |
| Peace | +30 if in the last two rounds the bot lost the city in favor of the interlocutor, otherwise +5. |
| Truce | +35 at the current siege of his city by the interlocutor, otherwise +10. |

From the assessment of a peace treaty, including the cessation of war, deduct 25 if the interlocutor owns ten or more cities. With several common opponents, the bonus remains the same. For outgoing proposals, the threshold is the same. The bot chooses the best available contract, with equality goes from top to bottom on the table.

### From trade to non-aggression

Round 1 Carp evaluates the Toads offer. Ratio 0, open paths give +18. Result 18 allows for the conclusion of a contract. After three successful accruals, the ratio of Carps to Toads is +12. For non-aggression without a common enemy, they will get 6 + 4 = 10. Now a contract is possible. If The Toads have ten cities at this point, 10 - 25 = -15 will remain. The new proposal will be rejected.

> **Answer the call.** The bot puts together a full assessment of the attitude towards the ally and 20 for the obligation to help. Deducts 25 for breach of contract with the instigator. At the end of the day, it's zero. In any assessment, the prohibition of war during the armistice continues to apply.

## 58. Relations and the decision to go to war

In the example in section 52, Carp remembers every payout and violation of Toads. Clicking "Relationships" opens up a list of up to five neighbors. Each line has a coat of arms, number of possessions, series, relationship status and terms. After choosing a neighbor, the reasons for his relationship, current obligations and available actions appear. When choosing a contract, the calculation of the response of the interlocutor appears.

### When a neighbor declares war

The bot compares the best two-movement hostile action achievable under Section 68 to the best available peaceful action of the same group. For a peaceful power, he assesses the way after the mandatory withdrawal of guests. From the assessment of a new war deducts 10 for the opening of the conflict and another 15 for violation of the treaty. If the outcome is greater than the peaceful alternative, it declares war a separate action. Even in a duel without neutral ground, the bot compares a hike to a 0-point wait. Other groups receive new orders after recounting contracts.

When a neighbor already has four retention marks and his drop to nine is achievable by the end of the round, a legitimate attempt to interrupt the series takes precedence over peaceful action. Protecting your last city is more important than another war. The inviolability of the truce is valid even on the last move.

### What do you see before confirmation?

- The offer of trade includes both payments, current conditions and the first possible statement. The answer of the bot accompanies the analysis of the assessment by components.
- The War Warning lists breached treaties, changes in trust, forced movements of their armies, and possible conscription.
- When the button is closed, the reason and the first available round, if known, are indicated. After the decision, the journal remains a record with the names of the parties and the deadline.

> **Admission.** Twice download the open call game. Take it once. A log needs one new war and one thank you. In the other party, check the refusal and preservation of trade. In a duel, bring the series to 4 of 5 under the armistice. Early break is not available, the next test of victory occurs on time.

<a id="part-59"></a>

## 59. Who leads the troops

Each field army is led by one general, each fleet by one admiral. Gulka could start with four squads off Silt Court, lose them in the third round and return to defending the tenth city with a new army. In her personal history, both meetings are preserved.

### Place on the map

The portrait of the commander appears next to the composition of the selected group. A small sign on the flag distinguishes him from a neighbouring commander of the same power. At the distance, the flag and number remain. If the player loses sight of the group, the information in the last entry ceases to be updated.

On the field, the commander is present through the banner, portrait and properties of subordinates. He doesn't have his own figure, health points, collision radius or a separate team. All eight Army positions and four Fleet positions are still available. Appearance and maintenance of the commander are free.

### Boundaries of authority

| Where the group is. | Who gets her effects? |
| --- | --- |
| Field, sortie, assault outside | Only participating units of their army. |
| Defence of the city | Field army inside and local guards for the duration of a particular assault. |
| Fleet exit, mooring battle | Only the ships of this flotilla. The city remains under the control of the land side. |
| Security without a field army | The garrison operates with the property of a faction, without a commander or personal experience. |

In a peaceful passage or defensive alliance, commanders retain their former obedience. Contributions from a nearby group can be obtained at another meeting. No effect is transmitted in the neighborhood.

### What a hero learns

Everyone has a name, a profession, one trait, experience, rank, and two branches of development. The devil gives a reason to accomplish a personal achievement. The player determines the set of skills. Everyone starts at the first rank without learning the steps. The new campaign re-launches the biographies of all participants.

> The Gulka card displays two lines. The personal line “intercessor” informs about the condition of its achievement. The roll call line with the Water Lilies sheet explains the property of all Toads regardless of the commander.

## 60. How commanders gain experience

The commander has four ranks. Experience accumulates from zero to 12 and is saved when changing the appointment. The first victory in a suitable fight, together with a personal achievement, opens up the first skill to choose in the nearest free phase of your move.

| Rank | It takes everything. | Available steps total |
| --- | --- | --- |
| 1 | 0 | 0 |
| 2 | 3 | 1 |
| 3 | 7 | 2 |
| 4 | 12 | 3 |

### When the meeting goes up.

Summarize the actual points of the composition of both sides or the state of all ships. If the amount is less than 20 experience is not accrued. We do not take into account shields, gates, morale decline and write-offs already on the map after the fight. Empty city, retreat to battle and blockade alone do not give experience.

The first match for a full-round fight brings **2 for victory or 1 for defeat** against the acting power. When you go out on the button, the person who comes out does not get experience. With the simultaneous loss of all ships and the absence of a winner, both parties receive 0. The award of victory in time is counted under the general condition of loss.

### How to Limit Repeats

1. One hero gets experience for a maximum of one meeting in a round, including defense in someone else’s turn. If he gained experience against a power in Round 4, the next score against it is possible from Round 6. The change of the enemy commander does not cancel the rule.
2. For a victory over a neutral city, we give 1 point only for its first accession to this power. Defeat to the neutrals is 0. The same hero can earn no more than 2 points on neutrals during the entire campaign.
3. Only when accruing for victory over the incumbent power, we check the line. The first execution brings in another 1 point. Enroll at the same time as the usual reward to the limit of 12. A zero reward fight doesn't have an affordable expense score.

> In round 4, Gulka defeated the Carps. In Round 5, she again met the Carps and then the Otters. For the first meeting, the experience is closed, for the second it is open. If both ended in victory without a new achievement, in round 5 Gulka gets 2 points.

## 61. Portraits and personal achievements

The first twelve characters are recognizable by the portrait and the small detail of the clothes. The name stays with them throughout the campaign. Personal trait gives **One additional experience point for the entire biography** under the conditions of section 60.

| Faction | Commander | Admiral |
| --- | --- | --- |
| Toads | Gulka · Intercessor | Burkun · Lean |
| Carp | Scarlets · First step | Spark · In spite of |
| Beavers | Klepa · Frugal | Srub · Intercessor |
| Herons | Seaver · Overruled | Wey · First step |
| Newts | Curl · Intercessor | Duckling · Overcoming |
| Otters | Weasels · First step | The crook |

### Conditions for the winner

- **Intercessor or Intercessor.** At the beginning of the meeting, the hero’s side was the defender. During a sortie, the role is determined by the initiator of the field battle.
- **Step one.** The hero's side started the collision. In the assault, we check the side that entered the positioning window as an attacker.
- **Lean or frugal.** All detachments or ships that entered the battle under the leadership of the hero, retained a positive composition or condition in the final tact. The garrison is on.
- **In spite.** Before the arrangement, the amount of composition or condition on the hero’s side is strictly less than the amount of the opponent. Shields and strength of the gates are left beyond the amount.

### How do the following names appear?

Each faction has its own queue for the army and a separate queue for the navy. After the starting pair, we take the nicknames "Plash", "Omut", "Clover", "Key" in order. Before the nickname put the name of the service, for example, "Admiral Key". In the new circle, we add the number of the circle. The four features are repeated in order of the list from above. The renaming of the localization does not change the internal ID.

> Seaver won at an initial total of 201 against 202, but the points taken by both sides were only 18. “Over” remains an open challenge. His contribution will appear in the journal without additional experience.

## 62. Skills and development branches

The commander has command and logistics. The admiral has the sea and logistics. Each promotion after the first rank opens up one choice. You can only learn the next step of the branch. The steps work together and cannot be redistributed in this campaign.

### Three steps of each branch

| Step. | The effect |
| --- | --- |
| Command I | +3 to the initial morale of each subordinate unit. |
| Command II | Another +2 to the initial morale of those who have less than 75 points at the entrance. |
| Command III | Another +3 to the initial morale of all its participants. The general moral limit is 100. |
| Sea I | Before the battle, each ship is given a 2-point shield. |
| Sea II | Another 2 shield points for ships whose state at the entrance is less than 75. |
| Sea III | Another 3 shield points for each ship. |
| Logistic I | +3 steps to review your group on the map. It is added after the base radius of the view, before checking the stealth of the target. |
| Logistics II | All subordinates of the shield 3 when defending in the assault of their city or when defending the point of their berth by the fleet. |
| Logistics III | The same shield 3 applies to all meetings. There's no second defense shield. |

### At what point does the choice work?

The choice is available in the free part of his turn, when the hero is assigned to the group and there is no active collision. The rest of the way is not required. A promotion for defense in someone else's turn is waiting for its turn. You can leave the decision for later even if there are two free steps.

The review property begins to operate on confirmation and goes away on the change of commander. Shields and initial morale are determined before the arrangement. The overall condition and composition retain a limit of 100. The gate, the accumulation of time in a circle and the price of movement from these skills do not change.

> On the third rank, combinations of 2 + 0, 1 + 1 and 0 + 2 are available. To open the last step of any branch, you have to put all three choices into it.

## 63. How skills apply in battle

All personal effects are calculated at the time BattleSpec is created, prior to the arrangement. The parties have the ID of the commander and the group, the profession, the stages studied, the role in the meeting and the ownership of the battlefield. Each participating part has its own ID, original composition, class and mark of the garrison.

### Land battle

In each detachment, we add to the morale of the class all the appropriate levels of command. Maximum is 100. Comparison with 75 is made once on the initial composition. Reducing the composition to 74 on the second stroke does not give an increase in this fight.

Each unit has a separate shield. In assault, stack Beavers artel defenses and logistics, if both are available. At each loss mark, a shield is first consumed within the total impact. The remaining part reduces the composition and determines the decline of morale under section 37. Toads roll call check after morale drops.

> Klepa has command I and logistics II. Defending Damhold, she gives the local penniers 75 + 3 = 78 morals and 8 + 3 = 11 shields. When exposed to 15 units, they lose 4 points of composition. With a single source at the front, morale drops 3 to 75. Recalculation will go with an empty shield.

### Meeting on the water

We lay down the shields of the branch "Sea" and available logistics protection. Every second we first consume the shield within the total pressure. The remaining pressure reduces the condition of the ship. Zero state removes the ship before the weight is counted. Unspent protection disappears with the end of the meeting.

> Veya with Sea III leads Boat at 74. The shield is 2 + 2 + 3 = 7. The first press 5 will leave the shield 2 and state 74. A second press of 5 will leave state 71. A boat in its original state of exactly 75 would have a shield 5.

For logistics, the Second Fleet must begin the battle as a defender at the point of its berth. If the admiral himself went to the blocker or stands next to the port on the water, the shield for the defense is not issued.

In the current battle, we keep the remaining shield. Returning from the pause and changing control do not cause re-entry into BattleSpec.

## 64. Assignments, reserves, and injuries

The faction has two lists of free commanders by profession. The hero can lead one group, wait for an appointment, or recover. I.D.'s keeping records. Changing the composition, renaming the army and crossing the border do not create a new biography.

### Action on the map

- **Separate.** The old commander stays with the original group. For a new player chooses available from the reserve of the desired profession. If the reserve is empty, a new hero of the first rank is issued. The same procedure applies at the first hire at an empty point.
- **Transfer units.** If both groups remain on the map, each commander remains in his own. In a complete merger, the player chooses one of the two. The second retains experience and goes to the reserve before the start of the next turn.
- **Dismiss.** In case of voluntary dissolution of the last part or dissolution due to shortage, the commander is released with the same delay as after the merger. At partial dissolution, the group remains with the group.
- **Replace.** In a free own city or at your available berth with a positive reserve of the MP, you can appoint another ready-made hero from the reserve. The group gets 0 MP. The alternate commander is available on his next move. The siege closes the replacement, the blockade closes the replacement of the admiral at the pier.

### When a commander is injured

If the field group disappears as a result of the fight, including the inability to withdraw, the hero misses one next move of his own. If at least one field unit or ship survives with the group, the commander remains in service. The surviving local guards do not, by themselves, maintain a field army.

> Klepa lost her army after starting her fourth move. The fifth move is in the infirmary. At the beginning of the sixth, she returns to the free reserve. If there was a merger instead of a defeat, Klepa would be available in the fifth move.

We do not spend gold and reserves on the restoration of the hero. Unused promotion awaits return to service. After an injury, it is impossible to accelerate the appointment by merging or transferring squads. When a power is removed, its commanders remain only in the history of the party.

## 65. Two stories of development

Steps appear when repeated decisions are made on the map. Gulke needs to keep the army in defense of different cities, and the commander of the fleet Iskra wants to watch the approaches to his port and survive the meeting with a more numerous neighbor.

### Gulka · Distribution between branches

| Round | The outcome of a suitable meeting | What to choose |
| --- | --- | --- |
| 2 | First defensive win against the Beavers, 2+1 for the line. Only 3. | Rank 2, Command I. |
| 3 | Take the first neutral city. Only 4. | The decision of the previous move remains. |
| 4 | Defeat from Carps with an affordable exit. Only 5. | Gulka remains in his army. |
| 5 | Victory over the Beavers. Only 7. | Rank 3, logistics I. |
| 6–8 | Victories over Otters and Carps, a second neutral city. 5 more. | Rank 4, logistics II. |

Gulka has a review of 51 steps, light swordsmen have a starting moral of 73. Defending their own city, they get 3 more shields. There's no shield in the field. If a player in the third and fourth ranks had continued the command line, light swordsmen with a 70 would have started any battle with a 78 moral. With such a specialization, the review would remain 48.

### Spark · victory with a smaller margin of safety

In the first test naval battle, Iskra has two boats with a state of 90 and 100. The enemy has a boat and a barge with a fortune of 100 each. The condition “Against” is fulfilled at the amount of 190 against 200. The weight of the barge in the circle does not affect the check of the trait. Winning with enough losses brings Spark 3 experiences.

On the first promotion, the player selects Logistics I. The view of its fleet now equals 63 steps, with images of Carps foyages still limited to 12 steps from the path. Upon reaching 7 experience, the Iskra takes the sea I, and the logistics II takes the 12. In the open lane, both boats have 2 shields, while protecting their berth by 5.

> In these examples, decisions are made at the nearest available window of their turn. Points above the maximum rank do not turn into money or additional skills.

## 66. Commander card and system checks

Touching the portrait opens a personal sheet on top of the map. At the top you can see the name, profession, rank and group. Below are the general experience scale, one line of personal trait and two tracks of three steps. In the window of someone else's move, the sheet is available for reading.

### Feedback to player

At 3/7 and second rank, Gulka sees 1 free choice. Clicking on a step reveals the changes in her army. The command button shows the transition 70 → 73 for light swordsmen. Logistics shows a review of 48 → 51. Closing the list without confirmation leaves the choice available.

The journal stores a string with a reason for zero accrual, for example, "Carp already gave experience in the last round." We show the wounded hero the number of his own return move. Once combined, the choice of a new leader previews both sets of effects.

### Bot solutions

The bot spends available steps at the first legal opportunity. The commander assigned to defend the city or pier first takes two stages of logistics, then the first professional. In other cases, the priority of the command or the sea to the third stage. If the task has changed, the previous steps remain. Between ready-made candidates, the bot prefers a higher rank, then more experience, then a smaller ID.

### Preservation and testing

Together with the outcome of the battle, we once record the ID of the meeting, the contribution of the parties, new values of experience, the fulfillment of the trait, the last test meeting among the powers and the fate of the groups. In the campaign, we save neutral victory counters, name queues, appointments, studied steps and availability move number. The number of free elections is equal to rank minus one and minus the sum of the grades studied.

1. Download the battle with the remainder of the shield 2 and get the same result on the previous orders. Re-delivere the results. Experience and injury don't double.
2. Separate the group, then merge it into the next move. Each character has one record and no more than one destination.
3. Win the same meeting manually and through the count with the same orders. Contrast the award and the next available step.

<a id="part-67"></a>

## 67. What the AI knows and decides

Each of the five possible rivals has its own treasury, memory and order queue. Carp could stop the Toads series and lose port to Otters in the same round. Even the Allies plan the moves independently. A neutral garrison operates only in battle for its city.

### Knowledge map

| Intelligence | How the bot uses them |
| --- | --- |
| Publicly available | The terrain, roads, names of cities, their owners, the number of provinces and the length of the series of each contender, wars and treaties. |
| Observable | Position and information available to this party about the composition of another group in the review area. The base radii of the city, army and navy are 55, 48 and 60 steps. |
| Outdated. | Once the contact is lost, the last point and round number remain. After two full rounds, the recording is deleted. It allows you to select a reconnaissance site, but it does not provide a target for the attack team. |

If the new inspection of the enemy is no longer, the bot immediately removes his old mark. Re-detection updates the record by group identifier. Others' orders, income and future paths are closed.

### Progress of the faction

1. Get the result of the usual calculation of income, maintenance, sieges and available replenishments. Recalculate the review taking into account the characteristics of the factions. Check the threat to the last city and the possibility of a deal.
2. For each group, make options for action. On land it is defense, reconnaissance, movement to the city, meeting or siege. On the water - the restoration of the voyage, blockade or port security. Inaction is always available.
3. Weed out the passageway without permission. Aggression against a peaceful power requires a resolution of war under section 58. It's not necessary against neutrals. Compare offers with hiring and replenishment. Assign the performer, the necessary gold and reserves to the chosen goal. Write them off only when executed according to the general rules.
4. After a change of ownership, meeting or discovering a new threat, check the remaining orders. Don't cancel the moves already made. When choosing the skill of the commander to take into account the appointment of his group.

### Priorities for expenditure

First, leave the gold for the nearest maintenance. If there is a threat, strengthen the nearest accessible city. With a composition below 80, replenishment is beneficial. For a free second direction, create an army with an L, then add a P and a B. Order an S during the planned assault, Barge in a dispute over the port. In case of shortage, the first to disband the most expensive detachment away from threats, leaving at least one combat-ready unit if there are enough funds.

> **Integrity test.** Save two states with the same observations with Carps. In the second, move the Toads' hidden army over another hill. Before entering the review or legal contact, Carps decisions must be the same.

## 68. How the AI chooses a town

First, we rule out impossible actions. The order must be available under the current rules. The long-range goal allows only part of the way. When the last city can be rescued before it falls, such assistance takes precedence. The rest of the sentences are compared on points.

### Initial evaluation

**Points = value of the goal + impact on the victory - cost of the path - risk - cost of care.** Values are only needed to select an order. They do not fall into the balance of gold and the course of the battle.

| Concrete | Initial rule |
| --- | --- |
| Value. | Capture or rescue of the capital - 50, bargaining - 40, settlement - 35, farms - 30. Restoration of voyage - 30, blockade - 20, reconnaissance - 12, waiting - 0. |
| Influence on victory | Add 40 for reaching or maintaining your ten. For the breakdown of the series in the fall of the opponent from ten to nine cities add 15 for each of his scored mark. If both bonuses are valid, take the bigger one. |
| The price of the way | Remove 5 for every 25 MP started before execution, including making contact. |
| Risk. | Remove 25 if the visible enemy scores higher than his own. Carts in the field, rule out. At unknown strength, remove 10. Otherwise 0. For intelligence, the unknown is expected and there is no penalty. |
| The cost of care | Remove 30 if your city opens, to which the noticed army will have time to approach before the next move of the owner. |

### Example of selection

The Toads have nine provinces. Before the bargaining power belligerent 50 MP, its defenders are weaker. This power has four cities. Leaving will leave the settlement at risk. It works. **40 + 40 − 10 − 0 − 30 = 40**. The alternative is to protect the settlement for 25 MP with equality of forces. It works. **35 − 5 = 30**. Toads pick a bargain.

If the bargaining power is unknown, the estimate drops to 30. With equality, the defense wins, then the shorter path, then the smaller permanent ID of the target and the performer. After each decision, the occupied target is excluded from re-issuance in this turn.

## 69. AI in the field, at the gate, and on the water

**The bot plays with the same orders that are available on the player's panel.** Every five bars of battle, he tests his task and his ability to continue his current order. On 2x, decisions are made with the same frequency relative to game time. The pause stops both the clock and the decisions.

### From meeting to placement

Before the battle, the defender in the field compares the amount of composition without wagons, on the water - the state of ships. With his 200 points against a visible 300, he requests a withdrawal unless he holds the latest approach to his tenth or final city. The withdrawal threshold is less than 75% of the opponent’s apparent strength. Unknown composition does not cause automatic waste. Law and Free Corridor verifies the common campaign module. If you refuse, you pick a fight.

The bot places groups in the permitted zone as the ID rises. For each position, checks the passability of the entire system and the path to the current goal. In case of failure, it uses the permissible arrangement that the interface offers to the player.

### Choice of task

| Scene. | Decision |
| --- | --- |
| Field. | The attacker selects the nearest achievable enemy group along the path. Defender holds position until contact. Carts don't attack squads. |
| Assault | While the gate is closed, the attacker's task is related to the gate. At the opening, free detachments go to the courtyard, the wagons remain in place. Defender checks yard circle and capture counter. |
| Water. | Put the weights of the ships in a circle. In case of equality or lag, send the nearest available vessel there. At the preponderance give "Keep the circle". For a free vessel, a "Competition" is available for the immediate purpose. |

### Protection against fluctuations

The bot gives its order at least one game second to execute. Previously, it can be changed when the target disappears, the path is blocked or the enemy capture begins. After four traffic checks without progress, request a new path. After the second refusal, check for another achievable goal.

> In auto mode, both controllers receive commands on the same ticks. Reproduction of the journal with graphics should give the same outcome. Camera, missed footage, and phone speed don't change your chosen orders.

## 70. Difficulty and waiting time

Difficulty is set before the first move. The depth of planning on the map is changing. Prices, overview, movement points, fighting formulas and departure rules are the same for everyone. In auto mode, the player receives the same tactical algorithm as the opponent.

### Three levels

| Mode | Options per group | What the opponent considers |
| --- | --- | --- |
| Calm | 2 | Two immediate achievable goals. The threat to the last city is always considered. |
| Current | 4 | Two immediate goals, protecting your possession and the ability to interrupt someone else's series. Take into account the risk of leaving the city without help. |
| Flood | 6 | Adds reconnaissance and a backup path to the target. For the top two options, consider one answer from the nearest visible rival. |

Options without doubles are supplemented by increasing the price of the path. Inaction is always available beyond the specified limit. On "Flood" 15 points are subtracted from the assessment, if the opponent's own voyage is interrupted with an acceptable response. If both plans are compromised, the penalty is the same. Intelligence does not reveal other people's information to the real movement.

### How to reduce waiting

Five bots take turns. We give up to 16 executed orders on the map to the faction. Separately, we limit the number of repeated assessments of one group to three per turn. After the limit is exhausted, the bot finishes the move. A pending human-decision collision is resolved before the turn is completed.

Calculations are divided into portions with a guideline of 3 ms of work of the main stream. The next portion continues the search from the saved position. For five moves without fighting, aim for a total wait of up to two seconds on the base phone. We consider the time of a person’s response to treaties and calls of allies separately. Exceed is recorded in the report, the selection algorithm is not shortened by timer.

> **Testing.** Accelerate the showing of other people's moves, curtail the game between two decisions and repeat the round. When the same input must match the orders of all factions. In the pop-up report, the hidden movements remain hidden.

## 71. How players learn the rules

On the main menu next to the new campaign, the First Bell training party is available. The player leads the Toads, on the opposite bank live Herons under the control of one bot level "Calm". Both powers start in peace. The rest of the cities with gray banners are guarded by local residents.

### A hint appears at the time of selection

| Event. | What to show | When to close |
| --- | --- | --- |
| The capital's first choice | Two sources of income and a separate voyage line. | The player opened the register. |
| The army's choice | Four detachments and a portrait of Gulka, the commander of the first rank. | There's a path map. |
| Entrance to a foreign land in peace | The coat of arms of the owner and the offer to see the conditions of passage. | The player opened contracts or chose a roundabout. |
| First fight. | One example of placement, pause buttons and squad selection. | The player confirmed the first order. |
| Voyage disruption | Port and amount of loss. The place of the break is only for an apparent reason. | The player inspected the route or closed the card. |

### Repeat the first fight

Before setting up, keep the training point of return. After the fight, the player chooses “Repeat” or “Accept the result”. To repeat, restore both sides, the gate and the condition of the generator. The decision to repeat is available before contributing the result to the training campaign. When accepting the result, the award and promotion of the commander are processed once.

In each state, there is a button “Continue without prompts”. After the first result, the point of return disappears. Then you can bring the same game to the usual victory. There are already open tips in the directory. In an independent campaign against the six powers, the lesson is not required to be repeated.

> **A clear-cut test.** Allow a new player to inspect the port and remove the hint. Ask what happens to your income if the voyage crashes. In the absence of a trade agreement, the correct answer is “25 less.” If it doesn’t help, change your signatures.

## 72. First Bell at Willow Bridge

Willow Ford sent a basket of fruit to Silt Court. “Do you want to trade with us every autumn? Achieve the right to raise the flag above the courtyard, reads a note at the bottom of the basket. The purpose of the lesson is to understand how movement on a large map determines the entry into battle.

### Toads first move

1. **Explore the ground.** Remove the camera and find Silt Court and Sedgeham on two split leaves. Look at the Willow Ford Grey Ring. This bargaining is neutral. A war with the Herons is not required to capture it.
2. **Check the voyage.** Take a look at the open path from the pier to the market at the Lighthouse. After the first accrual in the treasury 338 gold and 79 reserves. Open the portrait of Burkun and examine the water, leaving both boats at the pier.
3. **Pick a hike.** Before the first action on the card, you can offer Herons trading. The new deal will only affect future charges. Bring the army to the bridge. On the road from the capital about 55 steps to the crossing and another 51 before the auction. The score to the center is 106 × 0.7 = 74.2 MP. To start the meeting, it is enough to go eight steps and spend another 10 MP. The exact number shows the path line.
4. **Go to storming.** On the frame of the field find the same road and side of the approach. Select a hand-to-hand combat, rearrange one squad, start, pause and assign a goal at the goal. After opening them, pay attention to the yard indicator. You can try the counting.

### How to test understanding

After choosing a goal, offer to show the side from which your army will appear. Before the start of the battle, light up the familiar road and gate for a second. If the player wants to find Sedgeham, remove the plan and show where the plot ends. There's nothing written off for a wrong answer.

### If the player chooses otherwise

Hiring a starter army will take her out of action. Then we will show the path of the next move and let you complete the current one. If the siege is chosen, on the next turn we will highlight the new value of the strength of the gate. If we lose, we offer to repeat the fight or accept losses. The outcome of the lesson is not scheduled in advance.

> After success, the card opens the third possession and the forecast of the income of the trade. In the victory counter so far 3 out of 10, the retention has not yet begun. The player can return to the initial port or continue exploring the shore.

<a id="part-73"></a>

## 73. Color and lighting in Crownmere

**The world is like a painted wooden miniature.** On the water lie flat Water Lilies with one cutout, the reed is visible every facet, the houses have slightly curved roofs. In general, the eye first finds the banner, then the roads and piers. When approaching, paws on the railings, woven sides and seams on the awnings become visible.

### Palette of terrain

Deep water is painted blue-green #275861, shallow water in #60958C. The coast is surrounded by a band of ochre clay #C5A677. For dry areas, take #859461, for thickets #455F45, for roads #E6CF9B. The edges are distinguished primarily by lightness. Saturated areas leave the fabrics, coats of arms and roofs of important buildings.

### How to distinguish possessions

| Faction | Colour | Coat of arms on the flag and map |
| --- | --- | --- |
| Toads | #A4C94C | The Dissected Leaf of Water Lilies |
| Carp | #ED6544 | Three scale fan |
| Beavers | #E7AA39 | Two T-shaped beams |
| Herons | #64BCEB | Sloping feather. |
| Newts | #B98AF0 | The tail spiral |
| Otters | #23B6A1 | Double wave. |

The neutral city has a gray cloth with an empty ring. We draw the coat of arms dark on light fabric or light on dark. In the mode of possessions, the shade of the faction covers the ground with a thin layer. On a regular map, the edge strip and the coat of arms of the city are enough.

### Lighting and weather

The sun is shining from the northwest. Five lighthouse windows light up in the colour of the leading power as its holding streak grows. The shadow remains in place when the camera is turned and the transition to combat. Dark areas under overhangs baked directly in the color of the peaks. Under the detachment we leave a soft spot in the shape of the structure. In the wind, the tops of the reed bend, its base coincides with the edge of the thickets.

> **Palette check.** Take a picture in shades of gray near the port of Otters. The player must recognize the owner by the waves and distinguish between shallow water, road and border of the province even without signatures.

## 74. Unit models and how they move

**The view is recognized by the head and gait, the class by the contour of clothes, the side by the fabric and coat of arms.** Even in the dense formation, you can see the wide fit of the Toads eyes, the rounded cheeks of Karp and the neck arc of Herons. In a fairy-tale world, Carp breathe freely on land and are seeded with paw fins.

### General characteristics of classes

| Class class. | Silhouette and movement |
| --- | --- |
| Light swordsmen | A forked cape, a short spring step. |
| Spearmen | A tall pennant with one braid over the front row. When it stops, the braid swings again. |
| Heavy swordsmen | Wide square gate, noticeable weight transfer. The Carps gate is rounded around the edges. |
| Archers | A hood with two short ribbons. While waiting, the figure slightly raises his head. |
| Riders | A swamp beetle with an oval cloth. The middle pair of legs moves in antiphase with the front and back. |
| Siege wagon | Square awning, large wheels, rocking at start and stop. |

### Model requirements

For a conventional infantry model, the landmark is 600 triangles near and 180 in the distance. Levels of detail use a single fulcrum, bone order, and clip boundaries. The height of the figure on the screen above 32 CSS-pixels includes a detailed version, below 24 simplified. Between the thresholds, keep the current one. The long-range version has a recognizable head and colored shoulders.

### Clip library

First, we prepare peace, step, action, fear and departure. For a total step cycle, try 12 poses in 0.6 seconds. The speed of reproduction is adjusted to the actual length of the step. The shift of the beginning of the cycle depends on the constant number of the fighter. When stopping, select the nearest position of support. The pause holds the current frame.

> **Little story.** The Otters squad is regrouping at the gate. The last Otter holds a flying cape. This is a version of a motion clip of the same duration. The order and passage time are maintained.

## 75. Settlements, bridges, and ships

**An important landmark retains its shape as it increases.** On Willow Bridge, the player notices two pillars with the branches bandaged. At the crossing itself, willow rods, knots and various shades of wood become visible. The pillars remain at the same ends of the bridge.

### Dictionary of buildings

| Settlement | View of the map | As you approach. |
| --- | --- | --- |
| Capital port | High roof, gate and G-shaped pier | The owner's coat of arms above the courtyard. The pendant bell marks the point of entry from the water side. |
| Free settlement | Three similar houses around the bridge deck | There's work on the bridges. On one house hung the fabric of the faction. |
| Trading town | Round square with striped awnings | Under the canopy of scales and baskets. The central tent faces the driveway. |
| Hamlet | Low house, two stacks and a bright yard | In the yard, the grass dries, behind the fence of the nests of water birds. |

The point of entry, the boundaries of the quarters, the passageways and the yard are set once. In battle, the long-range model gives way to a set of walls, roofs and platforms. The decor is placed only in free areas. The doors physically change position when opened. Through the closed gates should not be visible bright light, like a free way.

### How the water reads

The boat looks like a curled sheet with a round cabin. Barge has two equal roofs on a rectangular raft. Strizh has a forked stern and a high triangular mast. On the bow of each vessel there is a light stripe that allows you to determine the direction even at a pause. The foam goes for stern and quickly disappears.

Along the shallows, large flat pebbles are visible under the water. The ford is marked by a pair of columns with white tops on each bank. Moving glare does not cross the edge of the passable area.

> **Blockade.** A striped flag of trade is lowered at the pier. Next to the coat of arms there is a crossed bell. The color of the city is preserved until the change of owner.

## 76. Camera and touch controls

**The camera holds a dot under your fingers.** As the bridge grows, the bridge deck remains between the fingers. After selecting a squad, the field does not jump to the center of the formation. For a clear transition to the selected group, there is a button with a frame.

### Camera movement

The initial projection is orthographic with an inclination of 48° down from the horizon. On both planes north on top, right on top of a compass. We change the scale with the width of the view. The minimum increase accommodates the entire available area, taking into account the panels. The approach is limited so that there is room on the visible field to set the path for at least one detachment.

Before the fight, the frame of the future field appears on the map for a moment. The camera is 0.6 seconds closer to the meeting place. After the fight, we first show the starting point and updated banners, then return the previous review. During the transition, the combat simulation stands. With abbreviated animation, it is enough to change the plan with a short blackout.

### How gestures differ

| Action | Rule. |
| --- | --- |
| Touch. | When shifting up to 8 CSS pixels, the choice for letting go is triggered. The overlapping goals open with a compact list. |
| Pull the field | After the threshold, the camera shifts. Letting go after panning never assigns a goal. |
| Pull a marker or card | During the arrangement, the silhouette of the system moves. The inaccessible spot is shaded. For release outside the zone, the starting position is maintained. |
| Keep your fingers down. | Suppresses single touch until both fingers are released. Increase and decrease buttons are also available. |

In addition to dragging the card during the placement, the gesture that began on the panel remains for her until she is released. System interruption resets gestures and puts the fight on pause. When returning, an incomplete drag and drop confirms nothing.

> **Test.** Select a squad close to the panel, enlarge the image and release one finger above the water. Only the scale has to change. There's no order to move in the team log.

## 77. Campaign and negotiation screens

**On the map you can see the nearest solution and its price.** Clicking on Silt Court reveals the garrison and the state of the pier. Clicking on your army changes the bottom panel to a list of squads and a margin of path. An open card leaves the selected object visible.

### Persistent elements

At the top left is the coat of arms of the current power and the number of the round. In the center is gold and reserves, on the right is a personal holding counter and five holding divisions. The lights of the lighthouse itself display a series of leaders. The tap reveals the rule of victory and shows the opponents starting the series. When there are less than ten cities left, the divisions go out at once, and the entry in the journal names the lost city.

The “Turn Off” button is separated from the actions of the selected army. If orders are not given, you can return to free groups or continue. During someone else's move, the coat of arms of the current player is displayed here. When attacking a person, the move stops until a response is made.

### What opens up a choice

| Element. | Card contents |
| --- | --- |
| Treasury | Income of cities, foyages, trade agreement and content in separate lines. The forecast is accompanied by the note “Under current conditions”. |
| army or navy | Current MP, squads and a portrait of the commander. Clicking on the portrait reveals the name, rank and skills. The garrison has no command line. |
| Pathway | Before confirmation, the cost of movement, a separate collision fee and the remainder of the MP are visible. Outside the permitted passage, the reason for the stop is shown. |
| "Relationships" | Map of relations with the chosen power, list of other parties, attitude, state of war or peace, terms and conditions of treaties. |

In the negotiation window, we show what each side will receive and what conditions will cease to apply. Before the declaration of war, we draw a separate confirmation with the name of the power and the consequences for the treaties.

> **Accidental touch.** The player chooses a Carps port during peacetime. Open information about the owner and the negotiation button. The blockade order doesn't work. Even after the declaration of war, the blockade must be imposed separately.

## 78. Battle controls and accessibility

**Any order can be given on pause.** On the test screen of 568 × 320 CSS pixels after the system indentations, check eight squads, group selection, hours and purpose of the battle. When there is a lack of space, we curtail the explanations. The minimum touch area of the button is 44×44 CSS pixels.

### Before and in battle.

In the meeting window, we show the parties, commanders, the conditions of victory and the available exit path. The inaccessible action remains visible with the explanation “The path is closed” or “The waste has already been used”. After choosing a manual combat, the arrangement opens with a large “Start” button.

At the top of the battle are the target, timer, pause and speed of 1× or 2×. At the bottom, there are eight 48-pixel seats with a 4-pixel gap. The row occupies 412 pixels. The card shows class, composition and morale in different scales. The choice reveals the exact values and condition. Finger-to-finger on cards combines choice. To select individual touches, there is a "Group" button at the edge of the row.

| Mode | Confirmation on the field |
| --- | --- |
| Susha. | "Going" shows the goal and the path. "Attack" circles the target. "Keep" puts an anchor sign. "Back" shows the end of the maneuver. |
| Assault | After opening the gate, instead of strength, a yard control counter is visible. When reset, "Disputed" appears. |
| Water. | "Go", "Compet" and "Keep the circle" are accompanied by goal marks. The center of the circle shows the weights of the sides and the retention time. |

Complete withdrawal from the battle requires separate confirmation. It's on the pause menu. The team "Back" on the field has no such effect.

> **Checking without color or sound.** Their groups are marked in circles, strangers in rhombus. Choice adds a second frame. The error gives text next to the target and a crossed marker. In the settings, large text, shortened animation and disabling vibration are available. With enlarged text, details open in a scrollable window on pause.

## 79. Voice, music, and game cues

**The beach has two recognizable sounds.** A hollow wooden knock marks the player's decision. A short bronze ring signifies a change in the map. Low splash, wind and rare croaking fill the pauses between them.

### Dictionary of events

| Event. | Sound and feedback |
| --- | --- |
| Group selected | One quiet knock and a short response from the commander. There is only one answer in a group choice. |
| Order passed | A pair of rising notes and a short compression of the target marker. The event comes after checking the order. |
| Action is impossible. | The muted click, the cause text and the short pulse of vibration, if allowed. |
| The blockade has begun. | The ringing with the cropped after-sound, the crossed bell at the pier and the entry in the log. |
| Another round held. | One new sound of a five-note theme and fill in the next division. When you win, the whole phrase sounds. |

### Music responds to condition

The map has a calm chopping of strings and soft wooden beats. When the area is increased, the melody is retained. For one musical beat, the rhythm of the battle is added, on the water it is played by short bursts. In a dispute for a yard or circle, a second vote comes in. After the decoupling, the instruments subside in two strokes. At 2x the pace of the music remains the same.

Each species has three short choices. The Toads have a low trill, the Carps have a gurgle, the Beavers have a fraction, the Herons have a dry whistle, the Newts have a quiet overflow, the Otters have a ringing snort. A second response from the same team is possible in two seconds.

### Mobile playback

Music, environment and signals are regulated separately. In the test assembly, up to 12 simultaneous short sounds are left, two seats are reserved for important events. When overloading, we first remove long-distance steps. The incoming sentence takes precedence over the environment.

> **Back in the game.** After folding, we stop the reproduction. When you return to pause, the old sounds are not reproduced in a telescope. After touching, only the background of the current scene returns. All replicas and music loops are available without a network.

## 80. Route to Willow Bridge

Toads first move. The treasury after calculation of income and expenses is 338 gold, in reserve 79. Two cities already belong to the player. The five empty windows on the right show that the holding series has not yet begun.

### From the capital to the crossing.

1. The player touches the banner at Silt Court. Gulka appears at the bottom with four squads. Clicking on the portrait opens her card.
2. Touching the bridge puts a gold mark. Points show the way only for the chosen army. The player can approach the crossing or choose another target, saving all 100 MP.
3. "Going to the Bridge" confirms the route. There are about 55 steps on the road at a price of 0.7 MP per step. Upon arrival, Gulka will have about 61.5 MP left.

### Second team is next.

"Complete the move" is separated by a gap. If the player touches this button when the motion is available, the warning informs that the remainder of the MP will burn. Returning to the map preserves the army's choice and scale. The trip to the neutral Willow Ford can be planned separately.

## 81. Paused Land Battle

In the later round, Toads and Carp are fighting. After the arrangement, the player pauses the fight at a familiar crossing. Their detachments have round marks, the enemy has diamonds. The north and the bend of the river remain in their former places.

### Order before the clock starts

| Action | What you see on the field |
|---|---|
| Touch the third card | The light frame highlights 24 figures. The spearmen have 100 lineup points and 75 morals. |
| Select "Go" and specify the bridge | Target marker and route points appear immediately. The squad's standing still. |
| Specify another available target | The new order replaces the old one. There's only one route left on the field. |
| Press "Continue" | At the nearest stroke of the simulation, the squad begins to execute the last order. The clock goes at a speed of 1×. |

### Several squads.

To assemble a group, the player swipes on neighboring cards or turns on the "Group" and touches the necessary ones in turn. The order "Back" shifts the selected to their rear on the field up to 20 TU. For the exit of the entire army, a separate action with confirmation is provided.

## 82. An offer to the Carps

At the beginning of the first move, Toads open "Relationships." Five other powers are listed on the left. Picked Carp. Peace between the parties, both ratios are zero. The player opened a draft of the trade agreement.

### How to read the answer

1. Touching the line "Ready to accept" reveals the calculation. Two open paths to the market give 18 points, the ratio adds 0. 10 points are sufficient for consent.
2. Carp's going after Toads. If the deal goes through, Carp will be able to get 8 golds in this round. The Toads will get a raise for the first time at the start of their turn in the second round.
3. At the time of each accrual, the game checks both sides. If one of them has all the exits to the market closed, the payment for this move disappears.

### Dispatch and cancellation

"Propose" wastes the opportunity to appeal to the Carps in this round. After consent, the draft is replaced by a record of the current contract. Closing the window before sending retains the possibility of negotiations. "Declaring war" opens up a separate confirmation of the consequences.

## 83. Gulka's first choice

It was the first time Gulka had won defense against an army of another power. To the two points of experience for the victory, the trait “Intruder” added another one. Gulka reached second rank. To the third she needs to earn four more points. The player opens a window of development in his turn.

### Comparison on your army

| Option | What changes in the preview |
|---|---|
| Command I | The pennies' initial morale will rise from 75 to 78. A three-point increase is given to each detachment of the army. |
| Logistic I | The radius of view of the Gulka will increase from 48 to 51 steps. The movement points will remain the same. |

In the example, the player looks at the spearmen and chose the first option. Switching updates the signature and a pair of numbers above the buttons. The portrait, the scale of experience and the number of free elections remain in place.

### Fixing the decision

"Cancel" closes the preview. The free choice will remain until the next card is opened. After clicking “Confirm the choice”, the skill appears in the list of studied. Repeated tapping of an already disabled button does not change anything. The player will see a new morale when setting up in the next battle of the Gulka.

<a id="part-84"></a>

## 84. Mobile version stack

**React DOM + Capacitor, Babylon.js and TypeScript.** We open one WebView on the phone. Inside it, Babylon.js draws the game in one canvas via WebGL 2, while React displays menus and panels on top of it. Capacitor plugins link the game to the OS.

We design a single-player offline campaign with 24 provinces in landscape orientation. A difficult scenario for testing is 16 detachments of 30 fighters. All quality and speed thresholds are below preliminary. No measurements on the phones yet.

### What's in the first assembly

| Layer | Technology and its mission |
| --- | --- |
| Annex | `@capacitor/core`, CLI and iOS and Android packages. On the iPhone we use WKWebView, on Android – system WebView. `@capacitor/app` It says it's folding. `@capacitor/filesystem` Keeps the campaign. |
| Interface | React DOM and CSS for panels and buttons, taking into account screen cutouts. Zustand will come in handy when multiple panels need a general state. |
| Graphics | `@babylonjs/core` Controls the camera, buffers, materials and frame. `@babylonjs/loaders` reads GLB. WebGL 2 is required for a basic profile. The WebGPU is checked separately. |
| Models. | Blender for geometry, skeletons and clips. glTF Validator for export verification. Each mass model has two levels of detail and a common material for instances. |
| Simulation | TypeScript in strict mode, fixed step, Vitest tests. At the start, there will be enough data units and simple rules of movement. A server and a separate physical engine are not needed. |
| Assembly | Vite collects client and resources. Babylon.js packages are coordinated and fixed in the lock file. The inspector and the diagnostic menu are only included in the test configuration. |

### Why is Capacitor here?

The game and the panels use a single page context. If you add React Native on top of WebView, you have to synchronize two JS contexts. Switching to native rendering would require separately checking materials, touches, loaders, and scene recovery. In the first version, the browser and applications must play the same battle from the same client code.

> **Work cycle.** In the browser, launch. `npm run dev`. We do it for the phone. `npm run build` and `npx cap sync`then `npx cap run ios` or `npx cap run android`. For the release remain Xcode, Android SDK, Gradle and app signature.

Materials · [Capacitor](https://github.com/ionic-team/capacitor/blob/main/ARCHITECTURE.md) · [Assembly](https://capacitorjs.com/docs/basics/workflow) · [Two JS contexts](https://github.com/BabylonJS/BabylonNative/blob/master/Documentation/WhenToUseBabylonNative.md)

## 85. How an order travels through the system

The player selects a squad and touches the ground. Babylon.js defines a point on the map. The input module transfers the command to the simulation. It checks the availability of the route and publishes a new state. Target illumination appears immediately.

```mermaid
flowchart TD
    I["Gesters and buttons"] --> |Teams|S["Game session"]
    S -->|God| C["Campaign"]
    S -->|Tact|B["Battle"]
    C -->|State | P["Snapshots and Events"]
    B --> |State P
    P -->|Pointings| V["Babylon.js"]
    P --> | Summary | U["React DOM"]
    S -->| Checkpoint | D["Conservation"]
```

One team goes through four checks — active party, action availability, cost, and current status version. When the player refuses, he gets a reason. Before confirming the order, the client can show the route without changing resources.

### Module boundaries

| Module | Responsibility |
| --- | --- |
| `core/` | Instruction types, identifiers, rules, random number generator with a given initial value. No dependencies on the DOM and engine. |
| `campaign/` and `battle/` | Preserve the state of their regime, including diplomatic events and the effects of commanders. Module `session/` It switches modes, pauses the campaign, and accepts the outcome of the fight. |
| `view/` and `ui/` | Babylon.js draws a map and a fight. React receives the selected squad, numbers and events. The coordinates of fighters in React do not fall. |
| `platform/` | Storage, pause, sound and return from the background. The Capacitor Bridge transmits JSON-compatible messages. The exchange of positions remains inside WebView. |

> **An example of an exchange.** Orders. `MoveSquad` It contains a squad ID and a target. The picture for drawing contains the number of the tact, position and direction of the squads. Event. `SquadChanged` Updates the panel when the number changes. Drawing doesn't change the outcome of the fight.

Materials · [Transfer of data via Capacitor](https://github.com/ionic-team/capacitor/blob/main/ARCHITECTURE.md) · [Developments of the annex](https://capacitorjs.com/docs/apis/app) · [Local files](https://capacitorjs.com/docs/apis/filesystem)

## 86. How the renderer puts a frame together

**One engine, one active scene, one drawing cycle.** Owner of the cycle - module `view/`. When mounting canvas, he creates `Engine` and register `runRenderLoop` once. When unmounting, free up the cycle, subscriptions and resources.

### The path from touch to screen

1. **Enter.** We're keeping orders in line. The camera gesture is processed immediately. If there are ten movements of the finger before the next frame, use the final offset. Pressing and releasing are kept in order.
2. **Simulation.** Add to the drive the past time with a multiplier of 1 or 2. At pause, add a zero. While there is 50 ms, perform the next bar and subtract 50 ms. The three-step per-frame limit protects the interface after a delay. Excess time over the limit is discarded and recorded in statistics. The game will slow down at this point, the order of the teams will remain.
3. **Visibility.** Using the current camera, check the sections of the map or the boundaries of the squads. For visible groups, select the details. Outside the frame, the calculations of the rules continue, but you can miss the preparation of the poses of fighters.
4. **Movement.** We're keeping two completed pictures. Mix them with a factor from 0 to 1, dividing the rest of the time by 50 ms. Between the pictures, we smoothly change the position and direction. The price of smoothness is one stroke of image delay. The choice of the player is highlighted immediately.
5. **Drawing.** Fill in arrays of visible instances, send modified buffers, and call in. `scene.render()` once. The graphics processor converts the vertices, then calculates the color of the visible pixels. The interface is updated from events.

### How to Choose a Graphic API

| Conditions | Launch action |
| --- | --- |
| Normal assembly. | Create `Engine` check out `engine.version === 2`. If WebGL 2 is unavailable, show a clear message and write down the reason. |
| WebGPU Testing | Check it out `await WebGPUEngine.IsSupportedAsync`, build the engine, wait. `initAsync()`. Check the first frame with animation and army material inside the app. |
| WebGPU Error | Free up resources, replace canvas, and run WebGL 2 from the same state. For the already created context, changing the API to the same canvas can return `null`. Re-attempt to deactivate in this session. |

> **Criterion of choice.** WebGPU is turned on for proven devices, if the same battle after warming up is smoother, and loading and restoring the scene are error-free. API support by itself does not promise to increase speed.

Materials · [Engine](https://doc.babylonjs.com/typedoc/classes/_babylonjs_core.Engine) · [WebGPUEngine](https://doc.babylonjs.com/typedoc/classes/_babylonjs_core.WebGPUEngine) · [WebGPU](https://doc.babylonjs.com/setup/support/webGPU) · [Canvas Context](https://developer.mozilla.org/en-US/docs/Web/API/HTMLCanvasElement/getContext)

## 87. Avoiding unnecessary map rendering

**The map is almost motionless between moves.** At rest, you can stop the rendering while the player reads the provincial panel. While the camera is moving, it is important to quickly determine which parts of the map are actually visible.

### How to break the stage

| Object | Presentation in Babylon.js |
| --- | --- |
| Relief and roads | Start with a grid of 4×4 plots on the entire map. Combine the fixed geometry of a single material within a site. Areas outside the camera are cut off by the engine at their borders. A single model of the whole world would prevent such a cut-off. |
| Forest and stones | For each visible area and type of decor, use a common model and a static buffer thin instances. Write the matrices down once. For fixed objects, allowable `freezeWorldMatrix()`. |
| Provinces | Keep the boundaries separate from the terrain. The fill of possessions is the color of the peaks or the index of the province and a small texture palette. In the second case, when capturing, change the color in the palette. Allocation is stored separately. |
| Cities and armies | The city has a simplified model for the overall plan. The army is displayed with a marker and a banner. The full lineup is loaded only when moving into battle. |
| Signatures | Show the selected city and the nearest significant objects. When the camera moves, update the screen coordinates without reassembling the React tree. Hide overlapping signatures. |

### When to draw the next frame

Touching, zooming, new move, resource loading, and resizing mark the scene as altered. As long as the camera is moving inertia or the army is moving, frames are needed continuously. After stopping, show the last frame and stop drawing calls until the next event. Constant animation of the water in the basic profile is turned off.

To choose, we create a beam from the touch point. Check the simplified surface and markers. Decoration is excluded from the choice through `isPickable = false`. We use camera gestures. `scene.skipPointerMovePicking`And when releasing the finger, we clearly check if it was pressing.

> **Testing.** Compare the grids 2 × 2, 4 × 4 and 8 × 8 with the same camera span. Record the number of drawing commands, the time of selection of objects and the number of triangles. At rest, check the lack of new 3D frames and the response to the first touch.

Materials · [Scene optimization](https://doc.babylonjs.com/features/featuresDeepDive/scene/optimize_your_scene/) · [Thin instances](https://doc.babylonjs.com/features/featuresDeepDive/mesh/copies/thinInstances) · [Selection of objects](https://doc.babylonjs.com/features/featuresDeepDive/mesh/interactions/picking_collisions)

## 88. Rendering 480 fighters

**stancing** It allows you to transfer the geometry once and draw many copies of it with one command. Each copy has its own matrix of position and rotation. The number of drawing commands depends on the number of compatible groups, materials, and passages.

### How to form groups

1. **Check the visibility of the squads.** Expand the boundaries of each system with a margin for turning and extreme poses of animation. If the entire squad is outside the camera, let's miss his visuals. Inside the visible squad, you can draw all the fighters.
2. **Collect it by key.** In one group fall compatible model, level of detail, material, skeleton and texture of animation. We transfer color, posture parameters and matrix to the fighter. Different colors do not require different materials if the shader reads the color of the specimen.
3. **Update the dense array.** Visible instances fill the array from the beginning without passes. When permuting, we transfer the clip parameters, color and ID together with the matrix. So if you lose a fighter, the neighbor will not inherit someone else's animation.

### Two ways in Babylon.js

| Implementation | Where to apply and how to check |
| --- | --- |
| `InstancedMesh` | Initial implementation for moving fighters. Each instance has a JS object. It is convenient to change the position and check the visibility separately. It's a checkpoint for measurements. |
| Thin instances | We use it right away for decor. For the crowd, check if the bypass of objects takes a long time. Babylon.js sees the whole group, so we do the selection by squads before writing to the buffer. Update the boundaries after the changes. |
| Checking the winnings | Same models, camera, materials and animation. Compare the CPU time for selecting and assembling groups, loading buffers and p95 frame time. If there is no winning, leave the usual copies. |

> **Example.** Two types of models and two levels of detail yield four non-empty groups if both details are visible for both types. With one section of geometry and one material per group, that's four commands per pass. Land, decor, shadows and effects are considered additional.

Materials · [Ordinary copies](https://doc.babylonjs.com/features/featuresDeepDive/mesh/copies/instances) · [Thin instances](https://doc.babylonjs.com/features/featuresDeepDive/mesh/copies/thinInstances) · [WebGL Recommendations](https://developer.mozilla.org/en-US/docs/Web/API/WebGL_API/WebGL_best_practices)

## 89. Buffers and animations on the GPU

**The geometry of the model is loaded once.** Recurring fighters change position, color, and animation parameters. If the measurements show the advantage of thin instances, we allocate reserve arrays for each group and reuse them.

### What's the video chip?

| Data data | Volume of 480 fighters | When we update. |
| --- | --- | --- |
| Matrix 4 × 4 | 16 × 4 × 480 bytes = 30 KB | Motion footage. A full sending 60 times per second yields 1.84 MB/s. |
| Clip parameters | 4 × 4 × 480 = 7.5 KB | When changing a clip or rearranging. Store the first and last lines, phase shift and frame rate. |
| The color RGBA | Another 7.5 KB in Float32 | When changing sides or shifting sides. It can be replaced by a palette index if the material supports it. |

The volumes above refer to useful data. The driver and free buffer portion can increase the actual transmission. A challenge `thinInstanceSetBuffer("matrix", data, 16, false)` It creates a modifiable buffer. After recording the matrices of the group, we call `thinInstanceBufferUpdated("matrix")` once. The active length is determined by `thinInstanceCount`. Empty group off through `setEnabled(false)`And when the fighters arrive, we turn them on again.

Update the boundaries through `thinInstanceRefreshBoundingInfo()` with an additional margin for animation or set the checked boundaries manually. On the edge of the screen, we check the extreme poses. Outdated boundaries can hide a visible group.

### How to revive a crowd without hundreds of skeletons on a CPU

1. **Until assembly.** Bring the clips of peace, movement and action to the overall timeline. Through `VertexAnimationBaker` Write down bone matrices from frames in texture. In the manifesto, keep the ranges of lines. Individual GLB clips can start from scratch.
2. **In the game.** For a compatible skeleton, use `BakedVertexAnimationManager` attribute `bakedVertexAnimationSettingsInstanced`. The total time is updated once per frame. Each fighter is given a phase shift. The top shader reads the pose and shifts the tops.
3. **Testing.** Check the order of the bones and the initial posture of both details. One-time clips to complete explicitly. In normal mode, there is no mixing of clips and interpolation between baked frames. Check the jumps on a large scale.

Materials · [Buffers of copies](https://doc.babylonjs.com/features/featuresDeepDive/mesh/copies/thinInstances) · [Baked texture animations](https://doc.babylonjs.com/features/featuresDeepDive/animation/baked_texture_animations) · [VertexAnimationBaker](https://doc.babylonjs.com/typedoc/classes/_babylonjs_core.VertexAnimationBaker)

## 90. Details at different scales

**The level of detail (LOD) is selected by the size of the fighter on the screen.** In an orthographic camera, the distance to an object is a poor description of its apparent size. We project two points in the height of the model into the screen coordinates and measure the difference in CSS pixels.

### Example of geometry budget

For the test, prepare a model for 600 triangles and a simplified one for 180. All 480 detailed models will yield 288,000 triangles per main pass. If you leave 120 detailed and 360 simplified, you get 136,800. This is 47.5% of the original amount. The frame time depends on the materials, animation and the number of pixels painted.

### Switching rules

| Status | Action |
| --- | --- |
| Bigger than 32 px | Activate LOD 0. Save the silhouette, color of the faction and readable animation. For a dedicated squad, you can leave the details longer. |
| 24 to 32 px | Keep the current option. Different thresholds when approaching and removing remove frequent changes in models. At the first appearance, select LOD 1. |
| Melt 24 px | Go to LOD 1. Remove small details, maintain height, foot support, compatible skeleton and materials. |
| Map outline | Show the banner, type of army and number. Do not keep the full geometry of the fighters in the campaign. |

We check the thresholds on the real screen. You can choose LOD for the whole squad. In orthographic projection, identical fighters often change detail at the same time. In the example above, the four selected units retain high detail, the remaining twelve have already switched.

> **How to check.** Slowly run the camera through both doorsteps. Compare frames with fixed LOD 0 and with switching. Check the silhouettes, foot position, color and phase of the clip. If there are fewer triangles and the time is the same, check the pixel costs and transparent effects.

Materials · [Levels of detail](https://doc.babylonjs.com/features/featuresDeepDive/mesh/LOD) · [Cameras](https://doc.babylonjs.com/features/featuresDeepDive/cameras/camera_introduction)

## 91. Materials, shadows and effects

**Basic style - matte low-poly models, one directional light source and soft contact shadows.** Simplified lighting helps you read factions on a small screen. Artistic details are added after measurements of the main passage.

### What exactly is Babylon.js drawing?

| Part of the frame. | Implementation for the first version |
| --- | --- |
| Land and buildings | Opaque `StandardMaterial` with the color of the tops or satin. Soft dimming at the base of the walls baked into the texture or top. For decor without reaction to light, use a material with turned off lighting. |
| Troops | Reduce the body, equipment and fine details to one section of the model and one material where possible. Transmit the color of the fraction to a copy. After importing the GLB, check the actual number of sections, materials and shaders. |
| Contact shadows | In basic mode, use a simple spot under the squad on the relief. For enhanced quality, test separately `ShadowGenerator` with a limited list of major facilities. Drawing a shadow map adds a pass. |
| Smoke and dust | Use a pool of short-lived particles, limit their number and area. Multiple transparent layers above a single pixel cause the GPU to repeat. Disable the effects. |
| Selection and HUD | One ring or contour under the selected squad. Status band per unit. The panels and text remain in the DOM. Do not create a separate DOM element for each fighter. |

### How many teams do you get?

With one section per group, four groups of fighters demand four teams per pass. Two sections per group will make eight. If all eight are re-drawn in the same shadow map, we get a total of 16 teams only for fighters. Real values are verified through `drawCallsCounter`.

> **Order of experimentation.** First, measure the opaque scene. Then add shadows, dust and smoothing separately. Full-screen glow, blur, reflections and SSAO in the basic version do not include. Measure and close view at the gate, where the effects cover most of the screen.

Materials · [Materials Babylon.js](https://doc.babylonjs.com/features/featuresDeepDive/materials/using/materials_introduction) · [Shadow maps](https://doc.babylonjs.com/features/featuresDeepDive/lights/shadows) · [Frame counters.](https://doc.babylonjs.com/features/featuresDeepDive/scene/optimize_your_scene/)

## 92. Models and textures without a network

**Assembling must begin combat in air mode after a clean installation.** Even a local GLB can contain external links or require a decoder that Babylon.js by default downloads from the network. Check the model and all its dependencies.

### Resource preparation

1. **Blender → GLB.** Coordinate the scale, axes, reference point and names of clips. Prepare both details. Run out the glTF Validator and write down the number of triangles, sections, materials, bones, texture sizes and extensions used in the manifesto.
2. **Vite → Capacitor.** Pack models, fonts, sounds, animation textures and decoding modules locally. Check the links in the collected application. Call once. `registerBuiltInLoaders()`. Download models through `LoadAssetContainerAsync`.
3. **Stage loading.** First, show the indicator. Prepare the necessary models and warm up several frames with real combinations of materials, instantiation and clips. After the first correct shot, open the control. Check the delay in the first appearance of each effect.

### What to squeeze

| Resource | Decision and costs |
| --- | --- |
| Color textures | For the first check, the color of the peaks and a small satin will be enough. The 2048×2048 RGBA8 occupies 16 MiB with no reduced copies and approximately 21.3 MiB with a full chain of mip levels. The compressed size of the PNG on the disk is not an indicator here. |
| KTX2 / Basis Universal | If we are stuck with texture memory, prepare KTX2 using KTX Tools. Set up local paths `KhronosTextureContainer2.URLConfig` before the first load. Check the target GPU format and unpacking option in RGBA. |
| Geometry | Compare Meshopt and Draco if models take up a lot of space. Compare the size of the application and the decoding time. Locally supply only the necessary decoders. Bone matrices are stored without loss and without color correction. |

For WebGPU, WGSL shaders are preferred. If the conversion of GLSL to WGSL remains, we supply the glslang and twgsl modules locally and check the launch without a network.

> **Control of resources.** After the transition, release the subscriptions, containers, materials and textures of the departed scene. Shared resources are managed by a separate owner. Do not unload them while they are in use. Check ten conversions and no external requests with an empty cache.

Materials · [glTF Validator](https://github.khronos.org/glTF-Validator/) · [Downloaders.](https://doc.babylonjs.com/features/featuresDeepDive/importers/loadingFileTypes) · [GLB and decoders](https://doc.babylonjs.com/features/featuresDeepDive/importers/glTF/) · [Ways of KTX2](https://doc.babylonjs.com/typedoc/classes/_babylonjs_core.KhronosTextureContainer2) · [WGSL](https://doc.babylonjs.com/setup/support/webGPU/webGPUWGSL) · [KTX Tools](https://github.khronos.org/KTX-Software/ktxtools/ktx_create.html)

## 93. Resolution, thermal limits, and quality

**The 3D resolution is changed separately from the interface.** As the upper limit for the first test, take 1920 × 1080 pixels while preserving the proportions of the screen. On a small display, do not stretch the buffer above the physical resolution.

### How to calculate the size

Let the base size be 1920 × 1080. The scale of 0.85 gives 1632×918 and 72.25% of the original pixels. The scale of 0.75 gives 1440 × 810 and 56.25%. This helps with the high cost of coloring pixels, but almost does not change the cost of finding a path.

For manual control, turn off automatic adjustment to the density of the screen. Transmitting in `engine.setHardwareScalingLevel` The ratio of the canvas width in CSS pixels to the target buffer width. For example, for 960 CSS pixels and target 1440, we get 0.667. Check the final size through `getRenderWidth()` and `getRenderHeight()`.

### How to change quality during combat

| Observation. | Action |
| --- | --- |
| The phone holds 30 FPS | Keep a basic profile. Turn on 60 FPS if the device holds them after warming up. In both profiles, the simulation works in the same step. |
| p95 above the threshold three times in a row | Measure with 2 s windows. When loading on the GPU, first reduce particles and dynamic shadows. Then lower the scale by one step. When overloading the CPU, check the selection of objects and clocks. |
| There's a steady supply | Return one stage after 15 with stable operation with a margin of processing time. Do not improve the quality of one successful shot. Exclude downloads and returns from the background from statistics. |

> **Racing protection.** The thresholds for 30 and 60 FPS are given in section 96. After the scale change, reset the measurement window. The interface and touch coordinates remain in CSS pixels. In the corners of the screen, re-check the target selection.

Materials · [Scope of rendering](https://doc.babylonjs.com/typedoc/classes/_babylonjs_core.Engine) · [Optimizing WebGL](https://developer.mozilla.org/en-US/docs/Web/API/WebGL_API/WebGL_best_practices)

## 94. TypeScript, Worker and WASM

**First, we measure the operation of the main stream.** While 16 units have time to update without delays in entering and skipping frames, we leave the simulation in it. A single interface of commands and images will allow you to transfer calculations later.

### Organization of data in TypeScript

| Data data | How to keep it. |
| --- | --- |
| Campaign and rules | Normal TypeScript structures. For 24 provinces, simple tests and clear conservation are more important. |
| Frequent calculations | To display the positions X and Z, the angles and speeds are stored in separate `Float32Array`. Number of units in `Uint16Array`. Reuse buffers and time vectors. For rules, we use whole units with a clear rounding. The permanent ID is separated from the model index in the frame. |
| Interactions | A direct search of 16 squads gives 120 pairs. For 480 individual models, 114,960 pairs would have been produced. Local dilution, if necessary, uses neighboring cells of the grid. |
| Interface | Teams and reports take place on events. Raw matrix fighters do not fall into the React, Zustand, JSON or native Capacitor bridge. |

### When to change implementation

1. **Web Worker.** If long calculations interfere with touch, take the state and step of the simulation. Entrance is orders with a tick number. The way out is shots of squads. Rendering, sound, and interface remain in the mainstream. First, check out the simple exchange of small messages.
2. **Transmitted buffers.** For expensive copying, use `postMessage` transferable `ArrayBuffer`. One owner works with a buffer at a time. Prepare three buffers so that two images remain at the renderer for interpolation. Return the released buffer to the Worker.
3. **Rust → WebAssembly.** WASM is a binary format that runs WebView. If a specific numerical calculation remains slow, compile it into `.wasm` and call for all the units. Include in the comparison data preparation, exchange, start time and build size.

> **A utility check.** If the frame takes 20 ms due to the load on the CPU, and the expensive function takes 2 ms, its acceleration four times gives 18.5 ms before the exchange. A 60 FPS requires about 16.7 ms. Transfer makes sense when it improves a measurable problem.

Materials · [WebAssembly](https://developer.mozilla.org/en-US/docs/WebAssembly/Guides/Concepts) · [Transfer of buffers](https://developer.mozilla.org/en-US/docs/Web/API/Web_Workers_API/Transferable_objects) · [Vite Resources](https://vite.dev/guide/assets.html)

## 95. Where frame time goes

**A low FPS does not in itself indicate a cause.** In the test assembly, we add a small panel and a measurement record. During the run, we store numbers in memory. After running, we unload the summary without frame recording on the disk.

### What to measure

| Tool. | Indications and limitations |
| --- | --- |
| `performance.now()` | Separately measure tact, route construction, squad selection, matrix packaging and call `scene.render()`. Returning from the function does not mean that the GPU has finished the frame. |
| `SceneInstrumentation` | `drawCallsCounter` counts teams off-screen. To measure the selection of active objects, include `captureActiveMeshesEvaluationTime`. Separately record the number of visible groups and instances. |
| `EngineInstrumentation` | With the support of timers, enable `captureGPUFrameTime`. Meaning. `gpuFrameTimeCounter` In nanoseconds, divide by a million to be translated into MS. If unavailable, mark the pass. During warm-up, check the duration of the shader compilation. |
| The device. | Verify WebView frame intervals with system tracing in Perfetto or Instruments. Check the graphics process, memory and frequencies, if available. CPU and GPU times may overlap. The simple amount is misleading. |

### How to localize the cause

| What you see in the replay | Next experiment |
| --- | --- |
| At a scale of 0.75 frames became significantly shorter | Return the permit. One at a time, turn off shadows and transparent effects. Check the time of the GPU and the area of transparent layers. |
| Without animation, crowds disappear delays | Repeat one episode with normal skeletal animation and baked clips. Compare time and memory. |
| Delay in the first effect | Measure file loading, decoding, and shader compilation. Warm up only expensive options. |
| After each fight, memory grows. | Check the number of scenes, textures, materials, subscriptions and active cycles. Compare the memory images after the same transitions. |

> **The rule of experiment.** In one run, we change one setting. After searching for the cause, repeat the test in the release assembly with a closed inspector and without a diagnostic panel.

Materials · [Babylon.js counters](https://doc.babylonjs.com/features/featuresDeepDive/scene/optimize_your_scene/) · [SceneInstrumentation](https://doc.babylonjs.com/typedoc/classes/_babylonjs_core.SceneInstrumentation) · [Android](https://developer.android.com/games/optimize/gameperformance) · [Apple](https://developer.apple.com/documentation/xcode/analyzing-the-performance-of-your-metal-app/)

## 96. Acceptance tests on phones

**The first prototype covers the transition from map to battle and back.** You need an open field, a narrow gate, two types of squads, sensory orders, crowd animation, interface and counting. On this stage, we decide on further optimization.

### Preliminary targets for the same battle

| Indicator | Basic profile | Elevated profile |
| --- | --- | --- |
| Frequency and budget | 30 FPS, 33.3 ms | 60 FPS, 16.7 ms |
| p95 frame interval | Up to 35 ms. | Up to 18 ms. |
| Simulation and AI | 20 Hz and 4 Hz | 20 Hz and 4 Hz |
| Test load | 120, 240, 480 fighters | Same scenario. |
| Initial quality | Scale 0.85, simple shadows | Scale 1.00, simple shadows |

The p95 threshold means that 95% of the intervals between the frames displayed must meet the specified time. Separately, we consider pauses longer than 100 ms, the delay from touch to illumination and the loading time of the battle. The interval is measured from frame to frame, including delays. We do not consider the challenges of the cycle without drawing individual frames.

### Verification protocol

1. **Devices.** Budget Android, mid-range model and the oldest target iPhone. Lock the model, OS, WebView, graphical API, screen frequency, resolution and power saving mode.
2. **Repeats.** Record the map, the initial value of the generator, orders on clocks and the route of the camera. For each size of the army, compare three modes - simulation without graphics, drawing ready-made poses and the whole game. For comparison, techniques disable quality adaptation.
3. **It's a long load.** Activate the adaptation. Cycle a heavy fight for 15 minutes. Compare the first and last 3 minutes. Write down p50, p95, pauses, memory, and the actual quality level. Repeat ten transitions from the map to the battle and back.
4. **Recovery.** Curtail and resume the game, close it in combat, run without a net. Check the saves, the selection of the squad after the change in size and the matching outcome when repeating the same orders.

> **The decision to proceed.** Expand the content after passing the basic profile on the target devices. If the threshold is broken, keep the problem repeat and return to the diagnosis from section 95. All of the above values remain targets until measurement.

Materials · [Android profiling](https://developer.android.com/games/optimize/gameperformance) · [Apple Tools](https://developer.apple.com/documentation/xcode/analyzing-the-performance-of-your-metal-app/) · [Status of the annex](https://capacitorjs.com/docs/apis/app)

<a id="part-97"></a>

## 97. Resuming an interrupted battle

The player can fold the application on the screen of the offer of the world, at the placement and at the last second of the assault. When he returns, he sees the same task on pause. As long as the app is closed, game time is worth it.

### Contents of a single conservation

| Part part | Minimum data |
| --- | --- |
| Title: | Format versions, maps and rules, record number, checksum, current mode. |
| Campaign | The turn and phase of the course, the report, cities, gates, troops, reserves, relations, terms, series, heroes, fog of war and the pending request. |
| Meeting | ID, participants, starting points, window, parameters of the parties, right of withdrawal. In combat, tact, orders, routes, timers, effects and generator state are added. |
| Returns | Last applied outcome ID, waiting for an increase, unclosed result window. The camera and the allocation are kept separate from the rules. |

### Recording without double accrual

Write another full entry in the free or older of the two slots. After reading, check the length, version and checksum. At launch, select the newest whole record. On the phone we use Filesystem, in the browser - IndexedDB. If there is not enough space, we leave the previous record and show the time of the last successful save.

Save after the action taken on the map, before the change of mode, every five game seconds of the fight and when you request a pause. Records are coming in succession. The Gone to the Background event attempts to complete the current record. With a sudden closure, a rollback to the last whole point is allowed.

> **Testing.** Interrupt the process between winning and giving experience. Either the result that has not yet been applied will be restored, or the map that has already been updated. When the same ID is presented again, the flag, possession counter and reward remain the same.

The migration is carried out on a copy. An old battle in progress requires compatible rules. If they are not, we suggest returning to a separate saved point before meeting with a warning of lost progress.

## 98. Development order

The most expensive mistake for a small team is to draw all six nations and only then notice that it is impossible to give an order on the phone at the bridge. First, check one recognizable area with a complete transition from campaign to battle and back.

### Stages and verifiable result

| Phase | What should work for the show |
| --- | --- |
| 1 · Willow Bridge | Two types of detachments, two temporary appearances, a crossing, a ford and a gate. Tap opens the way, the meeting maintains the direction, after the result, the same squads return to the map with losses. |
| 2 • Loading | Combat in crampedness, 480 pieces, pause, distance, gestures, counting and repetition. On the two mobile platforms, comparable logs and frame time profiles were obtained. |
| 3 · Campaign | 24 cities, one bot, neutrals, six classes, full economy, retreat and siege. You can lose the last city or hold ten to the end. |
| 4 • Water | Three ships of different types, six ports, a common market, a circle, a blockade and revenue. One action of the fleet changes the next sheet and the calculation of the gate. |
| 5 - Council | Five bots, treaties, generals and admirals with all the skills. It is necessary to check the war with an ally, the loss of the group and the continuation of the saved round. |
| 6 · Issue | Final models, effects, sound, training campaign and accessibility. Complete the entire game without a net, then repeat performance checks with the finished graphics. |

### The boundaries of the first version

One author's card, one race after five lights and a separate training start. Multiplayer, server economy, random worlds, transporting an army on ships and fighting three sides in the same field are currently excluded. There are enough resources to hire the party itself. There are no real waiting times.

> If the production of models lags behind, we preserve the silhouettes of classes and the color of the fraction, reducing the number of decorative options for buildings. It is impossible to remove fighters from view, change the threshold of victory or simplify the rules using the phone model.

## 99. Balance numbers to stress-test

The control examples below are obtained by arithmetic according to the design rules. They allow you to notice an error in the code even before the first batch. To find out if it is interesting to play, you need separate runs with bots and observation of people.

### How to Recreate Extreme Cases

| Installation | Expected result and conclusion for the test |
| --- | --- |
| The whole map. | The base amount of 24 cities is 900 gold and 300 reserves. Six outdoor foyages yield another 150 gold before contracts and maintenance. The income of the missing town is easy to spot. |
| 100-point gate. | In the radius from the beginning of the battle, four ordinary detachments open the entrance for 26 seconds. Three such detachments and a wagon - for 14 seconds. Measure when a savings of 12 seconds justifies cost and place. |
| Double siege. | Only from land you need four beginnings, with its continuous blockade - three. If the blockade is removed after the first check, the second will have 40 goal points. |
| Barge and Boat in a Circle | Both vessels are full, the distance is up to 16 TU, the first exchange on the 20 bar. On the clock 400, there are 0s and 20s. The boat wins before the lap check. With Barge's 3-point shield from Logistics III, 3 and 20 remain, and Barge wins on retention. |

If in the last scene the first exchange is on a clock 40, both ships with the remaining 5 and 24 survive without a shield. The barge takes a circle. The shift only changes the winner for a second. The test should show whether the player sees the moments of the next exchange and the end of retention.

### Comparison of strategies

Run six starter permutations for each set of bot solutions, keeping the initial signs of people and bonuses separate from the geography. Change only one factor in one experiment. Collect the round of the first capture, the tenth city, the length of the longest series, spending by class and the number of trade breaks.

> Long simulations are stopped in the test environment after 100 rounds and counted separately as incomplete. Awarding a victory to the gold leader would skew the conclusion of deadlocked strategies.

## 100. Admission of the first campaign

Take two games for the final run. The training player must deal with the city, the crossing and the first order. In the full game of Carps with five opponents, we check that trade, diplomacy, battles and the development of commanders really change the decisions on the map.

### What the tester checks

1. **It's one place.** To begin the meeting on the bridge, in the corner of the world, at the gate and at the cape. The reverse conversion returns reference points with an error of up to 0.01 steps. The change in quality does not close the available passage.
2. **One outcome.** Record the orders of both bots. Repeat without graphics, then with graphics at 1× and 2×. Verify the status of each squad, awards, flag and treasury. Differences in human decisions in the manual batch are permissible.
3. **Treaties.** Accept trade, block a partner's only voyage, wait for payment and lift the blockade. Check the loss of income and recovery only on the next payment. Check the ally's rejection of the call.
4. **Fifth fire.** Lose the tenth province at the fourth mark, take it back to the end of the round and see one mark. Repeat with eleven cities and one loss. At the fifth mark, open the results.
5. **Back in the game.** Launch without a net, curl up with an injured admiral and skill selection, restart. Conduct two more moves, checking the availability of the hero and the uniqueness of the stage issued.

### What's still a hypothesis

In the first five sessions, observe without the help of the developer. Ask each new player to show the location of the future battle, explain the loss of the voyage and choose a skill for the next hike. If two independently make a mistake in one place, redo the explanation and repeat it with new participants. Such a group reveals incomprehensible screens, it is too early to assess the overall balance.

> **Condition of release.** There's no reproducible campaign loss, double awards closed for no reason for crossings and hovering on someone else's go. Passed the basic profile on the agreed devices. The final report contains build and map versions, error repetitions, and actual measurements.
