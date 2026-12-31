import { createAgentHandler } from "../agent.ts";
import { scanner } from "../scanner.ts";

export const runtime = "nodejs";
const handler = createAgentHandler({ scan: scanner.once });
export { handler as DELETE, handler as GET, handler as POST };
