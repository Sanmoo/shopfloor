/** The modules that use the sandboxes and the images, and are told of what changes in them. */
const informed = ["execution", "engineering"] as const;
export type Informed = (typeof informed)[number];

/** Who did not confirm the fact of now. It is due from the record of the fact itself, and so none can be forgotten. */
export const untold = <Fact>(
  told: Readonly<Record<Informed, Fact>>,
  fact: Fact,
): readonly Informed[] => informed.filter((name) => told[name] !== fact);
