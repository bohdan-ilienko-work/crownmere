import { realmTaxRateFactors, realmVictoryProvinces, realmVictoryRounds, revoltThreshold } from '@crownmere/simulation';
import type { CodexArticle } from './campaign-codex-types';

const taxShare = (rate: keyof typeof realmTaxRateFactors) => `${Math.round(realmTaxRateFactors[rate] * 100)}% of local tax revenue`;

export const campaignEconomyArticles: CodexArticle[] = [
  {
    id: 'first-turn', section: 'campaign', title: 'Campaign opening',
    summary: 'The Crown Court and nine other provinces offer a path to the crown.',
    keywords: ['victory', 'scenario', 'random map', 'major factions', 'minor factions', 'preview'],
    paragraphs: [
      'The scenario fixes holdings, border disputes and treaties. A random start changes holdings and relations. Preview the situation before issuing your first order.',
      'In a full scenario, six major realms each receive six provinces, or five to seven at random. Each of the eighteen smaller realms begins with one holding. Inspect foreign lands and islands before choosing your first route.',
      'Crown Court starts neutral, protected by the imperial guard. On the first turn check the treasury, food stores, local garrisons and open disputes. Treaty offers are available before your first order.',
    ],
    facts: [
      { label: 'Victory condition', value: `Crown Court and ${realmVictoryProvinces} provinces total` },
      { label: 'Holding period', value: `${realmVictoryRounds} consecutive rounds` },
    ],
    related: ['turn-economy', 'land-movement', 'fog-of-war'],
  },
  {
    id: 'turn-economy', section: 'campaign', title: 'Turn start and treasury',
    summary: 'Income, supplies and troop upkeep are processed at the start of your turn.',
    keywords: ['gold', 'income', 'payment', 'budget', 'deficit', 'reserves'],
    paragraphs: [
      'Cities provide gold, reserves and local goods. Open trade routes add revenue. Armies and fleets cost upkeep, and treaty obligations are recorded in the treasury.',
      'At the start of your turn, paid construction stages finish, income arrives, food is consumed and obligations are checked. Movement points then return, long orders continue and group preparation opens. If the treasury cannot cover upkeep, disband some troops before issuing new orders.',
      'The income summary switches between the previous settlement and the forecast. Tax changes update the forecast immediately and take effect at the next payment.',
    ],
    related: ['taxes', 'supplies', 'recruitment', 'trade-contracts'],
  },
  {
    id: 'taxes', section: 'economy', title: 'Taxes and loyalty',
    summary: 'The tax rate changes city revenue, public mood and population.',
    keywords: ['treasury', 'unrest', 'uprising', 'revolt', 'levies', 'rates'],
    paragraphs: [
      'Set a realm-wide tax rate or a separate rate for a province in the tax window. Reset local rates to return cities to the general policy. The new rate applies at the next payment on your turn.',
      'Taxes apply to local gold. Port and trade-route income is calculated separately. An ordinary rate lets a well-fed city gradually regain loyalty. Relief speeds recovery. High taxes reduce population, slow development and raise unrest even when granaries are full.',
      'Loyalty measures how residents regard their rulers. Unrest rises after capture, during siege or armed resistance, and from hunger, illness and damage to districts, walls or piers. Ruined districts trouble residents until their lost levels are restored. Recent conquest has a separate effect that fades over three rounds.',
      'Food, intact districts and nearby friendly or allied troops and agents reassure residents. Support needs an accessible land approach. The city forecast shows each cause’s contribution. Changes in supplies, weather and troop positions may alter the next turn’s result.',
    ],
    facts: [
      { label: 'Tax exempt', value: taxShare('off') }, { label: 'Low', value: taxShare('low') },
      { label: 'Normal', value: taxShare('normal') }, { label: 'High', value: taxShare('high') },
    ],
    related: ['turn-economy', 'population', 'supplies', 'uprisings', 'occupation'],
  },
  {
    id: 'uprisings', section: 'economy', title: 'Unrest and rebellions',
    summary: 'Accumulated unrest can bring a rebel army onto the map.',
    keywords: ['loyalty', 'mutineers', 'revolt', 'rebels', 'famine', 'sacking'],
    paragraphs: [
      'A warning arrives at 50 unrest, and a revolt threat at 80. At extreme unrest, rebels seek a free assembly point in their province at the start of your turn.',
      'The assembled force fights the owner and tries to take the city. Local guards weaken when it rises. If the rebels win, the community becomes an independent realm with its own army and diplomacy.',
      'After looting, restoring food and easing taxes are especially important. Normal life gradually reduces unrest, and a monk helps restore loyalty. If a rebel army has already left the city, defend the province on the map.',
    ],
    facts: [{ label: 'Rebellion threshold', value: `${revoltThreshold} out of 100` }],
    related: ['taxes', 'supplies', 'population', 'occupation', 'dynasties'],
  },
  {
    id: 'population', section: 'economy', title: 'Population and city growth',
    summary: 'Residents affect the tax base, and reliable supplies develop the city.',
    keywords: ['provisions', 'growth', 'irrigation', 'water management', 'harvest', 'level'],
    paragraphs: [
      'Population and development progress are tracked separately. People arrive in peaceful conditions, while hunger, illness, siege and high taxes cause losses. All else equal, a larger city produces more local gold.',
      'Well-fed cities gradually fill the development meter. At 100, a city can advance if no project is active and it has not reached level six. Siege interrupts natural development. A city project can also unlock a new level.',
      'Irrigation improves harvests, helps during droughts, and speeds up development when supplies are steady. Looting kills or drives away some residents, even in a city that was growing before the war.',
    ],
    related: ['taxes', 'supplies', 'city-projects', 'uprisings', 'occupation'],
  },
  {
    id: 'supplies', section: 'economy', title: 'Food and materials',
    summary: 'Harvests and local industries replenish the realm’s shared stockpiles.',
    keywords: ['supply', 'famine', 'food', 'wood', 'timber', 'stone', 'iron', 'warehouses', 'granary'],
    paragraphs: [
      'Food, timber, stone, and iron go into a shared stockpile for the faction. Each province card lists its main resource. The production district increases local output, and special buildings can produce other goods.',
      'Harvests replenish the stockpile at the start of the turn, then cities consume food. Developed districts and larger local garrisons need more supplies. Sieges cut production, frost raises consumption, and drought reduces harvests. When reserves run low, hunger slows development, increases unrest, and gradually weakens the local garrison.',
      'Restore supplies by improving irrigation, acquiring food-producing provinces, or buying food through an operating port. The journal lists provinces affected by hunger and shows how long weather effects will last.',
    ],
    related: ['population', 'city-projects', 'ports', 'trade-contracts'],
  },
  {
    id: 'recruitment', section: 'economy', title: 'Recruitment and replenishment',
    summary: 'Military orders begin when the required building, space and funds are available.',
    keywords: ['training', 'roster', 'replenish', 'shipyard', 'militia', 'queued', 'slots'],
    paragraphs: [
      'Place local training orders under “City and districts”. The fortress provides general training slots, and specialized districts unlock unit classes and offer their own slots. To use an open slot, you need the right district, materials, gold, and reserves.',
      'Queued orders cost nothing until they begin. The first stage completes at the start of your next turn. A siege pauses training, and a blockade halts shipyard work. Canceling an order already underway refunds the cost of the remaining stages.',
      'The “Recruit” button on an army card finds an available city and shows training and travel times. Once trained, reinforcements join the army on the spot or march overland to meet it. Once per turn, you can replenish a unit stationed in one of your open cities. Replenishment uses all of the army’s remaining movement points.',
    ],
    facts: [
      { label: 'Replenish a unit', value: '+20 strength for 5 gold and 2 reserves' },
      { label: 'Repair a ship', value: '+20 condition for 5 gold at an operating port' },
    ],
    related: ['retraining', 'land-movement', 'city-projects', 'ports'],
  },
  {
    id: 'retraining', section: 'economy', title: 'Military reforms and retraining',
    summary: 'Militia can retrain into professional units while retaining personnel and experience.',
    keywords: ['sword school', 'spear school', 'archery range', 'reform', 'experience', 'militia'],
    paragraphs: [
      'Select a militia unit in an army stationed in one of your cities and order retraining at the appropriate school. The unit keeps its strength and battle experience when it changes class.',
      'Retraining uses a general training slot and is paid for when it begins. Once underway, it must be completed in that city. Confirm cancellation if the unit needs to leave or transfer to another army. A siege pauses training.',
      'Surviving units gain battle experience. Veterans keep up their morale better and take less of a penalty from attacks from the rear or multiple directions.',
    ],
    facts: [
      { label: 'Swordsmen and spearmen', value: '1 of your turns with an operating school' },
      { label: 'Archers', value: '2 of your turns with an operating archery range' },
    ],
    related: ['recruitment', 'city-projects', 'land-movement'],
  },
  {
    id: 'city-projects', section: 'economy', title: 'Construction, districts and demolition',
    summary: 'Each city runs one active project and can queue further work.',
    keywords: ['buildings', 'fortress', 'production', 'time', 'materials', 'district', 'masters'],
    paragraphs: [
      'Open Construction in the city window. Citadel upgrades unlock new options, production districts increase output and military districts train their respective classes. Markets, ports and local specialties develop through separate projects.',
      'Queued projects charge money and materials when work starts. A siege pauses construction. Cancelling started work refunds the cost of unfinished stages. Invited masters can accelerate current projects or reduce new costs.',
      'An eligible district can be demolished. It continues working until the project ends. Tier I takes one turn; tiers II and III take two. The citadel and port cannot be demolished.',
    ],
    related: ['population', 'recruitment', 'supplies', 'ports'],
  },
  {
    id: 'ports', section: 'economy', title: 'Ports, shipyards and sea routes',
    summary: 'An operational port earns trade revenue, builds ships and handles transport.',
    keywords: ['dock', 'harbour', 'ships', 'trade income', 'blockade', 'storm', 'repair'],
    paragraphs: [
      'Ports advance from level I to III. Higher levels increase trade capacity, add shipbuilding slots and unlock heavier vessels. Long-term market contract capacity also depends on port level.',
      'A port earns revenue while its route to market is open. Each realm with a trade agreement adds 8 gold per turn while both sides have an active sea route. Multiple trade treaties are possible.',
      'An enemy fleet can intercept a voyage before establishing a blockade. A blockade stops shipbuilding and repairs. Blockaders may close trade or keep it open in exchange for gold or food tribute.',
      'Fleets blockade a pier from the sea; armies block the port from land. A closed blockade adds 3 to city food consumption. In supply mode, the blockading realm takes up to 3 food per port turn.',
      'Select a force to break the blockade in the port card. A fleet engages a naval blockader; an army or garrison engages a land blockader. The encounter screen offers manual battle, autoresolve or withdrawal.',
      'After a storm, check pier condition. Below 80%, trade capacity falls; below 45%, the port closes. A separate pier repair project restores it.',
    ],
    facts: [
      { label: 'Shipbuilding', value: '1, 2, or 3 slots, depending on port level' },
      { label: 'Contract slots', value: '2, 4, or 6 at each of the two ports' },
      { label: 'One-time trades', value: '2, 4, or 6 per turn, with one per partner' },
    ],
    related: ['fleets', 'city-projects', 'trade-contracts', 'trade-interception'],
  },
  {
    id: 'trade-contracts', section: 'economy', title: 'Market and supply contracts',
    summary: 'Buy and sell resources once or arrange several deliveries at an agreed price.',
    keywords: ['goods', 'buy', 'sell', 'long-term contract', 'package', 'freight'],
    paragraphs: [
      'In the Market tab choose your port, trading partner and commodity. Check quantity, price and freight before confirming. Overseas exchange needs an available sea route and a trade agreement.',
      'A contract for 3, 5 or 10 deliveries uses a slot at both ports. Delivery is checked once per customer turn. A closed port or route, or insufficient money or goods, suspends the contract. No payment is charged for a missed delivery.',
      'If a blockade allows trade for gold, each collector receives 25% of the seller’s revenue from an active delivery. A delivery can have up to two collectors. The current port tribute appears beside the price.',
      'Shipments resume once the cause of the interruption is resolved. War between partners or the loss of either port ends the agreement. You can cancel remaining shipments from the contracts list.',
    ],
    related: ['supplies', 'ports', 'trade-interception', 'turn-economy'],
  },
  {
    id: 'trade-interception', section: 'economy', title: 'Trade routes and interception',
    summary: 'Caravans follow land roads; ships sail along accessible waterways.',
    keywords: ['dashed line', 'caravans', 'voyages', 'tribute', 'raid', 'customs', 'vassal'],
    paragraphs: [
      'In “Routes”, you can show dashed route lines and select a visible segment. You can see your own routes in full and foreign routes within sight. Bring an idle army to a road or a fleet to a sea route. The order costs 10 movement points and cancels that group’s previous route.',
      'Keep a group by the route to collect a regular share of revenue or intercept cargo. Control ends when the group leaves. Capturing a port city or establishing a naval blockade also affects routes and requires a separate order.',
      'Your own routes and those of allies and vassal partners are protected. A suzerain can set a share of a vassal’s trade revenue through “Relations”. Interception harms relations. In peacetime it also costs honor and may provoke war.',
    ],
    facts: [
      { label: 'Interception radius', value: '8 steps for an army, 12 for a fleet' },
      { label: 'Tribute', value: '25% of route revenue' },
      { label: 'Raid', value: 'Up to half of the cargo' },
    ],
    related: ['ports', 'trade-contracts', 'fog-of-war', 'dynasties'],
  },
  {
    id: 'land-movement', section: 'campaign', title: 'Armies and long marches',
    summary: 'Choose a destination and review the stops for the coming turns.',
    keywords: ['distance', 'movement points', 'movement', 'army', 'detach unit', 'merge', 'border', 'passage'],
    paragraphs: [
      'Select an army and tap its destination. Routes account for terrain, roads, crossings and access rights. Coloured arrows show turn stops. A long march continues at the start of the next own turn.',
      'To send one unit, tap its portrait first. In “Composition and transfers”, you can merge ready units within direct transfer range or send a column to another army. Reinforcements arriving at a city need an open garrison slot.',
      'If passage rights are lost or a spotted enemy crosses the route, check where your troops stopped and update the order. Troops can withdraw by agreement from a province that has closed its borders. At enemy gates, you can start a siege or assault for 10 movement points.',
      'During other factions’ turns, the map animates the parts of marches and sea crossings visible to your troops and allies. “Skip tour” advances to the next turn faster.',
    ],
    related: ['fleets', 'fog-of-war', 'recruitment', 'occupation'],
  },
  {
    id: 'fleets', section: 'campaign', title: 'Fleets and army transport',
    summary: 'Open water links continents and islands. Land troops cross it aboard ships.',
    keywords: ['vessels', 'landing force', 'embarkation', 'disembarkation', 'transport', 'carrying troops', 'dock'],
    paragraphs: [
      'Select a fleet, tap a point on the water or a harbor, and check the route. Currents, shallows, enemy groups, and closed piers affect the approach. A long voyage continues on your turns as long as the route remains open.',
      'To embark, bring your army to the port gates and your fleet to its pier. You need room for every unit and permission to use the port. A siege, a blockade, or nearby enemies can prevent embarkation.',
      'Choose a port on the far shore to disembark. In peacetime, you need passage rights to use a foreign port. During war, you can land on accessible shoreline near the port and march to the city. Naval battles put transports and the troops aboard them at risk.',
    ],
    related: ['ports', 'land-movement', 'trade-interception', 'fog-of-war'],
  },
  {
    id: 'fog-of-war', section: 'campaign', title: 'Fog of war and scouting',
    summary: 'City names are known from the start. Ownership, armies and trade require fresh intelligence.',
    keywords: ['vision', 'scouting', 'hidden troops', 'mist', 'trail', 'visibility'],
    paragraphs: [
      'Friendly cities, land armies, fleets and scouts reveal nearby terrain. When an army leaves, the last known position of a foreign force remains. Forests conceal approaching enemies, and river or coastal fog reduces sight.',
      'An ally shares current military sight. A trade partner sends city information. A ninja can scout a location or establish a longer-lived network.',
      'Only visible segments of a foreign route are shown. Scout the approach before sending troops into unfamiliar territory. An enemy appearing along the way may interrupt an automatic march.',
    ],
    facts: [
      { label: 'Normal sight range', value: '55 steps from a city, 48 from an army, 60 from a fleet' },
    ],
    related: ['land-movement', 'fleets', 'trade-interception'],
  },
  {
    id: 'dynasties', section: 'diplomacy', title: 'Dynasties and succession',
    summary: 'The shogun leads the realm. The ruler’s character, family honor and succession affect the campaign.',
    keywords: ['shogun', 'family', 'ruler', 'regent', 'heir', 'honour', 'hostage', 'surrender'],
    paragraphs: [
      'The shogun begins at court. Assign him to an army or fleet through its card. He risks death if his personal escort falls on land or his fleet is defeated.',
      'An adult son succeeds a dead shogun. For a minor heir, the spouse may serve as regent until the heir turns 18. Without a legal heir, the senior available land or naval commander takes power.',
      'General and admiral are roles of the same commander. Transfer between army and fleet preserves name, experience and skills. Both forces must be at the same port.',
      'An adult relative may be handed over temporarily as a treaty hostage. The ruler and chief heir are exempt. Honouring obligations supports reputation; broken treaties and peacetime raids undermine honour.',
      'Surrender preserves the ruling house of a vassal. After the last holding is annexed, the dynasty remains in the chronicle and may rule again if its realm is restored in a historical province.',
    ],
    facts: [{ label: 'Coming of age', value: '18 years old' }],
    related: ['first-turn', 'occupation', 'uprisings', 'trade-interception'],
  },
];
