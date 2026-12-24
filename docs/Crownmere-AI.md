# Army behavior in Crownmere

Specification and acceptance criteria for land and naval battles, provincial defense, and fleet operations in the campaign.

## Goal

Players should be able to read an opponent’s plan and respond to it. If spearmen cover one side of an archer line, cavalry looks for another approach. If cavalry has already reached the rear, spearmen can turn to intercept. A breached wall, loss of cover, or arriving reserve can change the plan during battle. This behavior uses the same battlefield information and unit stats as the rest of the simulation.

## Design references

* Siege planning separates opening a passage, committing troops, and allocating reserves. In Crownmere, an effective breach changes the priorities of other units, including those waiting for siege engines. [Creative Assembly’s GDC 2016 siege talk](https://media.gdcvault.com/gdc2016/Presentations/Arsenault_Andre_Have_Fun_Storming.pdf#page=37)
* Available actions compete based on target value, accessibility, and risk along the way. Crownmere uses that principle to compare threats and withdrawal destinations for cities, and to evaluate targets and approaches for units. [The Battle for Wesnoth](https://wiki.wesnoth.org/RCA_AI)
* Siege engines evaluate gates separately, and target selection accounts for the matchups between unit classes. Crownmere’s assault decisions consider damage to fortifications, approach time, and whether a weapon has a shot at the wall. [Petra from 0 A.D.](https://github.com/0ad/0ad/blob/master/binaries/data/mods/public/simulation/ai/petra/attackPlan.js)
* Comparing candidate positions and coordinating them across a group helps reserve suitable approaches. Crownmere scores flanking positions and routes while accounting for orders already given to other units. [Matthew Jack’s Tactical Position Selection](https://www.gameaipro.com/GameAIPro/GameAIPro_Chapter26_Tactical_Position_Selection.pdf)
* A vassal’s assessment depends on treatment by the overlord, ability to pay, and relative strength. In Crownmere, these factors influence the choice between negotiation and breaking away. A shortage makes immediate delivery of that resource more valuable. [Vox Populi](https://github.com/LoneGazebo/Community-Patch-DLL/blob/master/CvGameCoreDLL_Expansion2/CvDiplomacyAI.cpp#L52761)
* Evaluate the gains of an attack against the risks of a long march, allied intervention, and opening another front. [Freeciv](https://github.com/freeciv/freeciv/blob/master/ai/default/daidiplomacy.c#L742), [Unciv](https://github.com/yairm210/Unciv/blob/master/core/src/com/unciv/logic/automation/civilization/MotivationToAttackAutomation.kt#L44)

The coefficients, maneuver sizes, and rules below apply to Crownmere. AI decisions run locally and work offline.

## General rules

1. Use available intelligence. A unit hidden in a forest becomes a valid target once spotted. Until reacquired, pursue only its last known position.
2. Players, allied AI, opposing AI, and both sides of auto-resolve share obstacles, weapon ranges, fatigue, supplies, and rules of war. The player retains control of their units. Replays execute the recorded orders.
3. Keep the current decision when two options score equally. If a target becomes unavailable, move on to the next candidate. Reuse an active order across frames. Run inexpensive distance and terrain checks first, then find paths for a shortlist.
4. Commander and ruler traits set risk tolerance. A cautious commander waits longer for nearby units. An aggressive commander counterattacks sooner. All commanders respect terrain restrictions.

## Field battles and crossings

* Assess the visible threat for each side using distances, nearby friendly and hostile forces, directions of attack, target condition and type, and units already assigned to the target.
* At a narrow crossing with open banks, move infantry out of cover. If forward riders have overtaken the infantry and the enemy is still far away, allow infantry up to seven seconds to catch up. Missile troops can cover the entrance from the bank before a target appears. Clear the path for the next unit only when a free position to the side preserves a line of fire.
* If a formation runs into its own line, look for a short arc around it. If two neighboring groups block the diagonal routes, back up a step and go around the edge of the formation. Near water, consider the full formation width from the first movement step.
* Moving catapults and trebuchets check for a clear trajectory to visible targets. Halt and fire when a shot opens up. If an immediate threat is nearby, withdraw the crew first.
* Compare a direct cavalry attack with approaches on both flanks. Consider the map edge, slope, route length, woodland, stakes, spearmen, and space to move around the line. Reaching missile units or engines is especially valuable while infantry pins their escorts. Use a passable lane at narrow crossings and abort a maneuver if an intercept makes it too risky.
* When infantry pins the enemy, evaluate the cavalry’s angle against the battle line and target facing. Charge as soon as the route is open, including before reaching the staging point. Both wings can strike simultaneously from different directions.
* Compare the infantry’s approach time with the time needed for cavalry to go around and build speed. Factor in fatigue and weather. Allow a longer detour to reach missile troops. Use a smaller delay allowance against fresh, tightly formed spearmen.
* If the staging point comes under fire, look once for another spot on the same flank within the original time allowed for the maneuver. Reassess the route if spearmen appear, including after switching to independent orders. Check the approach as far as the point of contact. An escort behind the target may arrive too late to intercept the cavalry.
* Infantry pins the enemy front. Spearmen screen missile units and respond to cavalry. Missile units select targets in range and disengage from exposed contact if they have room. Horse archers exploit their mobility. Units can spread under missile fire and close ranks before contact. Account for fatigue when choosing when to sprint.
* Defenders hold a line while it remains advantageous. Incoming fire, a breakthrough, or a local advantage can prompt a counterattack. Units in ambush hold in woodland until the enemy approaches or their waiting time expires. With no visible targets, the attacker searches the area where the armies should meet. After 90 seconds of battle, the search extends to the flanks. Search direction depends on map size, elapsed time, and the unit’s position in its army roster.

After 90 seconds, if the only visible target is a distant commander’s bodyguard, one mobile unit resumes the search. If the attacking side has no more than two line units left, its missile troops prioritize visible combat units over a distant bodyguard. A bodyguard can still be attacked when it poses an immediate threat.

## Assault and defense

* Compare the time and risk involved in opening different routes. Rams and ballistae attack sections they can reach. Escorts leave room for the engines to maneuver. Missile troops suppress crews and wall defenders whenever they have a line of fire.
* Defenders occupy useful posts and keep a reserve near the courtyard. They respond to ladders, engines, and open passages. When choosing a new route, account for threats at the entrance and friendly troops already queuing there.
* After the enemy enters town, assign interceptors within the same ring of walls. Commit up to two melee and two missile units per enemy unit. Keep guards in the courtyard while the enemy is still far away. Reinforcements outside the fort use field tactics as long as enemy combat units remain outside and the courtyard is secure.
* Reassess the route if troops get stuck at ladders or passages. Plan for the next ring of fortifications once the outer ring has been breached.
* Deploy missile troops on intact wall sections with accessible stairs. If a gate is already destroyed before the assault, deploy missile troops farther inside behind the entry. Maintain coverage of other sectors during a local breakthrough.
* Account for the height and material of the parapet when firing from outside. Close-order infantry can meet a frontal attack from inside a breach. An attack from the rear bypasses that advantage.
* A heavy engine may shortcut a turn only after checking clearance across the full width of its formation. A ram must still reach its target after rerouting.

## Naval battles

* Evaluate available targets, the local balance of forces, ship condition, shallows, and the risk of losing a control zone. Account for the commander’s risk tolerance.
* Fast ships can flank the enemy and intercept a breakthrough toward barges. Escorts protect transports. Damaged ships pull back from concentrated fire.
* In the campaign, check intelligence and passage rights before dispatching a fleet. If a port is threatened, compare the forces, the chance of joining another squadron, and the movement remaining for battle. An outmatched fleet seeks a safe position or an operating port for repairs.

## Campaign

* Before a siege closes, compare observed hostile armies with the garrison, the army in town, available support, and fortifications. Consider the importance of the commander. Hold the city if the risk is low.
* If a city is threatened, compare keeping its full defense, leaving part of the force inside, taking a reserve to a position within reinforcement range, preparing a woodland ambush, and withdrawing the commander to safety.
* Use remaining movement points, passable routes, and passage rights. Once a siege has closed, preserve its movement restrictions. A reserve that withdraws should stay clear of the trap for the rest of the turn.
* Withdraw the commander beyond reinforcement range only when the enemy clearly outmatches them and a safe route home exists. Hold the last province and Crown Court. Detaching cavalry requires at least three combat-ready units and enough strength left to defend.
* When scouting, stop on the approach to a foreign city. If an undiscovered border interrupted the previous march and the next step would cross it, consider other targets. Keep ordinary multi-turn routes through accessible territory.

### Declaring war

The AI compares a land campaign, a naval expedition, and maintaining peace. It checks route access, forces at the target, available funds, and its ability to defend home cities after dispatching an army. Recently lost provinces are stronger candidates for recapture. Intelligence about foreign wars and alliances carries less weight as it ages.

### Independence and support for an overlord

* On their turn, a player who is a vassal can open negotiations, issue an ultimatum, or declare war, including in a two-faction game. Declaring war ends vassalage immediately. Breaking a truce requires player confirmation. If the terms are rejected, vassalage continues and the vassal decides whether to declare war.
* An AI vassal weighs tribute and relations with its overlord, its own strength and reserves, border threats, and shared enemies. It considers ruler traits and known wars involving the overlord. After rejection, it reassesses the risk. It waits five rounds before offering independence terms to the same party again.
* An overlord can release a vassal voluntarily, accept a deal, request a higher payment, or offer independence in exchange for help. It evaluates ongoing sieges and wars, army and navy expenses, production, famine, and deliveries already promised. The calculation uses available intelligence about a partner’s reserves.
* The first payment is delivered when the deal is signed. The more acute the shortage, the higher the value of the portion of the first delivery that fills it. Future payments are worth less. Gold, food, timber, stone, and iron can all be offered. Former vassals and overlords can agree to a pact or an alliance between equals. Independence survives contract expiry or failed future deliveries.

## Acceptance criteria

For a coordinated flank, record the choice of maneuver, the attack order, and the first damage inflicted by riders carrying out that order on their assigned target. Measure the angle against the target’s facing at the first strike. A strike is frontal if the archers turn in time to face the cavalry. Count angles of at least 60° as a flank or rear attack when comparing runs. This threshold is for analysis only.

Compare the same deployment with and without a screen on one flank. Check ambushes, narrow passages, missile units creating distance, visibility, and replay fidelity. In assaults, check damage to defenses and defenders, and movement through the available routes. In the campaign, test city threats with different force ratios, access to woods, and availability of a commander. Verify the effects of completed actions across turn changes and check for duplicate units.

### Verification

Run the following checks from the repository root.

```sh
pnpm --filter @crownmere/simulation test src/battle-field-ai.test.ts src/battle-siege-ai.test.ts src/battle-siege-traffic.test.ts src/realm-ai-defence.test.ts src/naval-ai.test.ts src/realm-ai-fleet.test.ts
pnpm --filter @crownmere/simulation exec vitest run --config benchmarks/siege.config.ts
pnpm --filter @crownmere/simulation test src/realm-independence.test.ts src/realm-ai-independence.test.ts src/realm-ai-fronts.test.ts src/realm-ai-council.test.ts src/realm-negotiation.test.ts src/realm-food-negotiation.test.ts
```

The siege benchmark runs four assaults at each of six fortification tiers. It compares two battles with matching rosters, an attack with eight units and a siege train, and an attack by twelve units against eight. The table gives the time of the first successful crossing, battle duration, and how the battle ended. Test scenarios with delayed reinforcements separately when assessing large-city balance.

Field battles, crossings, and ambushes can be run separately across all nine combinations of AI temperaments. The table gives the winner, battle duration, how the battle ended, the longest uninterrupted traffic jam recorded by the movement counter, and the number of stones launched. To run one map, add a filter such as `-t rice-bridge`. The benchmark measures win rates as observed.

```sh
pnpm --filter @crownmere/simulation exec vitest run --config benchmarks/field.config.ts
```

Use these three scenarios for manual checks in **Tactical Battles**.

| Battle | What to change | What to watch |
|---|---|---|
| Great Battle for White Spit | Screen one end of the missile line with spearmen and leave an approach open on the other | Where riders approach, when they give up a flank, and how spearmen respond |
| Hold the Plotinsk Bridge | Concentrate the defense near the bridge | Whether units find a passable route and how the column clears congestion |
| The Last Gate of Crown Court | Breach the wall away from the main gate | Which units cover the breach, which reserves stay at the courtyard, and how the garrison intercepts infantry in the streets |

In large battles, track how many units land a hit and how the battle ends. Consider each army’s size, reinforcement arrival times, and the number of siege engines when assessing balance.
