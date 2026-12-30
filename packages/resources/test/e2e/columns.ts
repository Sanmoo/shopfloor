import type { Database } from "@factory/shared/sqlite";
import { expect } from "vitest";
import { isPending } from "../../src/domain/ending.ts";
import type { Grant } from "../../src/domain/grant.ts";
import type { Image } from "../../src/domain/image.ts";
import { isUnsettled } from "../../src/domain/preparation.ts";
import { isOpen, type Resource } from "../../src/domain/resource.ts";

type Row = Readonly<Record<string, unknown>>;

function documentsOf<Aggregate>(
  { read }: Database,
  table: string,
  columnsOf: (aggregate: Aggregate) => Row,
): readonly Aggregate[] {
  return read.all(`SELECT * FROM ${table}`).flatMap(({ document, id, ...columns }) => {
    // One that the test damaged.
    if (document === "{") return [];
    const aggregate = JSON.parse(String(document)) as Aggregate;
    expect({ id, ...columns }).toEqual({ id, ...columnsOf(aggregate) });
    return aggregate;
  });
}

/** Every column that is worked out says the same as its document. Answers the ones of the resources. */
export function checkColumns(records: Database): readonly Resource[] {
  documentsOf<Image>(records, "images", (image) => ({ is_pending: Number(isUnsettled(image)) }));
  documentsOf<Grant>(records, "grants", (grant) => ({ is_open: Number(grant.isOpen) }));
  return documentsOf<Resource>(records, "resources", (resource) => ({
    request: resource.request.id,
    owner_type: resource.request.owner.type,
    owner_unit: resource.request.owner.unit,
    slot: resource.request.slot,
    image: resource.request.image.image,
    preparation: resource.request.image.preparation,
    instance: resource.instance,
    used_at: resource.auxiliary === null && resource.instance ? resource.creation!.at : null,
    is_open: Number(isOpen(resource)),
    is_pending: Number(isPending(resource)),
  }));
}
