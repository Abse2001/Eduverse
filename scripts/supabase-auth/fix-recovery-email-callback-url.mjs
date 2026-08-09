#!/usr/bin/env node

import { pathToFileURL } from "node:url"

const AUTH_CONFIG_ENDPOINT =
  "https://api.supabase.com/v1/projects/{projectRef}/config/auth"
const BROKEN_CALLBACK_PATTERN = /{{\s*\.SiteURL\s*}}\/auth\/callback/g
const FIXED_CALLBACK_PATTERN = /{{\s*\.SiteURL\s*}}auth\/callback/

export function buildRecoveryTemplatePatch(authConfig) {
  const template = authConfig.mailer_templates_recovery_content
  if (typeof template !== "string" || template.length === 0) {
    throw new Error("The hosted recovery email template is missing.")
  }

  if (FIXED_CALLBACK_PATTERN.test(template)) {
    return null
  }

  const brokenLinks = template.match(BROKEN_CALLBACK_PATTERN)
  if (!brokenLinks?.length) {
    throw new Error(
      "The recovery template does not contain the expected SiteURL callback. Refusing to rewrite an unfamiliar template.",
    )
  }

  if (
    typeof authConfig.site_url !== "string" ||
    !authConfig.site_url.endsWith("/")
  ) {
    throw new Error(
      "The hosted Site URL must end in a slash before removing the duplicate template slash.",
    )
  }

  return {
    mailer_templates_recovery_content: template.replace(
      BROKEN_CALLBACK_PATTERN,
      "{{ .SiteURL }}auth/callback",
    ),
  }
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

export async function updateRecoveryEmailCallback({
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
  const patch = buildRecoveryTemplatePatch(currentConfig)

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
  const result = await updateRecoveryEmailCallback({
    accessToken: requireEnvironment("SUPABASE_ACCESS_TOKEN"),
    apply,
    projectRef: requireEnvironment("SUPABASE_PROJECT_REF"),
  })

  if (!result.changed) {
    console.log("The recovery email callback URL is already normalized.")
    return
  }

  if (!result.applied) {
    console.log(
      "Dry run: the recovery template contains a duplicate callback slash. No hosted configuration was changed. Re-run with --apply only after deployment approval.",
    )
    return
  }

  console.log("Normalized the recovery email callback URL.")
}

const entrypoint = process.argv[1] ? pathToFileURL(process.argv[1]).href : null
if (entrypoint === import.meta.url) {
  main().catch((error) => {
    console.error(error instanceof Error ? error.message : error)
    process.exitCode = 1
  })
}
