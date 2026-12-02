import { getFormProps, getInputProps, useForm } from "@conform-to/react";
import { getZodConstraint, parseWithZod } from "@conform-to/zod/v4";
import { type SEOHandle } from "@nasa-gcn/remix-seo";
import * as E from "@react-email/components";
import { data, redirect, Form } from "react-router";
import { z } from "zod";
import { GeneralErrorBoundary } from "#app/components/error-boundary.tsx";
import { ErrorList, Field } from "#app/components/forms.tsx";
import { HoneypotInputs } from "#app/components/honeypot-inputs.tsx";
import { StatusButton } from "#app/components/ui/status-button.tsx";
import {
  recordSecurityEvent,
  SECURITY_EVENT_TYPES,
} from "#app/features/security/track-event.server.ts";
import { requireAnonymous } from "#app/utils/auth.server.ts";
import { prisma } from "#app/utils/db.server.ts";
import { sendEmail } from "#app/utils/email.server.ts";
import { VERIFICATION_EMAIL_CLIENT_ERROR_MESSAGE } from "#app/utils/error-handlers.server.ts";
import { checkHoneypot } from "#app/utils/honeypot.server.ts";
import { useIsPending } from "#app/utils/misc.tsx";
import { proxyClientActionToServer } from "#app/utils/server-proxy-client-action.ts";
import { EmailSchema } from "#app/utils/user-validation.ts";
import { type Route } from "./+types/signup.ts";
import { getRedirectToUrl, prepareVerification } from "./verify.server.ts";

export const handle: SEOHandle = {
  getSitemapEntries: () => null,
};

const SignupSchema = z.object({
  email: EmailSchema,
});

export async function loader({ request }: Route.LoaderArgs) {
  await requireAnonymous(request);
  return null;
}

export async function action({ request }: Route.ActionArgs) {
  const formData = await request.formData();

  await checkHoneypot(formData);

  const submission = parseWithZod(formData, { schema: SignupSchema });
  if (submission.status !== "success") {
    return data(
      { result: submission.reply() },
      { status: submission.status === "error" ? 400 : 200 },
    );
  }
  const { email } = submission.value;

  // Anti-enumeration: return the same redirect whether or not an account
  // already exists, mirroring forgot-password.tsx, so the response does not
  // reveal registration status.
  let redirectTo = getRedirectToUrl({ request, type: "onboarding", target: email });

  const existingUser = await prisma.user.findUnique({
    where: { email },
    select: { id: true },
  });

  if (!existingUser) {
    const prepared = await prepareVerification({
      period: 10 * 60,
      request,
      type: "onboarding",
      target: email,
    });

    try {
      await sendEmail({
        to: email,
        subject: `Welcome to Music Library!`,
        react: <SignupEmail onboardingUrl={prepared.verifyUrl.toString()} otp={prepared.otp} />,
      });
    } catch (error) {
      console.error("Signup verification email error:", error);
      return data(
        {
          result: submission.reply({
            formErrors: [VERIFICATION_EMAIL_CLIENT_ERROR_MESSAGE],
          }),
        },
        { status: 500 },
      );
    }

    await recordSecurityEvent({
      request,
      eventType: SECURITY_EVENT_TYPES.accountCreated,
      perpetual: false,
      metadata: { phase: "verification_sent" },
    });

    redirectTo = prepared.redirectTo;
  }

  return redirect(redirectTo.toString());
}

export function SignupEmail({ onboardingUrl, otp }: { onboardingUrl: string; otp: string }) {
  return (
    <E.Html lang="en" dir="ltr">
      <E.Container>
        <h1>
          <E.Text>Welcome to Music Library!</E.Text>
        </h1>
        <p>
          <E.Text>
            Here's your verification code: <strong>{otp}</strong>
          </E.Text>
        </p>
        <p>
          <E.Text>Or click the link to get started:</E.Text>
        </p>
        <E.Link href={onboardingUrl}>{onboardingUrl}</E.Link>
      </E.Container>
    </E.Html>
  );
}

export const meta: Route.MetaFunction = () => {
  return [{ title: "Sign Up | Music Library" }];
};

export async function clientAction(args: Route.ClientActionArgs) {
  return proxyClientActionToServer(args);
}

export default function SignupRoute({ actionData }: Route.ComponentProps) {
  const isPending = useIsPending();

  const [form, fields] = useForm({
    id: "signup-form",
    constraint: getZodConstraint(SignupSchema),
    lastResult: actionData?.result,
    onValidate({ formData }) {
      const result = parseWithZod(formData, { schema: SignupSchema });
      return result;
    },
    shouldRevalidate: "onBlur",
  });

  return (
    <div className="container flex flex-col justify-center pt-20 pb-32">
      <div className="text-center">
        <h1 className="heading-page">Let's start your journey!</h1>
        <p className="text-body-md text-muted-foreground mt-3">Please enter your email.</p>
      </div>
      <div className="mx-auto mt-16 max-w-sm min-w-full sm:min-w-[368px]">
        <Form method="POST" {...getFormProps(form)}>
          <HoneypotInputs />
          <Field
            labelProps={{
              htmlFor: fields.email.id,
              children: "Email",
            }}
            inputProps={{
              ...getInputProps(fields.email, { type: "email" }),
              autoFocus: true,
              autoComplete: "email",
            }}
            errors={fields.email.errors}
          />
          <ErrorList errors={form.errors} id={form.errorId} />
          <StatusButton
            className="w-full"
            status={isPending ? "pending" : (form.status ?? "idle")}
            type="submit"
            disabled={isPending}
          >
            Submit
          </StatusButton>
        </Form>
      </div>
    </div>
  );
}

export function ErrorBoundary() {
  return <GeneralErrorBoundary />;
}
