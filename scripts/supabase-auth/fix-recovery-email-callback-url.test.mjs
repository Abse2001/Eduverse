import assert from "node:assert/strict"
import test from "node:test"

import {
  buildRecoveryTemplatePatch,
  updateRecoveryEmailCallback,
} from "./fix-recovery-email-callback-url.mjs"

const brokenConfig = {
  mailer_templates_recovery_content:
    '<a href="{{ .SiteURL }}/auth/callback?token_hash={{ .TokenHash }}&type=recovery">Reset password</a>',
  site_url: "https://eduverse-demo.vercel.app/",
}

test("removes only the duplicate slash from the recovery callback", () => {
  assert.deepEqual(buildRecoveryTemplatePatch(brokenConfig), {
    mailer_templates_recovery_content:
      '<a href="{{ .SiteURL }}auth/callback?token_hash={{ .TokenHash }}&type=recovery">Reset password</a>',
  })
})

test("does not patch an already-normalized callback", () => {
  assert.equal(
    buildRecoveryTemplatePatch({
      ...brokenConfig,
      mailer_templates_recovery_content:
        '<a href="{{ .SiteURL }}auth/callback?token_hash={{ .TokenHash }}&type=recovery">Reset password</a>',
    }),
    null,
  )
})

test("refuses to rewrite an unfamiliar recovery template", () => {
  assert.throws(
    () =>
      buildRecoveryTemplatePatch({
        ...brokenConfig,
        mailer_templates_recovery_content:
          '<a href="{{ .ConfirmationURL }}">Reset password</a>',
      }),
    /Refusing to rewrite an unfamiliar template/,
  )
})

test("refuses the slash fix when Site URL has no trailing slash", () => {
  assert.throws(
    () =>
      buildRecoveryTemplatePatch({
        ...brokenConfig,
        site_url: "https://eduverse-demo.vercel.app",
      }),
    /must end in a slash/,
  )
})

test("dry run reads current state without writing hosted config", async () => {
  const requests = []
  const fetchImpl = async (url, init) => {
    requests.push({ init, url })
    return new Response(JSON.stringify(brokenConfig), { status: 200 })
  }

  const result = await updateRecoveryEmailCallback({
    accessToken: "test-token",
    fetchImpl,
    projectRef: "test-project",
  })

  assert.deepEqual(result, { applied: false, changed: true })
  assert.equal(requests.length, 1)
  assert.equal(requests[0].init.method, "GET")
})

test("apply patches only the recovery template body", async () => {
  const requests = []
  const fetchImpl = async (url, init) => {
    requests.push({ init, url })
    return new Response(
      requests.length === 1 ? JSON.stringify(brokenConfig) : "{}",
      { status: 200 },
    )
  }

  const result = await updateRecoveryEmailCallback({
    accessToken: "test-token",
    apply: true,
    fetchImpl,
    projectRef: "test-project",
  })

  assert.deepEqual(result, { applied: true, changed: true })
  assert.equal(requests.length, 2)
  assert.equal(requests[1].init.method, "PATCH")
  assert.deepEqual(Object.keys(JSON.parse(requests[1].init.body)), [
    "mailer_templates_recovery_content",
  ])
})
