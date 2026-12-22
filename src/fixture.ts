import type { RoadEdge, ScenarioInput } from "./types";

// A deliberately small, hand-authored network: one east-west route, one
// two-link alternative, and a controlled spur that makes the second candidate
// evaluable without affecting the hospital OD pair.
export const fixture: ScenarioInput = {
  id: "cascade-synthetic-outage-v1",
  rootOutageComponentIds: ["SUBSTATION-EAST"],
  nodes: [{ id: "O" }, { id: "H" }, { id: "M" }, { id: "N" }],
  edges: [
    { id: "E-DIRECT", from: "O", to: "H", freeFlowMinutes: 4, capacityPerHour: 166.6666666667, signalGroupId: "SIG-DIRECT" },
    { id: "E-ALT-1", from: "O", to: "M", freeFlowMinutes: 2.1, capacityPerHour: 200 },
    { id: "E-ALT-2", from: "M", to: "H", freeFlowMinutes: 2.1, capacityPerHour: 200 },
    { id: "E-SPUR", from: "O", to: "N", freeFlowMinutes: 12, capacityPerHour: 100, signalGroupId: "SIG-SPUR" }
  ],
  components: [
    { id: "SUBSTATION-EAST", kind: "substation", dependsOn: [] },
    { id: "SIG-DIRECT", kind: "signal_group", dependsOn: ["SUBSTATION-EAST"], capacityMultiplier: 0.25 },
    { id: "SIG-SPUR", kind: "signal_group", dependsOn: ["SUBSTATION-EAST"], capacityMultiplier: 0.25 }
  ],
  demandPairs: [{ id: "COMMUTE-O-H", origin: "O", destination: "H", vehiclesPerHour: 60 }],
  zones: [{ id: "EAST-WARD", nodeId: "O", population: 1000, targetMinutes: 4.15 }],
  facilities: [{ id: "GENERAL-HOSPITAL", nodeId: "H" }],
  candidates: [
    { id: "BACKUP-DIRECT", restoresComponentId: "SIG-DIRECT", cost: 10 },
    { id: "BACKUP-SPUR", restoresComponentId: "SIG-SPUR", cost: 10 }
  ],
  iterations: 30
};

/** A fixed 6 × 4 synthetic street lattice: 24 intersections and 38 bidirectional road segments. */
const cityNodes = Array.from({ length: 4 }, (_, row) => Array.from({ length: 6 }, (_, column) => ({ id: `J-${row}-${column}` }))).flat();
const cityEdges: RoadEdge[] = [];

function addSegment(segmentId: string, from: string, to: string, row: number, column: number, roadClass: RoadEdge["roadClass"] = "local") {
  const freeFlowMinutes = roadClass === "bridge" ? 2.7 : 1.8 + ((row * 3 + column) % 4) * 0.25;
  const capacityPerHour = (roadClass === "arterial" ? 260 : roadClass === "bridge" ? 180 : 110 + ((row + column) % 4) * 35) * 2;
  for (const [direction, start, end] of [["F", from, to], ["R", to, from]] as const) {
    const effects = segmentId === "SEG-H-1-2"
      ? [{ componentId: "SIG-E-CENTRAL", multiplierWhenFailed: 0.34 }, { componentId: "SIG-W-CENTRAL", multiplierWhenFailed: 0.7 }, { componentId: "RELAY-CROSSING", multiplierWhenFailed: 0.82 }]
      : segmentId === "SEG-H-2-2"
        ? [{ componentId: "SIG-E-SOUTH", multiplierWhenFailed: 0.38 }]
        : segmentId === "SEG-H-0-3"
          ? [{ componentId: "SIG-E-NORTH", multiplierWhenFailed: 0.42 }]
          : segmentId === "SEG-V-1-4"
            ? [{ componentId: "SIG-E-EAST", multiplierWhenFailed: 0.4 }]
            : segmentId === "SEG-H-3-1"
              ? [{ componentId: "SIG-W-SOUTH", multiplierWhenFailed: 0.4 }]
              : segmentId === "SEG-V-2-1"
                ? [{ componentId: "SIG-W-NORTH", multiplierWhenFailed: 0.4 }]
                : [];
    cityEdges.push({
      id: `${segmentId}-${direction}`,
      segmentId,
      roadClass,
      from: start,
      to: end,
      freeFlowMinutes,
      capacityPerHour,
      ...(effects.length ? { capacityEffects: effects } : {})
    });
  }
}

for (let row = 0; row < 4; row += 1) for (let column = 0; column < 5; column += 1) {
  const id = `SEG-H-${row}-${column}`;
  addSegment(id, `J-${row}-${column}`, `J-${row}-${column + 1}`, row, column, row === 1 && column === 2 ? "bridge" : column === 2 ? "arterial" : "local");
}
for (let row = 0; row < 3; row += 1) for (let column = 0; column < 6; column += 1) {
  const id = `SEG-V-${row}-${column}`;
  addSegment(id, `J-${row}-${column}`, `J-${row + 1}-${column}`, row, column, column === 2 || column === 4 ? "arterial" : "local");
}

const powerDependencies = [
  { id: "SIG-E-NORTH", kind: "signal_group" as const, dependsOn: ["P-EAST"], capacityMultiplier: 0.42 },
  { id: "SIG-E-CENTRAL", kind: "signal_group" as const, dependsOn: ["P-EAST"], capacityMultiplier: 0.34 },
  { id: "SIG-E-SOUTH", kind: "signal_group" as const, dependsOn: ["P-EAST"], capacityMultiplier: 0.38 },
  { id: "SIG-E-EAST", kind: "signal_group" as const, dependsOn: ["P-EAST"], capacityMultiplier: 0.4 },
  { id: "SIG-W-NORTH", kind: "signal_group" as const, dependsOn: ["P-WEST"], capacityMultiplier: 0.4 },
  { id: "SIG-W-SOUTH", kind: "signal_group" as const, dependsOn: ["P-WEST"], capacityMultiplier: 0.4 },
  { id: "SIG-W-CENTRAL", kind: "signal_group" as const, dependsOn: ["P-WEST"], capacityMultiplier: 0.7 },
  { id: "SIG-W-WEST", kind: "signal_group" as const, dependsOn: ["P-WEST"], capacityMultiplier: 0.45 },
  { id: "RELAY-CROSSING", kind: "infrastructure_asset" as const, dependsOn: ["SIG-E-CENTRAL", "SIG-W-CENTRAL"], dependencyMode: "all" as const }
];

/** Expanded fixture inputs are deterministic and bundled; no generated randomness or external data. */
export const cityFixture: ScenarioInput = {
  id: "harbor-loop-city-v2",
  rootOutageComponentIds: ["P-EAST"],
  nodes: cityNodes,
  edges: cityEdges,
  components: [
    { id: "P-EAST", kind: "substation", dependsOn: [] },
    { id: "P-WEST", kind: "substation", dependsOn: [] },
    ...powerDependencies
  ],
  demandPairs: [
    { id: "OD-WEST-HOSPITAL", origin: "J-3-0", destination: "J-0-5", vehiclesPerHour: 230 },
    { id: "OD-NORTH-CLINIC", origin: "J-0-1", destination: "J-3-4", vehiclesPerHour: 180 },
    { id: "OD-CENTRAL-SOUTH", origin: "J-1-1", destination: "J-2-5", vehiclesPerHour: 150 },
    { id: "OD-EAST-WEST", origin: "J-1-5", destination: "J-3-0", vehiclesPerHour: 120 }
  ],
  zones: [
    { id: "ZONE-CENTRAL", nodeId: "J-1-2", population: 1300, targetMinutes: 8.22 },
    { id: "ZONE-NORTH", nodeId: "J-0-1", population: 850, targetMinutes: 9.5 },
    { id: "ZONE-WEST", nodeId: "J-3-0", population: 1100, targetMinutes: 10.5 },
    { id: "ZONE-EAST", nodeId: "J-2-5", population: 950, targetMinutes: 8.5 }
  ],
  facilities: [
    { id: "FACILITY-HARBOR-HOSPITAL", nodeId: "J-0-5" },
    { id: "FACILITY-SOUTH-CLINIC", nodeId: "J-3-4" }
  ],
  candidates: [
    { id: "BACKUP-CENTRAL-CROSSING", restoresComponentIds: ["SIG-E-CENTRAL", "SIG-E-SOUTH"], cost: 10 },
    { id: "BACKUP-NORTH-EAST", restoresComponentIds: ["SIG-E-NORTH", "SIG-E-EAST"], cost: 10 },
    { id: "BACKUP-WEST-NORTH", restoresComponentIds: ["SIG-W-NORTH"], cost: 10 }
  ],
  iterations: 30,
  scenarios: [
    {
      id: "EASTBANK-OUTAGE",
      name: "Eastbank substation offline",
      description: "A synthetic power-source failure propagates through declared dependent signal controllers and road-capacity rules.",
      rootOutageComponentIds: ["P-EAST"],
      closedEdgeIds: []
    },
    {
      id: "SOUTH-CANAL-BRIDGE-CLOSURE",
      name: "South Canal bridge closed",
      description: "A transport-only control scenario closes both directions of the fictional bridge; it is not a cross-layer cascade.",
      rootOutageComponentIds: [],
      closedEdgeIds: ["SEG-H-1-2-F", "SEG-H-1-2-R"]
    },
    {
      id: "EASTBANK-PLUS-BRIDGE",
      name: "Eastbank outage + South Canal bridge closure",
      description: "A hypothetical simultaneous input: the declared Eastbank source outage and the two declared bridge-arc closures. The model assigns no likelihood or causal relationship between them.",
      rootOutageComponentIds: ["P-EAST"],
      closedEdgeIds: ["SEG-H-1-2-F", "SEG-H-1-2-R"]
    }
  ]
};
