import { requireActor } from "@/server/auth/current";
import { route } from "@/server/http";
import { getRequestDetail } from "@/server/services/requests";

export const GET = route(async (_req, { params }) => getRequestDetail(await requireActor(), params.id));
