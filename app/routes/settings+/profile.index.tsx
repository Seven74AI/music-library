import { getFormProps, getInputProps, useForm } from "@conform-to/react";
import { getZodConstraint, parseWithZod } from "@conform-to/zod/v4";
import { invariantResponse } from "@epic-web/invariant";
import { type SEOHandle } from "#app/utils/seo.ts";
import { Img } from "openimg/react";
import { useId } from "react";
import { data, Link, useFetcher } from "react-router";
import { z } from "zod";
import { ErrorList, Field } from "#app/components/forms.tsx";
import { useSectionPrivacy } from "#app/components/profile/section-privacy-switch.tsx";
import {
  AlertDialog,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  AlertDialogTrigger,
} from "#app/components/ui/alert-dialog.tsx";
import { Button } from "#app/components/ui/button.tsx";
import { Icon } from "#app/components/ui/icon.tsx";
import { StatusButton } from "#app/components/ui/status-button.tsx";
import { Switch } from "#app/components/ui/switch.tsx";
import { requireUserId, sessionKey } from "#app/utils/auth.server.ts";
import { requireRecentVerification } from "#app/routes/_auth+/verify.server.ts";
import { prisma } from "#app/utils/db.server.ts";
import { getProfilePrivacy } from "#app/utils/profile-privacy.server.ts";
import {
  PROFILE_PRIVACY_FIELDS,
  PROFILE_SECTIONS,
  type ProfilePrivacyField,
  type ProfilePrivacySettings,
} from "#app/utils/profile-privacy.ts";
import { getUserImgSrc, useDoubleCheck } from "#app/utils/misc.tsx";
import { proxyClientActionToServer } from "#app/utils/server-proxy-client-action.ts";
import { authSessionStorage } from "#app/utils/session.server.ts";
import { redirectWithToast } from "#app/utils/toast.server.ts";
import { BioSchema, NameSchema, UsernameSchema } from "#app/utils/user-validation.ts";
import { type Route } from "./+types/profile.index.ts";
import { twoFAVerificationType } from "./profile.two-factor.tsx";

export const handle: SEOHandle = {
  getSitemapEntries: () => null,
};

const ProfileFormSchema = z.object({
  name: NameSchema.nullable().default(null),
  username: UsernameSchema,
  // Conform turns an empty field into undefined; the action stores it as null.
  bio: BioSchema.optional(),
});

export async function loader({ request }: Route.LoaderArgs) {
  const userId = await requireUserId(request);
  const user = await prisma.user.findUniqueOrThrow({
    where: { id: userId },
    select: {
      id: true,
      name: true,
      username: true,
      bio: true,
      email: true,
      image: {
        select: { objectKey: true },
      },
      _count: {
        select: {
          sessions: {
            where: {
              expirationDate: { gt: new Date() },
            },
          },
          passkey: true,
        },
      },
    },
  });

  const twoFactorVerification = await prisma.verification.findUnique({
    select: { id: true },
    where: { target_type: { type: twoFAVerificationType, target: userId } },
  });

  const password = await prisma.password.findUnique({
    select: { userId: true },
    where: { userId },
  });

  const profilePrivacy = await getProfilePrivacy(userId);

  return {
    user,
    hasPassword: Boolean(password),
    isTwoFactorEnabled: Boolean(twoFactorVerification),
    profilePrivacy,
  };
}

const checkboxSchema = z.preprocess((value) => value === "on", z.boolean());
const PrivacyFormSchema = z.object({
  showMostPlayed: checkboxSchema,
  showTopArtists: checkboxSchema,
  showRecentlyPlayed: checkboxSchema,
  showPlaylists: checkboxSchema,
  showTotals: checkboxSchema,
});
/** One switch from the profile page: `section` names the field, `visible` is "on"/absent. */
const PrivacySwitchSchema = z.object({
  section: z.enum(PROFILE_PRIVACY_FIELDS),
  visible: checkboxSchema,
});

/**
 * Saves the settings form (all five switches) or, when `section` is sent, that one switch
 * only. Always the session user's row: any `userId` in the form is ignored.
 */
async function privacyUpdateAction({ userId, formData }: ProfileActionArgs) {
  if (formData.has("section")) {
    const submission = parseWithZod(formData, { schema: PrivacySwitchSchema });
    if (submission.status !== "success") {
      return data({ result: submission.reply() }, { status: 400 });
    }
    const { section, visible } = submission.value;
    const change: Partial<ProfilePrivacySettings> = { [section]: visible };
    await prisma.profilePrivacy.upsert({
      where: { userId },
      create: { userId, ...change },
      update: change,
    });
    return { result: submission.reply() };
  }
  const submission = parseWithZod(formData, { schema: PrivacyFormSchema });
  if (submission.status !== "success") {
    return data({ result: submission.reply() }, { status: 400 });
  }
  const settings = submission.value;
  await prisma.profilePrivacy.upsert({
    where: { userId },
    create: { userId, ...settings },
    update: settings,
  });
  return { result: submission.reply() };
}

type ProfileActionArgs = {
  request: Request;
  userId: string;
  formData: FormData;
};
const profileUpdateActionIntent = "update-profile";
const signOutOfSessionsActionIntent = "sign-out-of-sessions";
const deleteDataActionIntent = "delete-data";
const privacyUpdateActionIntent = "privacy-update";

export async function action({ request }: Route.ActionArgs) {
  const userId = await requireUserId(request);
  const formData = await request.formData();
  const intent = formData.get("intent");
  switch (intent) {
    case profileUpdateActionIntent: {
      return profileUpdateAction({ request, userId, formData });
    }
    case privacyUpdateActionIntent: {
      return privacyUpdateAction({ request, userId, formData });
    }
    case signOutOfSessionsActionIntent: {
      return signOutOfSessionsAction({ request, userId, formData });
    }
    case deleteDataActionIntent: {
      return deleteDataAction({ request, userId, formData });
    }
    default: {
      throw new Response(`Invalid intent "${intent}"`, { status: 400 });
    }
  }
}

export async function clientAction(args: Route.ClientActionArgs) {
  const formData = await args.request.clone().formData();
  // Only the profile page's one-switch saves (they send `section`) get an error result;
  // the settings form has no error feedback, so its failures still reach the error boundary.
  const isSectionSwitchSave =
    formData.get("intent") === privacyUpdateActionIntent && formData.has("section");
  try {
    return await proxyClientActionToServer(args);
  } catch (error) {
    // The profile's section switches save through a fetcher: a failed save (offline, 429,
    // server error) becomes an error result for their toast, never the route error boundary.
    const isRedirect = error instanceof Response && error.status >= 300 && error.status < 400;
    if (!isSectionSwitchSave || isRedirect) throw error;
    // A 4xx/5xx status skips revalidation: offline, the reload would fail too, and the
    // switch and its toast must settle now, not after the profile loader.
    return data({ result: { status: "error" as const } }, { status: 503 });
  }
}

/** One white bordered card of the settings page; the section list links to its `id`. */
function SettingsCard({
  id,
  title,
  description,
  children,
}: {
  id: string;
  title: string;
  description: string;
  children: React.ReactNode;
}) {
  const headingId = `${id}-heading`;
  return (
    <section
      id={id}
      aria-labelledby={headingId}
      className="scroll-mt-24 rounded-lg border bg-card p-6"
    >
      <h2 id={headingId} className="heading-section">
        {title}
      </h2>
      <p className="text-muted-foreground mt-1 text-sm">{description}</p>
      <div className="mt-6">{children}</div>
    </section>
  );
}

type LoaderData = Route.ComponentProps["loaderData"];

export default function EditUserProfile({ loaderData }: Route.ComponentProps) {
  return (
    <div className="flex flex-col gap-6">
      <SettingsCard
        id="profile"
        title="Profile"
        description="Your photo, name and bio show on your public profile."
      >
        <div className="mb-6 flex items-center gap-4">
          <Img
            src={getUserImgSrc(loaderData.user.image?.objectKey)}
            alt={loaderData.user.name ?? loaderData.user.username}
            className="size-24 shrink-0 rounded-full object-cover"
            width={192}
            height={192}
            isAboveFold
          />
          <Button asChild variant="outline" className="whitespace-nowrap">
            <Link preventScrollReset to="photo">
              <Icon name="camera">Change photo</Icon>
            </Link>
          </Button>
        </div>
        <UpdateProfile loaderData={loaderData} />
      </SettingsCard>

      <SettingsCard
        id="privacy"
        title="Privacy"
        description="Your listening stats are public by default. Switch a section off to hide it from visitors."
      >
        <PrivacySettings settings={loaderData.profilePrivacy} username={loaderData.user.username} />
      </SettingsCard>

      <SettingsCard
        id="security"
        title="Security"
        description="How you sign in, and where you are signed in."
      >
        <SecuritySettings loaderData={loaderData} />
      </SettingsCard>

      <SettingsCard
        id="your-data"
        title="Your data"
        description="Download a copy of everything you have stored, or delete your account."
      >
        <div className="flex flex-wrap gap-3">
          <Button asChild variant="outline" className="whitespace-nowrap">
            <Link
              reloadDocument
              download="music-library-data.json"
              to="/resources/download-user-data"
            >
              <Icon name="download">Download your data</Icon>
            </Link>
          </Button>
          <DeleteAccount />
        </div>
      </SettingsCard>
    </div>
  );
}

async function profileUpdateAction({ userId, formData }: ProfileActionArgs) {
  const submission = await parseWithZod(formData, {
    async: true,
    schema: ProfileFormSchema.superRefine(async ({ username }, ctx) => {
      const existingUsername = await prisma.user.findUnique({
        where: { username },
        select: { id: true },
      });
      if (existingUsername && existingUsername.id !== userId) {
        ctx.addIssue({
          path: ["username"],
          code: z.ZodIssueCode.custom,
          message: "A user already exists with this username",
        });
      }
    }),
  });
  if (submission.status !== "success") {
    return data(
      { result: submission.reply() },
      { status: submission.status === "error" ? 400 : 200 },
    );
  }

  const { username, name, bio } = submission.value;

  await prisma.user.update({
    select: { username: true },
    where: { id: userId },
    data: {
      name: name,
      username: username,
      bio: bio || null,
    },
  });

  return {
    result: submission.reply(),
  };
}

function UpdateProfile({ loaderData }: { loaderData: Route.ComponentProps["loaderData"] }) {
  const fetcher = useFetcher<typeof profileUpdateAction>();

  const [form, fields] = useForm({
    id: "edit-profile",
    constraint: getZodConstraint(ProfileFormSchema),
    lastResult: fetcher.data?.result,
    onValidate({ formData }) {
      return parseWithZod(formData, { schema: ProfileFormSchema });
    },
    defaultValue: {
      username: loaderData.user.username,
      name: loaderData.user.name,
      bio: loaderData.user.bio,
    },
  });

  return (
    <fetcher.Form method="POST" {...getFormProps(form)}>
      <div className="grid grid-cols-1 gap-x-6 md:grid-cols-2">
        <Field
          labelProps={{ htmlFor: fields.name.id, children: "Name" }}
          inputProps={getInputProps(fields.name, { type: "text" })}
          errors={fields.name.errors}
        />
        <Field
          labelProps={{
            htmlFor: fields.username.id,
            children: "Username",
          }}
          inputProps={getInputProps(fields.username, { type: "text" })}
          errors={fields.username.errors}
        />
      </div>
      <Field
        labelProps={{ htmlFor: fields.bio.id, children: "About you" }}
        inputProps={getInputProps(fields.bio, { type: "text" })}
        errors={fields.bio.errors}
      />

      <ErrorList errors={form.errors} id={form.errorId} />

      <div className="mt-6 flex">
        <StatusButton
          type="submit"
          name="intent"
          value={profileUpdateActionIntent}
          className="whitespace-nowrap"
          status={fetcher.state !== "idle" ? "pending" : (form.status ?? "idle")}
        >
          Save profile
        </StatusButton>
      </div>
    </fetcher.Form>
  );
}

/** One line under each switch's title: what visitors stop seeing when it is off. */
const PRIVACY_DESCRIPTIONS = {
  showMostPlayed: "Your most played tracks and top genres.",
  showTopArtists: "The artists you play most.",
  showRecentlyPlayed: "Tracks you finished lately.",
  showPlaylists: "Your public playlists.",
  showTotals: "Plays, listening time and library size.",
} as const satisfies Record<ProfilePrivacyField, string>;

/** Saves at once through the profile's section-switch hook: same request, same toasts. */
function PrivacyRow({ field, saved }: { field: ProfilePrivacyField; saved: boolean }) {
  const id = useId();
  const titleId = `${id}-title`;
  const descriptionId = `${id}-description`;
  const { checked, setVisible } = useSectionPrivacy(field, saved);
  return (
    <li className="flex min-h-14 items-center justify-between gap-4 py-2">
      <div className="min-w-0">
        <p id={titleId} className="font-medium">
          {PROFILE_SECTIONS[field].label}
        </p>
        <p id={descriptionId} className="text-muted-foreground text-sm">
          {PRIVACY_DESCRIPTIONS[field]}
        </p>
      </div>
      <Switch
        checked={checked}
        onCheckedChange={setVisible}
        aria-labelledby={titleId}
        aria-describedby={descriptionId}
        className="relative after:absolute after:-inset-3 after:content-['']"
      />
    </li>
  );
}

function PrivacySettings({
  settings,
  username,
}: {
  settings: LoaderData["profilePrivacy"];
  username: string;
}) {
  return (
    <>
      <ul className="divide-y">
        {PROFILE_PRIVACY_FIELDS.map((field) => (
          <PrivacyRow key={field} field={field} saved={settings[field]} />
        ))}
      </ul>
      <div className="mt-4 flex flex-wrap items-center justify-between gap-x-4 gap-y-2 text-sm">
        <p className="text-muted-foreground">Changes save as you switch.</p>
        <Link
          to={`/users/${username}?as=visitor`}
          className="inline-flex min-h-11 items-center font-medium underline-offset-4 hover:underline"
        >
          See your profile as a visitor
        </Link>
      </div>
    </>
  );
}

function plural(count: number, one: string, many: string) {
  return `${count} ${count === 1 ? one : many}`;
}

function SecurityRow({
  title,
  value,
  children,
}: {
  title: string;
  value: string;
  children?: React.ReactNode;
}) {
  return (
    <li className="flex min-h-14 flex-wrap items-center justify-between gap-x-4 gap-y-2 py-2">
      <div className="min-w-32 flex-1">
        <p className="font-medium">{title}</p>
        <p className="text-muted-foreground text-sm [overflow-wrap:anywhere]">{value}</p>
      </div>
      {children ? <div className="shrink-0">{children}</div> : null}
    </li>
  );
}

function SecurityLink({ to, label, children }: { to: string; label: string; children: string }) {
  return (
    <Button asChild variant="outline" className="whitespace-nowrap">
      <Link to={to} aria-label={label}>
        {children}
      </Link>
    </Button>
  );
}

function SecuritySettings({ loaderData }: { loaderData: LoaderData }) {
  const passkeys = loaderData.user._count.passkey;
  return (
    <ul className="divide-y">
      <SecurityRow title="Email" value={loaderData.user.email}>
        <SecurityLink to="change-email" label="Change email">
          Change email
        </SecurityLink>
      </SecurityRow>
      <SecurityRow title="Password" value={loaderData.hasPassword ? "Set" : "None yet"}>
        {loaderData.hasPassword ? (
          <SecurityLink to="password" label="Change password">
            Change password
          </SecurityLink>
        ) : (
          <SecurityLink to="password/create" label="Create a password">
            Create a password
          </SecurityLink>
        )}
      </SecurityRow>
      <SecurityRow title="Two-step sign-in" value={loaderData.isTwoFactorEnabled ? "On" : "Off"}>
        {loaderData.isTwoFactorEnabled ? (
          <SecurityLink to="two-factor" label="Manage two-step sign-in">
            Manage
          </SecurityLink>
        ) : (
          <SecurityLink to="two-factor" label="Turn on two-step sign-in">
            Turn on
          </SecurityLink>
        )}
      </SecurityRow>
      <SecurityRow
        title="Passkeys"
        value={passkeys ? plural(passkeys, "passkey", "passkeys") : "None yet"}
      >
        {passkeys ? (
          <SecurityLink to="passkeys" label="Manage passkeys">
            Manage
          </SecurityLink>
        ) : (
          <SecurityLink to="passkeys" label="Add a passkey">
            Add a passkey
          </SecurityLink>
        )}
      </SecurityRow>
      <SignOutOfSessions loaderData={loaderData} />
    </ul>
  );
}

async function signOutOfSessionsAction({ request, userId }: ProfileActionArgs) {
  // Require recent verification for consistency with change-email / 2FA-disable.
  // requireRecentVerification only forces a re-auth when 2FA is enabled (via
  // shouldRequestTwoFA); for accounts without 2FA the fresh session itself is
  // the credential, matching the other destructive settings actions.
  await requireRecentVerification(request);
  const authSession = await authSessionStorage.getSession(request.headers.get("cookie"));
  const sessionId = authSession.get(sessionKey);
  invariantResponse(sessionId, "You must be authenticated to sign out of other sessions");
  await prisma.session.deleteMany({
    where: {
      userId,
      id: { not: sessionId },
    },
  });
  return { status: "success" } as const;
}

function SignOutOfSessions({ loaderData }: { loaderData: LoaderData }) {
  const dc = useDoubleCheck();

  const fetcher = useFetcher<typeof signOutOfSessionsAction>();
  const otherSessionsCount = loaderData.user._count.sessions - 1;
  if (otherSessionsCount < 1) {
    return <SecurityRow title="Other sessions" value="This is your only session" />;
  }
  return (
    <SecurityRow
      title="Other sessions"
      value={`Signed in on ${plural(otherSessionsCount, "other device", "other devices")}`}
    >
      <fetcher.Form method="POST">
        <StatusButton
          {...dc.getButtonProps({
            type: "submit",
            name: "intent",
            value: signOutOfSessionsActionIntent,
          })}
          variant={dc.doubleCheck ? "destructive" : "outline"}
          className="whitespace-nowrap"
          status={fetcher.state !== "idle" ? "pending" : (fetcher.data?.status ?? "idle")}
        >
          {dc.doubleCheck ? "Are you sure?" : "Sign out other devices"}
        </StatusButton>
      </fetcher.Form>
    </SecurityRow>
  );
}

async function deleteDataAction({ request, userId }: ProfileActionArgs) {
  // Highest-impact, irreversible action — demand fresh verification exactly like
  // change-email and 2FA-disable. See note on signOutOfSessionsAction.
  await requireRecentVerification(request);
  await prisma.user.delete({ where: { id: userId } });
  return redirectWithToast("/", {
    type: "destructive",
    title: "Data Deleted",
    description: "All of your data has been deleted",
  });
}

/** Radix AlertDialog focuses Cancel on open and returns focus to the trigger on close. */
function DeleteAccount() {
  const fetcher = useFetcher<typeof deleteDataAction>();
  return (
    <AlertDialog>
      <AlertDialogTrigger asChild>
        <Button
          variant="outline"
          className="border-destructive text-destructive hover:bg-destructive/10 hover:text-destructive whitespace-nowrap"
        >
          Delete account…
        </Button>
      </AlertDialogTrigger>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>Delete your account?</AlertDialogTitle>
          <AlertDialogDescription>
            This deletes your profile, playlists, library and settings, and signs you out on every
            device. It can't be undone.
          </AlertDialogDescription>
        </AlertDialogHeader>
        <fetcher.Form method="POST">
          <AlertDialogFooter>
            <AlertDialogCancel className="whitespace-nowrap">Cancel</AlertDialogCancel>
            <StatusButton
              type="submit"
              name="intent"
              value={deleteDataActionIntent}
              variant="destructive"
              className="whitespace-nowrap"
              status={fetcher.state !== "idle" ? "pending" : "idle"}
            >
              Delete account
            </StatusButton>
          </AlertDialogFooter>
        </fetcher.Form>
      </AlertDialogContent>
    </AlertDialog>
  );
}
