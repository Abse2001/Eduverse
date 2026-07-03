import { describe, expect, test } from "bun:test"
import { isExistingAuthUserError } from "@/lib/email/supabase"

describe("isExistingAuthUserError", () => {
  test("matches Supabase already-registered invite errors", () => {
    expect(
      isExistingAuthUserError(
        "A user with this email address has already been registered",
      ),
    ).toEqual(true)
    expect(isExistingAuthUserError("User already registered")).toEqual(true)
    expect(isExistingAuthUserError("User already exists")).toEqual(true)
  })

  test("does not match unrelated auth errors", () => {
    expect(isExistingAuthUserError("Email rate limit exceeded")).toEqual(false)
  })
})
