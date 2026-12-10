import { Link, useMatches } from "react-router";
import { z } from "zod";
import {
  Breadcrumb,
  BreadcrumbItem,
  BreadcrumbLink,
  BreadcrumbList,
  BreadcrumbPage,
  BreadcrumbSeparator,
} from "./ui/breadcrumb";

type BreadcrumbFn = (arg: { loaderData: unknown }) => React.ReactNode;

export const BreadcrumbHandle = z.object({
  breadcrumb: z.union([z.custom<React.ReactNode>(), z.custom<BreadcrumbFn>()]),
});
export type BreadcrumbHandle = z.infer<typeof BreadcrumbHandle>;

/** A crumb no route owns, such as the owner's name before "Settings". */
type LeadingCrumb = { to: string; label: React.ReactNode };
const NO_LEADING: LeadingCrumb[] = [];

export function Breadcrumbs({ leading = NO_LEADING }: { leading?: LeadingCrumb[] } = {}) {
  const matches = useMatches();
  const breadcrumbs = matches
    .map((m) => {
      if (!m.handle || typeof m.handle !== "object" || !("breadcrumb" in m.handle)) return null;

      const breadcrumb = m.handle.breadcrumb;
      const breadcrumbContent =
        typeof breadcrumb === "function" ? breadcrumb({ loaderData: m.loaderData }) : breadcrumb;

      return {
        key: m.id,
        pathname: m.pathname,
        content: breadcrumbContent as React.ReactNode,
      };
    })
    .filter(Boolean);

  if (breadcrumbs.length === 0 && leading.length === 0) return null;

  return (
    <Breadcrumb className="mb-6">
      <BreadcrumbList>
        {leading.map((crumb, i) => (
          <BreadcrumbItem key={`leading-${crumb.to}`}>
            {i > 0 && <BreadcrumbSeparator />}
            <BreadcrumbLink asChild>
              <Link to={crumb.to}>{crumb.label}</Link>
            </BreadcrumbLink>
          </BreadcrumbItem>
        ))}
        {breadcrumbs.map((breadcrumb, i, arr) => (
          <BreadcrumbItem key={breadcrumb.key}>
            {(i > 0 || leading.length > 0) && <BreadcrumbSeparator />}
            {i === arr.length - 1 ? (
              <BreadcrumbPage>{breadcrumb.content}</BreadcrumbPage>
            ) : (
              <BreadcrumbLink asChild>
                <Link to={breadcrumb.pathname}>{breadcrumb.content}</Link>
              </BreadcrumbLink>
            )}
          </BreadcrumbItem>
        ))}
      </BreadcrumbList>
    </Breadcrumb>
  );
}
