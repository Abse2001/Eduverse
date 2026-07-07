"use client"

import {
  FormEvent,
  Suspense,
  useEffect,
  useRef,
  useState,
  useTransition,
} from "react"
import type {
  AuthChangeEvent,
  AuthError,
  User as SupabaseAuthUser,
} from "@supabase/supabase-js"
import {
  BookOpen,
  GraduationCap,
  LoaderCircle,
  ShieldCheck,
} from "lucide-react"
import { useRouter, useSearchParams } from "next/navigation"
import { Button } from "@/components/ui/button"
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { useToast } from "@/hooks/use-toast"
import { createClient } from "@/lib/supabase/client"
import { cn } from "@/lib/utils"

type AuthMode = "sign-in" | "sign-up" | "reset-password"

function getInviteTokenFromPath(path: string) {
  const match = /^\/invite\/([^/?#]+)/.exec(path)
  if (!match) return null

  try {
    return decodeURIComponent(match[1])
  } catch {
    return match[1]
  }
}

export default function AuthPage() {
  return (
    <Suspense fallback={<AuthLoading message="Loading auth..." />}>
      <AuthPageContent />
    </Suspense>
  )
}

function AuthPageContent() {
  const router = useRouter()
  const searchParams = useSearchParams()
  const isPasswordRecoveryRoute =
    searchParams.get("mode") === "reset-password" ||
    searchParams.get("type") === "recovery" ||
    searchParams.has("code")
  const initialMode =
    searchParams.get("mode") === "sign-up"
      ? "sign-up"
      : isPasswordRecoveryRoute
        ? "reset-password"
        : "sign-in"
  const [mode, setMode] = useState<AuthMode>(initialMode)
  const [signInEmail, setSignInEmail] = useState("")
  const [signInPassword, setSignInPassword] = useState("")
  const [displayName, setDisplayName] = useState("")
  const [signUpEmail, setSignUpEmail] = useState("")
  const [signUpPassword, setSignUpPassword] = useState("")
  const [recoveryPassword, setRecoveryPassword] = useState("")
  const [recoveryPasswordConfirmation, setRecoveryPasswordConfirmation] =
    useState("")
  const [feedback, setFeedback] = useState<string | null>(null)
  const [confirmationEmail, setConfirmationEmail] = useState<string | null>(
    null,
  )
  const [isCheckingSession, setIsCheckingSession] = useState(true)
  const [isPending, startTransition] = useTransition()
  const hasShownAccessToast = useRef(false)
  const { toast } = useToast()

  function getNextPath() {
    if (typeof window === "undefined") return "/dashboard"

    const next = new URLSearchParams(window.location.search).get("next")
    if (!next?.startsWith("/")) return "/dashboard"
    if (next.startsWith("//")) return "/dashboard"
    if (next === "/organizations") return "/dashboard"

    return next
  }

  function getEmailRedirectTo() {
    if (typeof window === "undefined") return undefined

    return `${window.location.origin}${getNextPath()}`
  }

  function getPasswordResetRedirectTo() {
    if (typeof window === "undefined") return undefined

    const callbackUrl = new URL("/auth/callback", window.location.origin)
    callbackUrl.searchParams.set("next", "/auth?mode=reset-password")
    return callbackUrl.toString()
  }

  useEffect(() => {
    const supabase = createClient()
    let cancelled = false

    supabase.auth
      .getUser()
      .then(({ data }: { data: { user: SupabaseAuthUser | null } }) => {
        if (cancelled) return

        if (data.user && !isPasswordRecoveryRoute) {
          router.replace(getNextPath())
          return
        }

        setIsCheckingSession(false)
      })
      .catch(() => {
        if (!cancelled) setIsCheckingSession(false)
      })

    return () => {
      cancelled = true
    }
  }, [isPasswordRecoveryRoute, router])

  useEffect(() => {
    if (searchParams.get("mode") === "sign-up") {
      setMode("sign-up")
    }

    if (searchParams.get("mode") === "reset-password") {
      setMode("reset-password")
    }

    const authError = searchParams.get("error")
    const authErrorDescription = searchParams.get("error_description")

    if (authError === "recovery_link_failed") {
      setMode("sign-in")
      setFeedback(null)
      toast({
        title: "Password reset link failed",
        description:
          authErrorDescription ??
          "Request a new password reset email and open it in the same browser.",
        variant: "destructive",
      })
    }

    const reason = searchParams.get("reason")

    if (
      (reason !== "invite" && reason !== "join") ||
      hasShownAccessToast.current
    ) {
      return
    }

    hasShownAccessToast.current = true

    toast({
      title:
        reason === "join"
          ? "Sign up or sign in to join"
          : "Sign up or sign in to accept the invite",
      description:
        reason === "join"
          ? "After auth, you will return to the organization join page."
          : "After auth, you will return to the invitation.",
    })
  }, [searchParams, toast])

  useEffect(() => {
    const hashParams =
      typeof window === "undefined"
        ? new URLSearchParams()
        : new URLSearchParams(window.location.hash.replace(/^#/, ""))
    const isHashRecovery = hashParams.get("type") === "recovery"
    const authCode = searchParams.get("code")

    if (!isPasswordRecoveryRoute && !isHashRecovery) return

    setMode("reset-password")
    setFeedback("Choose a new password to finish account recovery.")

    if (!authCode) return

    const supabase = createClient()
    let cancelled = false

    supabase.auth
      .exchangeCodeForSession(authCode)
      .then(({ error }: { error: AuthError | null }) => {
        if (cancelled) return

        if (error) {
          toast({
            title: "Password reset link failed",
            description: error.message,
            variant: "destructive",
          })
          return
        }

        window.history.replaceState(null, "", "/auth?mode=reset-password")
      })

    return () => {
      cancelled = true
    }
  }, [isPasswordRecoveryRoute, searchParams, toast])

  useEffect(() => {
    const supabase = createClient()
    const {
      data: { subscription },
    } = supabase.auth.onAuthStateChange((event: AuthChangeEvent) => {
      if (event === "PASSWORD_RECOVERY") {
        setMode("reset-password")
        setFeedback("Choose a new password to finish account recovery.")
      }
    })

    return () => subscription.unsubscribe()
  }, [])

  function submitSignIn(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    setFeedback(null)
    setConfirmationEmail(null)

    if (!signInEmail.trim() || !signInPassword) {
      toast({
        title: "Sign-in failed",
        description: "Enter your email and password to continue.",
        variant: "destructive",
      })
      return
    }

    startTransition(async () => {
      const supabase = createClient()
      const { error } = await supabase.auth.signInWithPassword({
        email: signInEmail,
        password: signInPassword,
      })

      if (error) {
        toast({
          title: "Sign-in failed",
          description: error.message,
          variant: "destructive",
        })
        return
      }

      router.replace(getNextPath())
      router.refresh()
    })
  }

  function submitSignUp(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    setFeedback(null)
    setConfirmationEmail(null)

    if (!displayName.trim() || !signUpEmail.trim() || !signUpPassword) {
      toast({
        title: "Account setup failed",
        description: "Enter your name, email, and password to continue.",
        variant: "destructive",
      })
      return
    }

    if (signUpPassword.length < 6) {
      toast({
        title: "Account setup failed",
        description: "Password must be at least 6 characters.",
        variant: "destructive",
      })
      return
    }

    startTransition(async () => {
      const supabase = createClient()
      const submittedEmail = signUpEmail.trim()
      const nextPath = getNextPath()
      const inviteToken = getInviteTokenFromPath(nextPath)

      if (inviteToken) {
        const response = await fetch("/api/auth/invite-sign-up", {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
          },
          body: JSON.stringify({
            displayName: displayName.trim(),
            email: submittedEmail,
            inviteToken,
            password: signUpPassword,
          }),
        })
        const payload = (await response.json().catch(() => null)) as {
          error?: string
        } | null

        if (!response.ok) {
          toast({
            title: "Account setup failed",
            description:
              payload?.error ??
              "Could not create your account from this invitation.",
            variant: "destructive",
          })
          return
        }

        const { error: signInError } = await supabase.auth.signInWithPassword({
          email: submittedEmail,
          password: signUpPassword,
        })

        if (signInError) {
          toast({
            title: "Account created",
            description:
              "Your account was created, but automatic sign-in failed. Sign in to accept the invitation.",
            variant: "destructive",
          })
          setMode("sign-in")
          setSignInEmail(submittedEmail)
          return
        }

        toast({
          title: "Account created",
          description: "Opening your invitation.",
        })
        setFeedback("Account created. Opening your invitation...")
        router.replace(nextPath)
        router.refresh()
        return
      }

      const { data, error } = await supabase.auth.signUp({
        email: submittedEmail,
        password: signUpPassword,
        options: {
          emailRedirectTo: getEmailRedirectTo(),
          data: {
            display_name: displayName,
          },
        },
      })

      if (error) {
        toast({
          title: "Account setup failed",
          description: error.message,
          variant: "destructive",
        })
        return
      }

      toast({
        title: data.session ? "Account created" : "Check your inbox",
        description: data.session
          ? "Opening your organization hub."
          : `Confirmation email sent to ${submittedEmail}.`,
      })

      if (data.session) {
        setFeedback("Account created. Opening your organization hub...")
        router.replace(nextPath)
        router.refresh()
        return
      }

      setConfirmationEmail(submittedEmail)
      setFeedback(`Confirmation email sent to ${submittedEmail}.`)
    })
  }

  function sendPasswordResetEmail() {
    setFeedback(null)
    setConfirmationEmail(null)

    const submittedEmail = signInEmail.trim()

    if (!submittedEmail) {
      toast({
        title: "Password reset failed",
        description: "Enter your email first, then request a reset link.",
        variant: "destructive",
      })
      return
    }

    startTransition(async () => {
      const supabase = createClient()
      const { error } = await supabase.auth.resetPasswordForEmail(
        submittedEmail,
        {
          redirectTo: getPasswordResetRedirectTo(),
        },
      )

      if (error) {
        toast({
          title: "Password reset failed",
          description: error.message,
          variant: "destructive",
        })
        return
      }

      toast({
        title: "Check your inbox",
        description: `Password reset link sent to ${submittedEmail}.`,
      })
      setFeedback(`Password reset link sent to ${submittedEmail}.`)
    })
  }

  function submitRecoveredPassword(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    setFeedback(null)
    setConfirmationEmail(null)

    if (!recoveryPassword || !recoveryPasswordConfirmation) {
      toast({
        title: "Password reset failed",
        description: "Enter and confirm your new password.",
        variant: "destructive",
      })
      return
    }

    if (recoveryPassword.length < 6) {
      toast({
        title: "Password reset failed",
        description: "Password must be at least 6 characters.",
        variant: "destructive",
      })
      return
    }

    if (recoveryPassword !== recoveryPasswordConfirmation) {
      toast({
        title: "Password reset failed",
        description: "Password and confirmation do not match.",
        variant: "destructive",
      })
      return
    }

    startTransition(async () => {
      const supabase = createClient()
      const { error } = await supabase.auth.updateUser({
        password: recoveryPassword,
      })

      if (error) {
        toast({
          title: "Password reset failed",
          description: error.message,
          variant: "destructive",
        })
        return
      }

      setRecoveryPassword("")
      setRecoveryPasswordConfirmation("")
      toast({
        title: "Password updated",
        description: "Sign in with your new password.",
      })
      setMode("sign-in")
      setFeedback("Password updated. Sign in with your new password.")
      await supabase.auth.signOut()
      router.replace("/auth")
      router.refresh()
    })
  }

  function resendConfirmationEmail() {
    if (!confirmationEmail) return

    setFeedback(null)

    startTransition(async () => {
      const supabase = createClient()
      const { error } = await supabase.auth.resend({
        type: "signup",
        email: confirmationEmail,
        options: {
          emailRedirectTo: getEmailRedirectTo(),
        },
      })

      if (error) {
        toast({
          title: "Confirmation email failed",
          description: error.message,
          variant: "destructive",
        })
        return
      }

      setFeedback(`Confirmation email resent to ${confirmationEmail}.`)
    })
  }

  if (isCheckingSession) {
    return <AuthLoading message="Checking your session..." />
  }

  return (
    <main className="min-h-screen bg-background text-foreground">
      <div className="mx-auto grid min-h-screen max-w-5xl items-center gap-8 px-6 py-8 lg:grid-cols-[0.9fr_1fr]">
        <section className="space-y-5">
          <div className="flex h-12 w-12 items-center justify-center rounded-lg bg-primary text-primary-foreground shadow-sm">
            <GraduationCap className="h-5 w-5" />
          </div>
          <div className="max-w-md space-y-2">
            <h1 className="text-3xl font-bold tracking-tight text-foreground">
              Eduverse
            </h1>
            <p className="text-sm leading-6 text-muted-foreground">
              Sign in to access your organizations, classes, and learning
              workspace.
            </p>
          </div>
          <div className="grid max-w-md gap-2 sm:grid-cols-3">
            <AuthRoleCue icon={ShieldCheck} label="Admins" />
            <AuthRoleCue icon={BookOpen} label="Teachers" />
            <AuthRoleCue icon={GraduationCap} label="Students" />
          </div>
        </section>

        <Card className="min-h-[31rem] w-full max-w-md justify-self-center">
          <CardHeader>
            <div className="mb-2 flex rounded-lg bg-muted p-1 text-sm font-medium">
              <button
                className={cn(
                  "flex-1 rounded-md px-3 py-2 transition",
                  mode === "sign-in"
                    ? "bg-background text-foreground shadow-sm"
                    : "text-muted-foreground hover:text-foreground",
                )}
                onClick={() => setMode("sign-in")}
                type="button"
              >
                Sign in
              </button>
              <button
                className={cn(
                  "flex-1 rounded-md px-3 py-2 transition",
                  mode === "sign-up"
                    ? "bg-background text-foreground shadow-sm"
                    : "text-muted-foreground hover:text-foreground",
                )}
                onClick={() => setMode("sign-up")}
                type="button"
              >
                Sign up
              </button>
            </div>
            <CardTitle>
              {mode === "sign-in"
                ? "Welcome back"
                : mode === "reset-password"
                  ? "Reset password"
                  : "Create your account"}
            </CardTitle>
            <CardDescription>
              {mode === "sign-in"
                ? "Enter your credentials to continue."
                : mode === "reset-password"
                  ? "Choose a new password to finish recovery."
                  : "Set up your account to continue."}
            </CardDescription>
          </CardHeader>
          <CardContent className="min-h-[20rem]">
            {feedback ? (
              <div className="mb-4 space-y-3 rounded-lg border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm text-emerald-700 dark:border-emerald-900/60 dark:bg-emerald-950/30 dark:text-emerald-300">
                <p>{feedback}</p>
                {confirmationEmail ? (
                  <Button
                    className="h-auto p-0 text-emerald-800 dark:text-emerald-300"
                    disabled={isPending}
                    variant="link"
                    onClick={resendConfirmationEmail}
                    type="button"
                  >
                    Resend confirmation email
                  </Button>
                ) : null}
              </div>
            ) : null}

            {mode === "sign-in" ? (
              <form className="space-y-4" noValidate onSubmit={submitSignIn}>
                <AuthField
                  autoComplete="email"
                  label="Email"
                  onChange={setSignInEmail}
                  type="email"
                  value={signInEmail}
                />
                <AuthField
                  autoComplete="current-password"
                  label="Password"
                  onChange={setSignInPassword}
                  type="password"
                  value={signInPassword}
                />
                <div className="flex justify-end">
                  <Button
                    className="h-auto p-0"
                    disabled={isPending}
                    onClick={sendPasswordResetEmail}
                    type="button"
                    variant="link"
                  >
                    Forgot password?
                  </Button>
                </div>
                <SubmitButton
                  isPending={isPending}
                  pendingText="Signing in..."
                  text="Sign in"
                />
              </form>
            ) : mode === "reset-password" ? (
              <form
                className="space-y-4"
                noValidate
                onSubmit={submitRecoveredPassword}
              >
                <AuthField
                  autoComplete="new-password"
                  label="New password"
                  minLength={6}
                  onChange={setRecoveryPassword}
                  type="password"
                  value={recoveryPassword}
                />
                <AuthField
                  autoComplete="new-password"
                  label="Confirm new password"
                  minLength={6}
                  onChange={setRecoveryPasswordConfirmation}
                  type="password"
                  value={recoveryPasswordConfirmation}
                />
                <SubmitButton
                  isPending={isPending}
                  pendingText="Updating password..."
                  text="Update password"
                />
                <Button
                  className="w-full"
                  onClick={() => {
                    setMode("sign-in")
                    setFeedback(null)
                  }}
                  type="button"
                  variant="ghost"
                >
                  Back to sign in
                </Button>
              </form>
            ) : (
              <form className="space-y-4" noValidate onSubmit={submitSignUp}>
                <AuthField
                  autoComplete="name"
                  label="Display name"
                  onChange={setDisplayName}
                  type="text"
                  value={displayName}
                />
                <AuthField
                  autoComplete="email"
                  label="Email"
                  onChange={setSignUpEmail}
                  type="email"
                  value={signUpEmail}
                />
                <AuthField
                  autoComplete="new-password"
                  label="Password"
                  minLength={6}
                  onChange={setSignUpPassword}
                  type="password"
                  value={signUpPassword}
                />
                <SubmitButton
                  isPending={isPending}
                  pendingText="Creating account..."
                  text="Create account"
                />
              </form>
            )}
          </CardContent>
        </Card>
      </div>
    </main>
  )
}

function AuthLoading({ message }: { message: string }) {
  return (
    <main className="grid min-h-screen place-items-center bg-background text-foreground">
      <div className="flex items-center gap-3 rounded-full border bg-card px-4 py-2 text-sm text-muted-foreground shadow-sm">
        <LoaderCircle className="h-4 w-4 animate-spin" />
        {message}
      </div>
    </main>
  )
}

function AuthRoleCue({
  icon: Icon,
  label,
}: {
  icon: typeof GraduationCap
  label: string
}) {
  return (
    <div className="flex items-center gap-2 rounded-lg border bg-card px-3 py-2 text-xs font-medium text-muted-foreground">
      <Icon className="h-3.5 w-3.5 text-primary" />
      {label}
    </div>
  )
}

function AuthField({
  autoComplete,
  label,
  minLength,
  onChange,
  type,
  value,
}: {
  autoComplete: string
  label: string
  minLength?: number
  onChange: (value: string) => void
  type: string
  value: string
}) {
  return (
    <div className="space-y-2">
      <Label>{label}</Label>
      <Input
        autoComplete={autoComplete}
        minLength={minLength}
        onChange={(event) => onChange(event.target.value)}
        required
        type={type}
        value={value}
      />
    </div>
  )
}

function SubmitButton({
  isPending,
  pendingText,
  text,
}: {
  isPending: boolean
  pendingText: string
  text: string
}) {
  return (
    <Button className="mt-2 w-full" disabled={isPending} type="submit">
      {isPending ? (
        <>
          <LoaderCircle className="h-4 w-4 animate-spin" />
          {pendingText}
        </>
      ) : (
        text
      )}
    </Button>
  )
}
