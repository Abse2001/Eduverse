import assert from "node:assert/strict"
import test from "node:test"

import {
  buildPasswordNotificationPatch,
  updatePasswordChangeNotifications,
} from "./enable-password-change-notifications.mjs"

test("builds the smallest patch when notifications are disabled", () => {
  assert.deepEqual(buildPasswordNotificationPatch({}), {
    mailer_notifications_password_changed_enabled: true,
  })
})

test("does not patch when notifications are already enabled", () => {
  assert.equal(
    buildPasswordNotificationPatch({
      mailer_notifications_password_changed_enabled: true,
    }),
    null,
  )
})

test("dry run reads current state without writing hosted config", async () => {
  const requests = []
  const fetchImpl = async (url, init) => {
    requests.push({ init, url })
    return new Response(
      JSON.stringify({
        mailer_notifications_password_changed_enabled: false,
      }),
      { status: 200 },
    )
  }

  const result = await updatePasswordChangeNotifications({
    accessToken: "test-token",
    fetchImpl,
    projectRef: "test-project",
  })

  assert.deepEqual(result, { applied: false, changed: true })
  assert.equal(requests.length, 1)
  assert.equal(requests[0].init.method, "GET")
})

test("apply patches only the password notification flag", async () => {
  const requests = []
  const fetchImpl = async (url, init) => {
    requests.push({ init, url })
    return new Response(
      requests.length === 1
        ? JSON.stringify({
            mailer_notifications_password_changed_enabled: false,
          })
        : "{}",
      { status: 200 },
    )
  }

  const result = await updatePasswordChangeNotifications({
    accessToken: "test-token",
    apply: true,
    fetchImpl,
    projectRef: "test-project",
  })

  assert.deepEqual(result, { applied: true, changed: true })
  assert.equal(requests.length, 2)
  assert.equal(requests[1].init.method, "PATCH")
  assert.deepEqual(JSON.parse(requests[1].init.body), {
    mailer_notifications_password_changed_enabled: true,
  })
})
