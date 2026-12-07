"use client";

import { useState } from "react";
import { startAuthentication, startRegistration } from "@simplewebauthn/browser";

async function post(body: object) {
  const response = await fetch("/api/pops/passkeys", {
    method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body),
  });
  const result = await response.json();
  if (!response.ok) throw new Error(result.error || "Passkey request failed.");
  return result;
}

export function PasskeyControl({ register = false, next = "/pops" }: { register?: boolean; next?: string }) {
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  async function run() {
    setBusy(true);
    setMessage("");
    try {
      if (!window.PublicKeyCredential) throw new Error("Use Safari or another browser that supports passkeys.");
      const mode = register ? "register" : "authenticate";
      const { options } = await post({ action: mode + "-options", ...(register ? { password } : {}) });
      setPassword("");
      const response = register ? await startRegistration({ optionsJSON: options }) : await startAuthentication({ optionsJSON: options });
      const result = await post({ action: mode + "-verify", response, next });
      if (register) setMessage("Passkey added. Test sign-in in another browser before disabling the password.");
      else window.location.assign(result.next);
    } catch (error) {
      setMessage(error instanceof Error ? error.message : "Passkey request failed.");
    } finally {
      setBusy(false);
    }
  }
  return <div>
    {register && <label>Current POps password
      <input type="password" autoComplete="current-password" value={password} onChange={event => setPassword(event.target.value)} />
    </label>}
    <button type="button" onClick={run} disabled={busy || (register && !password)}>
      {busy ? "Waiting for device…" : register ? "Add passkey" : "Sign in with passkey"}
    </button>
    {message && <p role="status">{message}</p>}
  </div>;
}
