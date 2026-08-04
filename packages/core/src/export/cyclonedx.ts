import type { NormalizedDependencyGraph } from "../model/graph.js";
import type { PackageInstance } from "../model/package-instance.js";

/**
 * CycloneDX 1.5 export.
 *
 * Written to interoperate, not to replace lockviz's own model. CycloneDX has no
 * place to record peer contexts, evidence levels or source locations, so an
 * export loses exactly the things this tool exists to preserve. That loss is
 * stated in the metadata rather than left for a reader to discover.
 */
export function toCycloneDx(graph: NormalizedDependencyGraph): string {
  const components = graph.nodes
    .filter((node) => !node.isRoot)
    .map(toComponent);

  const dependencies = graph.nodes.map((node) => ({
    ref: node.id,
    dependsOn: graph.edges
      .filter((edge) => edge.from === node.id)
      .map((edge) => edge.to)
      .sort(),
  }));

  const document = {
    bomFormat: "CycloneDX",
    specVersion: "1.5",
    version: 1,
    metadata: {
      tools: [
        {
          vendor: "lockviz",
          name: "lockviz",
          version: graph.provenance.adapterVersion,
        },
      ],
      properties: [
        {
          name: "lockviz:sourceFile",
          value: graph.provenance.filename,
        },
        {
          name: "lockviz:sourceHash",
          value: `sha256:${graph.provenance.sourceHash}`,
        },
        { name: "lockviz:format", value: graph.provenance.format },
        {
          name: "lockviz:formatVersion",
          value: graph.provenance.formatVersion ?? "unknown",
        },
        {
          // Said plainly, because a CycloneDX consumer has no other way to know.
          name: "lockviz:lossNotice",
          value:
            "CycloneDX cannot express peer contexts, per-field evidence levels or source locations. Use the lockviz canonical JSON export to keep them.",
        },
      ],
    },
    components,
    dependencies: dependencies.sort((a, b) => a.ref.localeCompare(b.ref)),
  };

  return JSON.stringify(document, null, 2);
}

function toComponent(node: PackageInstance) {
  const component: Record<string, unknown> = {
    type: "library",
    "bom-ref": node.id,
    name: node.name,
    version: node.version ?? "unknown",
    purl: toPurl(node),
  };

  if (node.integrity !== undefined) {
    const [algorithm, value] = node.integrity.split("-", 2);
    if (algorithm !== undefined && value !== undefined) {
      component["hashes"] = [
        { alg: algorithm.toUpperCase().replace("SHA", "SHA-"), content: value },
      ];
    }
  }

  // Everything CycloneDX has no field for, kept as properties rather than
  // dropped — a lossy export should still be auditable.
  const properties: { name: string; value: string }[] = [
    { name: "lockviz:instanceId", value: node.id },
    { name: "lockviz:source", value: node.source },
    { name: "lockviz:evidence.version", value: node.evidence.version },
    { name: "lockviz:evidence.source", value: node.evidence.source },
  ];
  if (node.peerContext !== undefined) {
    properties.push({ name: "lockviz:peerContext", value: node.peerContext });
  }
  if (node.installPath !== undefined) {
    properties.push({ name: "lockviz:installPath", value: node.installPath });
  }
  if (node.sourceLocation?.startLine !== undefined) {
    properties.push({
      name: "lockviz:sourceLine",
      value: String(node.sourceLocation.startLine),
    });
  }
  component["properties"] = properties;

  return component;
}

/** A package URL, which is CycloneDX's cross-ecosystem identifier. */
function toPurl(node: PackageInstance): string {
  const encoded = node.name
    .split("/")
    .map((part) => encodeURIComponent(part))
    .join("/");
  const version =
    node.version === null ? "" : `@${encodeURIComponent(node.version)}`;
  return `pkg:npm/${encoded}${version}`;
}
