"use client";

import { useActionState } from "react";
import { signIn, type LoginState } from "./actions";

export function LoginForm() {
  const [state, action, pending] = useActionState<LoginState, FormData>(signIn, null);
  return (
    <form action={action} className="flex max-w-sm flex-col gap-4">
      <label className="pg-label">
        <span className="pg-meta">Email</span>
        <input name="email" type="email" required autoComplete="email" className="pg-input" />
      </label>
      <label className="pg-label">
        <span className="pg-meta">Password</span>
        <input name="password" type="password" required autoComplete="current-password" className="pg-input" />
      </label>
      <button disabled={pending} className="pg-btn pg-btn-primary mt-2 py-3">
        {pending ? "Signing in…" : "Sign in →"}
      </button>
      {state?.error && <p className="text-sm text-red-700">{state.error}</p>}
    </form>
  );
}
