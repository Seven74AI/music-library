import { afterEach, describe, expect, it } from "vitest";

const originalPath = process.env.PATH;

describe("generateAudioFingerprint when the fpcalc binary is missing", () => {
  afterEach(() => {
    process.env.PATH = originalPath;
  });

  it("returns null instead of an unhandled spawn fpcalc ENOENT", async () => {
    const { consoleError } = await import("#tests/setup/setup-test-env.ts");
    consoleError.mockImplementation(() => {});

    const stray: Error[] = [];
    const onUncaught = (error: Error) => {
      stray.push(error);
    };
    const onRejection = (reason: unknown) => {
      stray.push(reason instanceof Error ? reason : new Error(String(reason)));
    };
    process.on("uncaughtException", onUncaught);
    process.on("unhandledRejection", onRejection);

    try {
      const { generateAudioFingerprint } = await import("./audio-file-management.server.ts");
      // An empty PATH makes the real spawn of `fpcalc` fail with ENOENT, even
      // on a machine that has fpcalc installed.
      process.env.PATH = "";

      const result = await Promise.race([
        generateAudioFingerprint(Buffer.from("not-a-real-audio-file")),
        new Promise<null>((_, reject) => {
          setTimeout(() => {
            reject(
              new Error(
                `fingerprint timed out; stray errors: ${stray.map((error) => error.message).join(" | ") || "(none)"}`,
              ),
            );
          }, 2000);
        }),
      ]);

      expect(stray.map((error) => error.message)).toEqual([]);
      expect(result).toBeNull();
      expect(consoleError).toHaveBeenCalledWith(
        "Failed to run fpcalc:",
        expect.objectContaining({ code: "ENOENT" }),
      );
    } finally {
      process.off("uncaughtException", onUncaught);
      process.off("unhandledRejection", onRejection);
    }
  });
});
