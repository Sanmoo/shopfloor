import { shownAs } from "../../src/domain/work/status.ts";
import { runAsked } from "../../src/domain/work/work.ts";
import { asked } from "../runs.ts";
import { at, idOf, installation, label } from "./installation.ts";

/** The ticket 41, which asks to enter after the first cycle. */
export async function asking() {
  const place = installation({ "acme/a": label });
  const issue = place.world.open(place.world.create("acme/a", 1), 41, label);
  await place.create().look();
  return { ...place, issue, id: idOf(issue), ticket: () => place.ticketOf(issue)! };
}

/** The Work of the ticket 41, with a run. */
export async function running() {
  const place = await asking();
  const process = place.create();
  await process.enter();
  await process.control();
  const { unit } = place.ticket().open!;
  const { works } = place.kept;
  works.set(unit, shownAs(runAsked(works.get(unit)!, asked("r1")), [], at("10:00:00")));
  return { ...place, process, unit, work: () => works.get(unit)! };
}
