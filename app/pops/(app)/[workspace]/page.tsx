import { notFound, redirect } from "next/navigation";
import { isWorkspace } from "@/lib/pops/constants";

export default async function PreviousWorkspacePage({ params }: { params: Promise<{ workspace: string }> }) {
  const { workspace } = await params;
  if (!isWorkspace(workspace)) notFound();
  redirect(`/pops/projects#${workspace}`);
}
