import type { Clock } from "@factory/shared/clock";
import { documentRepository } from "@factory/shared/document-repository";
import type { Database } from "@factory/shared/sqlite";
import type { ReadingCall, ReadingRepository } from "../application/ports.ts";
import { noReadings, type Outcome, type Readings } from "../domain/readings.ts";

type Answered = { readonly kind: "answered"; readonly outcome: Outcome } & Omit<
  ReadingCall,
  "unit"
>;
const answer = { kind: "kept" };

const documentsIn = (database: Database, clock: Clock) =>
  documentRepository<Readings, Answered>({
    database,
    clock,
    table: "tracker_readings",
    columns: () => ({}),
    apply: (db, { call, occurrence, item, outcome }, unit) =>
      void db.run(
        "INSERT INTO tracker_calls VALUES (?, ?, ?, ?, ?)",
        unit,
        call,
        occurrence,
        item,
        JSON.stringify(outcome),
      ),
  });
type Found = ReturnType<ReturnType<typeof documentsIn>["where"]>[number];

/** null: damaged. A document that can be read may have lost its parts too. */
function readingsIn(found: Found): Readings | null {
  if ("damaged" in found) return null;
  const { items, questions } = found.aggregate as Partial<Readings>;
  return items && questions ? found.aggregate : null;
}

/** Of every content that a reading mentions. null: a record is damaged, and nobody knows all of them. */
export function readDigests(database: Database, clock: Clock): readonly string[] | null {
  const all = documentsIn(database, clock).where("TRUE").map(readingsIn);
  const whole = all.filter((readings) => readings !== null);
  return whole.length === all.length
    ? whole.flatMap(({ items }) => Object.values(items).map(({ digest }) => digest))
    : null;
}

export function readingRepository(database: Database, clock: Clock): ReadingRepository {
  const documents = documentsIn(database, clock);
  /** With an empty record from now on, if there was none. */
  function begin(unit: string) {
    if (documents.where("id = ?", unit).length === 0)
      documents.create(unit, { aggregate: noReadings, answer });
  }
  return {
    find(unit) {
      const [found] = documents.where("id = ?", unit);
      return found ? (readingsIn(found) ?? "damaged") : noReadings;
    },
    update(unit, decide) {
      begin(unit);
      return documents.update(unit, (current) => {
        const readings = decide(current);
        return { aggregate: readings, answer: { ...answer, readings } };
      }).readings;
    },
    outcomeOf(unit, call) {
      const sql = "SELECT outcome FROM tracker_calls WHERE unit = ? AND call = ?";
      const row = database.read.one(sql, unit, call);
      return row && (JSON.parse(String(row["outcome"])) as Outcome);
    },
    answered({ unit, ...call }, outcome) {
      begin(unit);
      const record = { kind: "answered", outcome, ...call } as const;
      documents.update(unit, (aggregate) => ({ aggregate, answer, records: [record] }));
    },
  };
}
