import { runEndingsCases, runEndingsStandIn } from "../../api-test/run-endings.ts";

runEndingsCases("stand-in", async () => runEndingsStandIn());
