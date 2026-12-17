import { describe, expect, test } from "vitest";
import { partyRoomErrorResponse, readJsonBody } from "./request.server.ts";

function jsonRequest(body: string) {
  return new Request("http://localhost/api/rooms/ABC123/queue", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body,
  });
}

async function expectInvalidBody(body: string) {
  let caught: unknown;
  try {
    await readJsonBody(jsonRequest(body));
  } catch (error) {
    caught = error;
  }
  expect(caught).toBeTruthy();
  const response = partyRoomErrorResponse(caught);
  expect(response.status).toBe(400);
  const payload = (await response.json()) as { error: string; code: string };
  expect(payload.code).toBe("invalid_body");
  expect(payload.error).toBeTypeOf("string");
}

describe("readJsonBody", () => {
  test("rejects malformed JSON with an invalid_body 400", async () => {
    await expectInvalidBody("{ not json");
  });

  test("rejects non-object JSON bodies with an invalid_body 400", async () => {
    for (const body of ["[1, 2, 3]", '"hello"', "null"]) {
      await expectInvalidBody(body);
    }
  });

  test("accepts a JSON object", async () => {
    const body = await readJsonBody(jsonRequest('{"songId": "abc"}'));
    expect(body).toEqual({ songId: "abc" });
  });

  test("accepts an empty body", async () => {
    const body = await readJsonBody(jsonRequest(""));
    expect(body).toEqual({});
  });
});
