import { data } from "react-router";
import { loadFingerprintFailures } from "#app/features/admin/fingerprint-failures.server.ts";
import { ROLES } from "#app/utils/permissions.ts";
import { requireUserWithRole } from "#app/utils/permissions.server.ts";
import { type Route } from "./+types/fingerprint-failures.ts";

export type {
  FingerprintFailureRow,
  FingerprintFailureStats,
  FingerprintFailuresLoaderData,
} from "#app/features/admin/fingerprint-failures.server.ts";

export async function loader({ request, url }: Route.LoaderArgs) {
  await requireUserWithRole(request, ROLES.admin);
  return data(await loadFingerprintFailures(url.searchParams));
}
