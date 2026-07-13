import { NextResponse } from "next/server"
import type { User } from "@supabase/supabase-js"
import { isExistingAuthUserError } from "@/lib/email/supabase"
import { createServerClient as createPrivilegedSupabaseClient } from "@/lib/supabase/server"

type InviteSignUpRequestBody = {
  displayName?: string
  email?: string
  inviteToken?: string
  password?: string
}

type InviteRow = {
  email: string
  expires_at: string | null
  status: string
}

export async function POST(request: Request) {
  const body = await parseBody(request)
  const displayName = body.displayName?.trim() ?? ""
  const email = normalizeEmail(body.email)
  const inviteToken = body.inviteToken?.trim() ?? ""
  const password = body.password ?? ""

  if (!displayName || !email || !password) {
    return NextResponse.json(
      { error: "Enter your name, email, and password to continue." },
      { status: 400 },
    )
  }

  if (!inviteToken) {
    return NextResponse.json(
      { error: "This sign-up link is missing its invitation token." },
      { status: 400 },
    )
  }

  if (password.length < 6) {
    return NextResponse.json(
      { error: "Password must be at least 6 characters." },
      { status: 400 },
    )
  }

  let supabase: ReturnType<typeof createPrivilegedSupabaseClient>

  try {
    supabase = createPrivilegedSupabaseClient()
  } catch (error) {
    return NextResponse.json(
      {
        error:
          error instanceof Error
            ? error.message
            : "Could not create the Supabase server client.",
      },
      { status: 500 },
    )
  }

  const inviteResult = await loadPendingInvite(supabase, inviteToken)

  if (inviteResult.error) {
    return NextResponse.json({ error: inviteResult.error }, { status: 400 })
  }

  if (!inviteResult.invite) {
    return NextResponse.json(
      { error: "Invite not found or unavailable." },
      { status: 404 },
    )
  }

  if (normalizeEmail(inviteResult.invite.email) !== email) {
    return NextResponse.json(
      { error: "This invite is for a different email address." },
      { status: 403 },
    )
  }

  if (
    inviteResult.invite.expires_at &&
    new Date(inviteResult.invite.expires_at).getTime() < Date.now()
  ) {
    return NextResponse.json(
      { error: "This invitation has expired." },
      { status: 410 },
    )
  }

  const existingUserResult = await findAuthUserByEmail(supabase, email)

  if (existingUserResult.error) {
    return NextResponse.json(
      { error: existingUserResult.error },
      { status: 400 },
    )
  }

  if (existingUserResult.user) {
    if (!isUnclaimedInviteAuthUser(existingUserResult.user)) {
      return NextResponse.json(
        {
          error:
            "This email already has an Eduverse account. Sign in to accept the invitation.",
        },
        { status: 409 },
      )
    }

    const claimResult = await claimInviteAuthUser(supabase, {
      displayName,
      email,
      password,
      user: existingUserResult.user,
    })

    if (claimResult.error) {
      return NextResponse.json({ error: claimResult.error }, { status: 400 })
    }

    return NextResponse.json({ userId: claimResult.userId })
  }

  const { data, error: createUserError } = await supabase.auth.admin.createUser(
    {
      email,
      email_confirm: true,
      password,
      user_metadata: {
        display_name: displayName,
      },
    },
  )

  if (createUserError && isExistingAuthUserError(createUserError.message)) {
    const retryUserResult = await findAuthUserByEmail(supabase, email)

    if (!retryUserResult.error && retryUserResult.user) {
      if (!isUnclaimedInviteAuthUser(retryUserResult.user)) {
        return NextResponse.json(
          {
            error:
              "This email already has an Eduverse account. Sign in to accept the invitation.",
          },
          { status: 409 },
        )
      }

      const claimResult = await claimInviteAuthUser(supabase, {
        displayName,
        email,
        password,
        user: retryUserResult.user,
      })

      if (claimResult.error) {
        return NextResponse.json({ error: claimResult.error }, { status: 400 })
      }

      return NextResponse.json({ userId: claimResult.userId })
    }
  }

  if (createUserError) {
    return NextResponse.json(
      {
        error: createUserError.message,
      },
      { status: 400 },
    )
  }

  if (!data.user) {
    return NextResponse.json(
      { error: "Supabase did not return the created user." },
      { status: 500 },
    )
  }

  const profileResult = await upsertProfile(supabase, {
    displayName,
    email,
    userId: data.user.id,
  })

  if (profileResult.error) {
    return NextResponse.json({ error: profileResult.error }, { status: 400 })
  }

  return NextResponse.json({ userId: data.user.id })
}

async function parseBody(request: Request): Promise<InviteSignUpRequestBody> {
  try {
    return (await request.json()) as InviteSignUpRequestBody
  } catch {
    return {}
  }
}

async function loadPendingInvite(
  supabase: ReturnType<typeof createPrivilegedSupabaseClient>,
  inviteToken: string,
): Promise<{ error: string | null; invite: InviteRow | null }> {
  const { data, error } = await supabase
    .from("organization_invites")
    .select("email, expires_at, status")
    .eq("token", inviteToken)
    .maybeSingle()

  if (error) {
    return { error: error.message, invite: null }
  }

  if (!data || data.status !== "invited") {
    return { error: null, invite: null }
  }

  return { error: null, invite: data }
}

async function findAuthUserByEmail(
  supabase: ReturnType<typeof createPrivilegedSupabaseClient>,
  email: string,
): Promise<{ error: string | null; user: User | null }> {
  let page = 1
  const perPage = 1000

  while (page <= 10) {
    const { data, error } = await supabase.auth.admin.listUsers({
      page,
      perPage,
    })

    if (error) {
      return { error: error.message, user: null }
    }

    const user = data.users.find(
      (candidate) => normalizeEmail(candidate.email) === email,
    )

    if (user) {
      return { error: null, user }
    }

    if (data.users.length < perPage) {
      return { error: null, user: null }
    }

    page += 1
  }

  return {
    error:
      "This email already has an Eduverse account, but the user could not be found. Sign in to accept the invitation.",
    user: null,
  }
}

function isUnclaimedInviteAuthUser(user: User) {
  return Boolean(user.invited_at) && !user.email_confirmed_at
}

async function claimInviteAuthUser(
  supabase: ReturnType<typeof createPrivilegedSupabaseClient>,
  {
    displayName,
    email,
    password,
    user,
  }: {
    displayName: string
    email: string
    password: string
    user: User
  },
) {
  const { data: updatedUserData, error: updateUserError } =
    await supabase.auth.admin.updateUserById(user.id, {
      email_confirm: true,
      password,
      user_metadata: {
        ...(user.user_metadata ?? {}),
        display_name: displayName,
      },
    })

  if (updateUserError) {
    return { error: updateUserError.message, userId: null }
  }

  const updatedUser = updatedUserData.user ?? user
  const profileResult = await upsertProfile(supabase, {
    displayName,
    email,
    userId: updatedUser.id,
  })

  if (profileResult.error) {
    return { error: profileResult.error, userId: null }
  }

  return { error: null, userId: updatedUser.id }
}

async function upsertProfile(
  supabase: ReturnType<typeof createPrivilegedSupabaseClient>,
  {
    displayName,
    email,
    userId,
  }: {
    displayName: string
    email: string
    userId: string
  },
) {
  const { error } = await supabase.from("profiles").upsert(
    {
      display_name: displayName,
      email,
      id: userId,
    },
    { onConflict: "id" },
  )

  return { error: error?.message ?? null }
}

function normalizeEmail(email: string | null | undefined) {
  return email?.trim().toLowerCase() ?? ""
}
