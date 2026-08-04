export type {
  CancellationSignal,
  DetectionResult,
  LockfileAdapter,
  ParseContext,
  ParseLimits,
} from "./adapter.js";
export type {
  AdapterCapabilities,
  CapabilityCoverage,
} from "./capabilities.js";
export {
  CAPABILITY_LABELS,
  UNKNOWN_CAPABILITIES,
} from "./capabilities.js";
export type {
  DependencyEdge,
  DependencyKind,
} from "./dependency-edge.js";
export type {
  AnalysisEvidence,
  DerivationRuleId,
  EvidenceLevel,
  SourceLocation,
} from "./evidence.js";
export {
  EVIDENCE_ORDER,
  weakestEvidence,
} from "./evidence.js";
export type {
  GraphProvenance,
  LockfileFormat,
  NormalizedDependencyGraph,
  ParseWarning,
  UnrecognizedSection,
} from "./graph.js";
export type { InstanceDiscriminator } from "./identity.js";
export {
  canonicalDiscriminator,
  canonicalPeerContext,
  edgeId,
  fnv1a32,
  instanceId,
  stableHash64,
} from "./identity.js";
export type {
  Manager,
  PackageInstance,
  PackageInstanceEvidence,
  PackageSource,
} from "./package-instance.js";
