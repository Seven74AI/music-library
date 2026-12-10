import { type SEOHandle } from "#app/utils/seo.ts";
import { data, Outlet } from "react-router";
import { Icon } from "#app/components/ui/icon.tsx";
import { type VerificationTypes } from "#app/routes/_auth+/verify.shared.ts";
import { type BreadcrumbHandle } from "./profile.tsx";

export const handle: BreadcrumbHandle & SEOHandle = {
  breadcrumb: <Icon name="lock-closed">Two-step sign-in</Icon>,
  getSitemapEntries: () => null,
};

export const twoFAVerificationType = "2fa" satisfies VerificationTypes;
export const twoFAVerifyVerificationType = "2fa-verify";

export function loader() {
  return data({});
}

export default function TwoFactorRoute() {
  return <Outlet />;
}
