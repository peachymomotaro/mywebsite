export type AssumptionKey =
  | "users" | "active" | "ordinary" | "heavyShare" | "heavy" | "advanced"
  | "weekdays" | "weekend" | "hours" | "burst" | "repeat"
  | "exploreShare" | "nodes" | "sessions" | "topics" | "fizzAdopt" | "worlds"
  | "emailShare" | "emailDays" | "paid" | "price" | "extra" | "fizzPrice" | "feePct"
  | "startGB" | "months" | "articles" | "mb" | "topicMB" | "searchCPU" | "nodeCPU"
  | "util" | "offCUH" | "topicCUH" | "cuRate" | "gbRate" | "neonOther"
  | "vercel" | "vercelOver" | "railMin" | "railScan" | "railFizz" | "ghFixed"
  | "ghMinutes" | "ghSec" | "ghDaily" | "ghIncluded" | "ghRate" | "clerk" | "other"
  | "searchLLM" | "railEmb" | "worldLLM" | "worldRail" | "emailFixed" | "emailFree" | "emailRate";

export type Assumptions = Record<AssumptionKey, number>;

export type Field = [
  key: AssumptionKey, label: string, initial: number, min: number, max: number,
  step: number, hint: string,
];

export type PrivateReference = {
  fields: Record<"behaviour" | "engagement" | "revenue" | "neon" | "hosting" | "variable", Field[]>;
  answers: [question: string, answer: string][];
  method: { text: string; bold?: boolean; href?: string }[][];
};

const capacityTiers = [0.25, 0.5, 1, 2, 4, 8];
export const MAX_CAPACITY = 8;

function capacityFor(demand: number) {
  return demand === 0 ? 0 : capacityTiers.find((tier) => tier >= demand) ?? MAX_CAPACITY;
}

export function estimate(a: Assumptions) {
  const weekendDays = Math.max(0, 30 - a.weekdays);
  const weekendFactor = a.weekend / 100;
  const activeUsers = a.users * a.active / 100;
  const activeDays = a.weekdays + weekendDays * weekendFactor;
  const searchesPerDay = activeUsers * (a.ordinary * (1 - a.heavyShare / 100) + a.heavy * a.heavyShare / 100);
  const expansionsPerDay = activeUsers * a.exploreShare / 100 * a.sessions * a.nodes;
  const searches = searchesPerDay * activeDays;
  const expansions = expansionsPerDay * activeDays;
  const uncached = 1 - a.repeat / 100;
  const advancedSearches = searches * a.advanced / 100 * uncached;
  const topics = a.users * a.topics;
  const worlds = a.users * a.fizzAdopt / 100 * a.worlds;
  const emails = a.users * a.emailShare / 100 * a.emailDays;
  const storage = a.startGB + a.months * 30 * a.articles * a.mb / 1000 + topics * a.topicMB / 1000;

  const demand = (searchesPerDay * uncached * a.searchCPU + expansionsPerDay * a.nodeCPU)
    / (a.hours * 3600) * a.burst / (a.util / 100);
  const capacity = capacityFor(demand);
  const weekendCapacity = capacityFor(demand * weekendFactor);
  const cuHours = capacity * a.weekdays * a.hours + weekendCapacity * weekendDays * a.hours
    + a.offCUH + topics * a.topicCUH;

  const actionsMinutes = a.ghMinutes + 30 * (a.ghDaily + a.articles * a.ghSec / 60);
  const railway = a.railScan + a.railFizz + (searches * uncached + expansions) * a.railEmb / 1000
    + worlds * a.worldRail;
  const excessEmailThousands = Math.max(0, emails - a.emailFree) / 1000;
  const neonCompute = cuHours * a.cuRate;

  const providers: [label: string, cost: number][] = [
    ["Neon compute", neonCompute],
    ["Neon storage, history & egress", storage * a.gbRate + a.neonOther],
    ["Railway (both products)", Math.max(a.railMin, railway)],
    ["GitHub plan & Actions", a.ghFixed + Math.max(0, actionsMinutes - a.ghIncluded) * a.ghRate],
    ["Vercel", a.vercel + (searches + expansions) * a.vercelOver / 1000],
    ["Scanner LLM searches", advancedSearches * a.searchLLM],
    ["Fizz LLM generation", worlds * a.worldLLM],
    ["Clerk", a.clerk],
    ["Email delivery", a.emailFixed + excessEmailThousands * a.emailRate],
    ["Other technology", a.other],
  ];
  const revenue = a.users * a.paid / 100 * (a.price + Math.max(0, a.topics - 1) * a.extra)
    + a.users * a.fizzAdopt / 100 * a.fizzPrice;
  const technology = providers.reduce((total, [, cost]) => total + cost, 0);
  const fees = revenue * a.feePct / 100;
  const contribution = revenue - technology - fees;

  return {
    activeUsers, searches, expansions, advancedSearches, worlds, emails, storage, topics,
    capacity, demand, cuHours, actionsMinutes, neonCompute, providers, revenue, technology,
    fees, contribution, margin: revenue ? contribution / revenue * 100 : null,
    perUser: a.users ? technology / a.users : 0,
  };
}
