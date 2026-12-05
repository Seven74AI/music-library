import { randomUUID } from "node:crypto";
import { HttpResponse, http, type HttpHandler } from "msw/http";
import { requireHeader, writeEmail } from "./utils.ts";

const { json } = HttpResponse;

export const handlers: Array<HttpHandler> = [
  http.post(`https://api.resend.com/emails`, async ({ request }) => {
    requireHeader(request.headers, "Authorization");
    const body = await request.json();

    const email = await writeEmail(body);

    return json({
      id: randomUUID(),
      from: email.from,
      to: email.to,
      created_at: new Date().toISOString(),
    });
  }),
];
