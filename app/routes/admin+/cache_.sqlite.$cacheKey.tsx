import { invariantResponse } from "@epic-web/invariant";
import { cache } from "#app/utils/cache.server.ts";
import {
  ensureAllowedInstance,
  getAllInstances,
  getInstanceInfo,
} from "#app/utils/litefs.server.ts";
import { ROLES } from "#app/utils/permissions.ts";
import { requireUserWithRole } from "#app/utils/permissions.server.ts";
import { type Route } from "./+types/cache_.sqlite.$cacheKey.ts";

export async function loader({ request, params }: Route.LoaderArgs) {
  await requireUserWithRole(request, ROLES.admin);
  const searchParams = new URL(request.url).searchParams;
  const currentInstanceInfo = await getInstanceInfo();
  const allInstances = await getAllInstances();
  const instance = searchParams.get("instance") ?? currentInstanceInfo.currentInstance;
  await ensureAllowedInstance(instance, allInstances);

  const { cacheKey } = params;
  invariantResponse(cacheKey, "cacheKey is required");
  return {
    instance: {
      hostname: instance,
      region: allInstances[instance],
      isPrimary: currentInstanceInfo.primaryInstance === instance,
    },
    cacheKey,
    value: await cache.get(cacheKey),
  };
}

export default function SqliteCacheValueRoute({ loaderData }: Route.ComponentProps) {
  return (
    <div className="container">
      <h1 className="heading-page">SQLite cache value</h1>
      <p className="text-muted-foreground font-mono text-body-sm">{loaderData.cacheKey}</p>
      <pre className="font-mono text-body-sm overflow-auto">
        {JSON.stringify(loaderData.value, null, 2)}
      </pre>
    </div>
  );
}
