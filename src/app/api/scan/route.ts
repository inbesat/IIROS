import { scanner } from "../scanner.ts";

export const runtime = "nodejs";
export const POST = (request: Request) => scanner(request);
