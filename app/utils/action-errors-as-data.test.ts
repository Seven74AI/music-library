import { data, redirect, UNSAFE_ErrorResponseImpl as ErrorResponseImpl } from "react-router";
import { expect, test } from "vitest";
import { returnActionErrorsAsData } from "./action-errors-as-data.ts";

test("a thrown data() comes back as returned data with its status", async () => {
  const result = await returnActionErrorsAsData(async () => {
    throw data(
      { error: "Locked", message: "Ana is currently editing this track" },
      { status: 409 },
    );
  });
  expect(result).toMatchObject({
    data: { error: "Locked", message: "Ana is currently editing this track" },
    init: { status: 409 },
  });
});

test("a server error decoded on the client comes back as returned data", async () => {
  const result = await returnActionErrorsAsData(async () => {
    throw new ErrorResponseImpl(404, "Not Found", { error: "Track not found" });
  });
  expect(result).toMatchObject({ data: { error: "Track not found" }, init: { status: 404 } });
});

test("any other failure comes back as a 500 with the fallback message", async () => {
  const result = await returnActionErrorsAsData(async () => {
    throw new TypeError("Failed to fetch");
  }, "Couldn't save");
  expect(result).toMatchObject({ data: { error: "Couldn't save" }, init: { status: 500 } });
});

test("a success passes through, and a thrown redirect still propagates", async () => {
  await expect(returnActionErrorsAsData(async () => ({ edit: { id: "edit-1" } }))).resolves.toEqual(
    { edit: { id: "edit-1" } },
  );
  await expect(
    returnActionErrorsAsData(async () => {
      throw redirect("/login");
    }),
  ).rejects.toBeInstanceOf(Response);
});
