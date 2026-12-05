import * as setCookieParser from "set-cookie-parser";
import { expect } from "vitest";
import { type ToastInput } from "#app/utils/toast.server.ts";

// This file runs before every test file, so it must stay cheap to import.
// jest-dom is only registered where there is a DOM, and the server modules the
// session/toast matchers need (auth, Prisma, session storage) are imported
// inside those matchers, so only the tests that call them pay for loading them.
if (typeof document !== "undefined") {
  // Register jest-dom matchers manually
  // @testing-library/jest-dom v7's vitest types aren't compatible with vitest 5 yet
  const jestDomMatchers = await import("@testing-library/jest-dom/matchers");
  expect.extend(jestDomMatchers as any);
}

expect.extend({
  toHaveRedirect(response: unknown, redirectTo?: string) {
    if (!(response instanceof Response)) {
      throw new Error("toHaveRedirect must be called with a Response");
    }
    const location = response.headers.get("location");
    const redirectToSupplied = redirectTo !== undefined;

    // The no-argument form asserts the response did NOT redirect.
    if (!redirectToSupplied) {
      return {
        pass: location === null,
        message: () =>
          `Expected response to ${this.isNot ? "" : "not "}redirect but got ${
            location ? this.utils.printReceived(location) : "no redirect"
          }`,
      };
    }

    if (!location) {
      return {
        pass: false,
        message: () =>
          `Expected response to ${this.isNot ? "not " : ""}redirect to ${this.utils.printExpected(
            redirectTo,
          )} but got no redirect`,
      };
    }

    const isRedirectStatusCode = response.status >= 300 && response.status < 400;
    if (!isRedirectStatusCode) {
      return {
        pass: false,
        message: () =>
          `Expected redirect to ${this.isNot ? "not " : ""}be ${this.utils.printExpected(
            ">= 300 && < 400",
          )} but got ${this.utils.printReceived(response.status)}`,
      };
    }

    function toUrl(s?: string | null) {
      s ??= "";
      return s.startsWith("http") ? new URL(s) : new URL(s, "https://example.com");
    }

    function urlsMatch(u1: URL, u2: URL) {
      const u1SP = new URL(u1).searchParams;
      u1SP.sort();
      const u2SP = new URL(u2).searchParams;
      u2SP.sort();
      return (
        u1.origin === u2.origin &&
        u1.pathname === u2.pathname &&
        u1SP.toString() === u2SP.toString() &&
        u1.hash === u2.hash
      );
    }

    return {
      pass: location == redirectTo || urlsMatch(toUrl(location), toUrl(redirectTo)),
      message: () =>
        `Expected response to ${this.isNot ? "not " : ""}redirect to ${this.utils.printExpected(
          redirectTo,
        )} but got ${this.utils.printReceived(location)}`,
    };
  },
  async toHaveSessionForUser(response: Response, userId: string) {
    const setCookies = response.headers.getSetCookie();
    const sessionSetCookie = setCookies.find(
      (c) => setCookieParser.parseString(c)?.name === "en_session",
    );

    if (!sessionSetCookie) {
      return {
        pass: false,
        message: () => `The en_session set-cookie header was${this.isNot ? "" : " not"} defined`,
      };
    }

    const { sessionKey } = await import("#app/utils/auth.server.ts");
    const { prisma } = await import("#app/utils/db.server.ts");
    const { authSessionStorage } = await import("#app/utils/session.server.ts");
    const { convertSetCookieToCookie } = await import("#tests/utils.ts");

    const authSession = await authSessionStorage.getSession(
      convertSetCookieToCookie(sessionSetCookie),
    );
    const sessionValue = authSession.get(sessionKey);

    if (!sessionValue) {
      return {
        pass: false,
        message: () => `A session was${this.isNot ? "" : " not"} set in cookie`,
      };
    }

    const session = await prisma.session.findUnique({
      select: { id: true },
      where: { userId, id: sessionValue },
    });

    return {
      pass: Boolean(session),
      message: () =>
        `A session was${this.isNot ? " not" : ""} created in the database for ${userId}`,
    };
  },
  async toSendToast(response: Response, toast: ToastInput) {
    const setCookies = response.headers.getSetCookie();
    const toastSetCookie = setCookies.find(
      (c) => setCookieParser.parseString(c)?.name === "en_toast",
    );

    if (!toastSetCookie) {
      return {
        pass: false,
        message: () => `en_toast set-cookie header was${this.isNot ? "" : " not"} defined`,
      };
    }

    const { toastSessionStorage, toastKey } = await import("#app/utils/toast.server.ts");
    const { convertSetCookieToCookie } = await import("#tests/utils.ts");

    const toastSession = await toastSessionStorage.getSession(
      convertSetCookieToCookie(toastSetCookie),
    );
    const toastValue = toastSession.get(toastKey);

    if (!toastValue) {
      return {
        pass: false,
        message: () => `toast was${this.isNot ? "" : " not"} set in session`,
      };
    }

    const pass = this.equals(toastValue, toast);

    const diff = pass ? null : `\n${this.utils.diff(toastValue, toast)}`;

    return {
      pass,
      message: () =>
        `toast in the response ${
          this.isNot ? "does not match" : "matches"
        } the expected toast${diff}`,
    };
  },
});

// Type declarations are in vitest-matchers.d.ts to avoid conflicts with jest-dom's types
