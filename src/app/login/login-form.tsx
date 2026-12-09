"use client";

import { useActionState } from "react";
import { signIn, type LoginState } from "./actions";

export function LoginForm() {
  const [state, action, pending] = useActionState<LoginState, FormData>(signIn, null);
  return (
    <form action={action} className="flex flex-col gap-3">
      <input name="email" type="email" required autoComplete="email" placeholder="Email"
        className="rounded border border-neutral-300 px-3 py-2" />
      <input name="password" type="password" required autoComplete="current-password" placeholder="Password"
        className="rounded border border-neutral-300 px-3 py-2" />
      <button disabled={pending} className="rounded bg-black px-3 py-2 text-white disabled:opacity-50">
        {pending ? "Signing in…" : "Sign in"}
      </button>
      {state?.error && <p className="text-sm text-red-700">{state.error}</p>}
    </form>
  );
}
