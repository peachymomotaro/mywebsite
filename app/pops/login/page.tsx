import { PasskeyControl } from "@/components/pops/PasskeyControl";
import { getPasswordConfig } from "@/lib/pops/auth";
import { LoginForm } from "./LoginForm";
import { safeNextPath } from "@/lib/pops/paths";

export default async function PopsLoginPage({ searchParams }: { searchParams: Promise<{ next?: string }> }) {
  const { next } = await searchParams;
  return (
    <main className="pops-login">
      <h1>POps</h1>
      <p className="pops-muted">Private. Owner access only.</p>
      <PasskeyControl next={safeNextPath(next)} />
      {getPasswordConfig().kind !== "missing" && <details><summary>Use password instead</summary><LoginForm next={safeNextPath(next)} /></details>}
    </main>
  );
}
