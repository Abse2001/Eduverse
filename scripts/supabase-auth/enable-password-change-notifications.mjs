#!/usr/bin/env node

import { pathToFileURL } from "node:url"

const AUTH_CONFIG_ENDPOINT =
  "https://api.supabase.com/v1/projects/{projectRef}/config/auth"

export function buildPasswordNotificationPatch(authConfig) {
  if (authConfig.mailer_notifications_password_changed_enabled === true) {
    return null
  }

  return { mailer_notifications_password_changed_enabled: true }
}

function requireEnvironment(name) {
  const value = process.env[name]?.trim()
  if (!value) {
    throw new Error(`${name} is required.`)
  }
  return value
}

async function readResponse(response) {
  const body = await response.text()
  if (!response.ok) {
    throw new Error(
      `Supabase Management API returned ${response.status}: ${body.slice(0, 500)}`,
    )
  }
  return body ? JSON.parse(body) : {}
}

export async function updatePasswordChangeNotifications({
  accessToken,
  projectRef,
  apply = false,
  fetchImpl = fetch,
}) {
  const endpoint = AUTH_CONFIG_ENDPOINT.replace("{projectRef}", projectRef)
  const headers = { Authorization: `Bearer ${accessToken}` }
  const currentConfig = await readResponse(
    await fetchImpl(endpoint, { headers, method: "GET" }),
  )
  const patch = buildPasswordNotificationPatch(currentConfig)

  if (!patch) {
    return { applied: false, changed: false }
  }

  if (!apply) {
    return { applied: false, changed: true }
  }

  await readResponse(
    await fetchImpl(endpoint, {
      body: JSON.stringify(patch),
      headers: { ...headers, "Content-Type": "application/json" },
      method: "PATCH",
    }),
  )

  return { applied: true, changed: true }
}

async function main() {
  const apply = process.argv.includes("--apply")
  const result = await updatePasswordChangeNotifications({
    accessToken: requireEnvironment("SUPABASE_ACCESS_TOKEN"),
    apply,
    projectRef: requireEnvironment("SUPABASE_PROJECT_REF"),
  })

  if (!result.changed) {
    console.log("Password-change security notifications are already enabled.")
    return
  }

  if (!result.applied) {
    console.log(
      "Dry run: password-change security notifications are disabled. No hosted configuration was changed. Re-run with --apply only after deployment approval.",
    )
    return
  }

  console.log("Enabled password-change security notifications.")
}

const entrypoint = process.argv[1] ? pathToFileURL(process.argv[1]).href : null
if (entrypoint === import.meta.url) {
  main().catch((error) => {
    console.error(error instanceof Error ? error.message : error)
    process.exitCode = 1
  })
}
