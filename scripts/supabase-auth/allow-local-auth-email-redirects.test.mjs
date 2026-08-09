import assert from "node:assert/strict"
import test from "node:test"

import {
  buildLocalRedirectPatch,
  LOCAL_AUTH_REDIRECT,
  updateLocalAuthRedirects,
} from "./allow-local-auth-email-redirects.mjs"

const productionAllowList =
  "https://eduverse-demo.vercel.app/**,https://*-eduverse.vercel.app/**"

test("appends the local redirect without removing production entries", () => {
  assert.deepEqual(
    buildLocalRedirectPatch({ uri_allow_list: productionAllowList }),
    {
      uri_allow_list: `${productionAllowList},${LOCAL_AUTH_REDIRECT}`,
    },
  )
})

test("does not add a duplicate local redirect", () => {
  assert.equal(
    buildLocalRedirectPatch({
      uri_allow_list: `${productionAllowList},${LOCAL_AUTH_REDIRECT}`,
    }),
    null,
  )
})

test("can initialize an explicitly empty allow list", () => {
  assert.deepEqual(buildLocalRedirectPatch({ uri_allow_list: "" }), {
    uri_allow_list: LOCAL_AUTH_REDIRECT,
  })
})

test("refuses to overwrite a missing allow list", () => {
  assert.throws(
    () => buildLocalRedirectPatch({}),
    /Refusing to replace an unknown value/,
  )
})

test("dry run reads current state without writing hosted config", async () => {
  const requests = []
  const fetchImpl = async (url, init) => {
    requests.push({ init, url })
    return new Response(
      JSON.stringify({ uri_allow_list: productionAllowList }),
      { status: 200 },
    )
  }

  const result = await updateLocalAuthRedirects({
    accessToken: "test-token",
    fetchImpl,
    projectRef: "test-project",
  })

  assert.deepEqual(result, { applied: false, changed: true })
  assert.equal(requests.length, 1)
  assert.equal(requests[0].init.method, "GET")
})

test("apply patches only the redirect allow list", async () => {
  const requests = []
  const fetchImpl = async (url, init) => {
    requests.push({ init, url })
    return new Response(
      requests.length === 1
        ? JSON.stringify({ uri_allow_list: productionAllowList })
        : "{}",
      { status: 200 },
    )
  }

  const result = await updateLocalAuthRedirects({
    accessToken: "test-token",
    apply: true,
    fetchImpl,
    projectRef: "test-project",
  })

  assert.deepEqual(result, { applied: true, changed: true })
  assert.equal(requests.length, 2)
  assert.equal(requests[1].init.method, "PATCH")
  assert.deepEqual(JSON.parse(requests[1].init.body), {
    uri_allow_list: `${productionAllowList},${LOCAL_AUTH_REDIRECT}`,
  })
})
