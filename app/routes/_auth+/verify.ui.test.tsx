/**
 * @vitest-environment jsdom
 */
import { cleanup, render, screen } from "@testing-library/react";
import { createRoutesStub } from "react-router";
import { expect, test } from "vitest";
import VerifyRoute from "./verify.tsx";
import { type VerificationTypes } from "./verify.shared.ts";

function renderVerify(type: VerificationTypes) {
  const Stub = createRoutesStub([
    {
      path: "/verify",
      Component: () => <VerifyRoute {...({ actionData: undefined } as any)} />,
    },
  ]);
  render(<Stub initialEntries={[`/verify?type=${type}&target=someone`]} />);
  return screen.getByLabelText("Code");
}

test("the code input offers a text keyboard for emailed codes and a numeric keypad for 2FA", () => {
  // Emailed codes are alphanumeric: letters must be typeable on mobile.
  for (const type of ["onboarding", "reset-password", "change-email"] as const) {
    const input = renderVerify(type);
    expect(input, type).toHaveAttribute("inputmode", "text");
    expect(input, type).toHaveAttribute("autocapitalize", "characters");
    cleanup();
  }

  // Authenticator-app codes are digits only.
  const input = renderVerify("2fa");
  expect(input).toHaveAttribute("inputmode", "numeric");
  expect(input).not.toHaveAttribute("autocapitalize");
});
