import type { OrganizationFeatureSummary } from "@/lib/features/organization-feature-summary"
import { createServerClient as createPrivilegedSupabaseClient } from "@/lib/supabase/server"

type SendInviteEmailInput = {
  to: string
  organizationName: string
  roleLabel: string
  inviteUrl: string
  redirectTo: string
  features?: OrganizationFeatureSummary[]
}

type SendInviteEmailResult =
  | { status: "sent" }
  | { status: "failed"; error: string }

export async function sendOrganizationInviteEmail({
  to,
  organizationName,
  roleLabel,
  inviteUrl,
  redirectTo,
  features = [],
}: SendInviteEmailInput): Promise<SendInviteEmailResult> {
  if (
    !process.env.NEXT_PUBLIC_SUPABASE_URL?.trim() ||
    !process.env.SUPABASE_SECRET_KEY?.trim()
  ) {
    return {
      status: "failed",
      error:
        "Supabase server credentials are missing. Set NEXT_PUBLIC_SUPABASE_URL and SUPABASE_SECRET_KEY so the server can call Supabase Auth email.",
    }
  }

  let supabase: ReturnType<typeof createPrivilegedSupabaseClient>

  try {
    supabase = createPrivilegedSupabaseClient()
  } catch (error) {
    return {
      status: "failed",
      error:
        error instanceof Error
          ? error.message
          : "Could not create the Supabase server client.",
    }
  }

  const existingProfile = await findExistingProfileByEmail(supabase, to)
  const templateData = {
    existing_user: Boolean(existingProfile),
    invitation_action: existingProfile
      ? "join_organization"
      : "create_user_and_join_organization",
    organization_name: organizationName,
    organization_role_label: roleLabel,
    action_url: inviteUrl,
    app_invite_url: inviteUrl,
    invite_url: inviteUrl,
    organization_invite_url: inviteUrl,
    join_url: inviteUrl,
    features: features.map((feature) => ({
      mark: getFeatureMark(feature.label),
      label: feature.label,
      description: feature.description,
    })),
  }

  const inviteResult = await supabase.auth.admin.inviteUserByEmail(to, {
    redirectTo,
    data: templateData,
  })

  if (!inviteResult.error) {
    return { status: "sent" }
  }

  if (!isExistingAuthUserError(inviteResult.error.message)) {
    return {
      status: "failed",
      error: inviteResult.error.message,
    }
  }

  const magicLinkTemplateData = {
    ...templateData,
    existing_user: true,
    invitation_action: "join_organization",
  }

  if (existingProfile) {
    const metadataResult = await updateInviteTemplateMetadata(
      supabase,
      existingProfile.id,
      magicLinkTemplateData,
    )

    if (metadataResult.status === "failed") {
      return metadataResult
    }
  }

  const magicLinkResult = await supabase.auth.signInWithOtp({
    email: to,
    options: {
      emailRedirectTo: redirectTo,
      shouldCreateUser: false,
      data: magicLinkTemplateData,
    },
  })

  if (magicLinkResult.error) {
    return {
      status: "failed",
      error: magicLinkResult.error.message,
    }
  }

  return { status: "sent" }
}

async function findExistingProfileByEmail(
  supabase: ReturnType<typeof createPrivilegedSupabaseClient>,
  email: string,
) {
  const { data, error } = await supabase
    .from("profiles")
    .select("id")
    .ilike("email", escapeIlikePattern(email.trim()))
    .maybeSingle()

  if (error) return null

  return data
}

async function updateInviteTemplateMetadata(
  supabase: ReturnType<typeof createPrivilegedSupabaseClient>,
  userId: string,
  templateData: Record<string, unknown>,
): Promise<SendInviteEmailResult | { status: "ok" }> {
  const { data, error: getUserError } =
    await supabase.auth.admin.getUserById(userId)

  if (getUserError) {
    return {
      status: "failed",
      error: getUserError.message,
    }
  }

  const { error: updateUserError } = await supabase.auth.admin.updateUserById(
    userId,
    {
      user_metadata: {
        ...(data.user?.user_metadata ?? {}),
        ...templateData,
      },
    },
  )

  if (updateUserError) {
    return {
      status: "failed",
      error: updateUserError.message,
    }
  }

  return { status: "ok" }
}

export function isExistingAuthUserError(message: string) {
  const normalizedMessage = message.toLowerCase()

  return (
    normalizedMessage.includes("already registered") ||
    normalizedMessage.includes("already been registered") ||
    normalizedMessage.includes("already exists")
  )
}

function escapeIlikePattern(value: string) {
  return value.replace(/[\\%_]/g, (match) => `\\${match}`)
}

function getFeatureMark(label: string) {
  return label.trim().slice(0, 1).toUpperCase() || "E"
}
